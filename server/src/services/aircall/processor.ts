import { prisma } from "../../db.js";
import { emit } from "../events.js";
import { getCall, getTranscription, AircallError } from "./client.js";
import { mapTranscription, classifyTranscript, transcriptToText } from "./mapper.js";
import { matchLeadForCall } from "../correlation.js";
import { upsertCloserFromAircall } from "../closers.js";
import { reviewConversation, type CallReview } from "../review.js";

export interface ProcessResult {
  callId: string;
  aircallCallId: string;
  direction: string;
  closer: string | null;
  leadId: string | null;
  matchStatus: string;
  transcriptKind: string;
  reviewStatus: string;
  outcome: string | null;
  qaScore: number | null;
}

// Re-fetches authoritative data for one call and reviews it. Idempotent on aircallCallId.
export async function processAircallCall(aircallId: number | string): Promise<ProcessResult> {
  const call = await getCall(aircallId);
  const externalId = String(call.id);

  const closerId = await upsertCloserFromAircall(call.user);

  const match = await matchLeadForCall(call);
  const leadId =
    match.status === "matched"
      ? match.leadId
      : match.status === "ambiguous"
        ? match.candidateLeadIds[0]
        : null;

  let orderTotalCents: number | undefined;
  let leadType: string | undefined;
  if (leadId) {
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { order: true } });
    orderTotalCents = lead?.order.total;
    leadType = lead?.type;
  }

  let normalized = mapTranscription(null);
  let transcriptKind = "empty";
  let fetchFailed = false;
  try {
    const tr = await getTranscription(externalId);
    normalized = mapTranscription(tr);
    transcriptKind = classifyTranscript(normalized);
  } catch (e) {
    if (e instanceof AircallError && e.retryable) fetchFailed = true;
    else throw e;
  }

  let reviewStatus = "done";
  let outcome: string | null = null;
  let qaScore: number | null = null;
  let summary = "";
  let coachingNote: string | null = null;
  let reviewJson: string | null = null;

  if (fetchFailed) {
    reviewStatus = "failed";
    summary = "Transcript fetch failed — will retry on next import.";
  } else if (transcriptKind === "reviewable") {
    const review: CallReview = await reviewConversation({
      transcriptText: transcriptToText(normalized),
      leadType,
      orderTotalCents,
      direction: call.direction,
    });
    outcome = review.outcome;
    qaScore = review.overallScore;
    summary = review.summary;
    coachingNote = review.coachingRecommendations.join(" · ") || null;
    reviewJson = JSON.stringify(review);
  } else if (transcriptKind === "voicemail") {
    reviewStatus = "skipped";
    outcome = "callback";
    summary = normalized.turns.find((t) => t.role === "customer")?.text ?? "Voicemail left.";
  } else if (transcriptKind === "empty") {
    reviewStatus = "skipped";
    summary = call.missed_call_reason
      ? `Missed call (${call.missed_call_reason}) — no voicemail.`
      : "No conversation captured (empty transcript).";
  } else {
    reviewStatus = "skipped";
    summary = "One-sided audio — not gradable.";
  }

  // Revenue is booked only when payment is confirmed (the checkout / mark-paid path), never from
  // the transcript — a verbal "yes" is "committed", not money. A confirmed payment is ground truth,
  // so re-processing a call must not downgrade an already-won deal back to a transcript outcome.
  const existing = await prisma.call.findUnique({
    where: { aircallCallId: externalId },
    select: { outcome: true, revenue: true },
  });
  const alreadyPaid = existing?.outcome === "won";
  const finalOutcome = alreadyPaid ? "won" : outcome;
  const revenue = alreadyPaid ? existing!.revenue : 0;

  const data = {
    leadId,
    closerId: closerId ?? "unassigned",
    source: "aircall",
    status: call.status ?? null,
    direction: call.direction ?? "outbound",
    duration: call.duration ?? null,
    matchStatus: match.status,
    transcriptKind,
    reviewStatus,
    reviewJson,
    transcript: JSON.stringify(normalized.turns),
    outcome: finalOutcome,
    qaScore,
    summary,
    coachingNote,
    revenue,
    endedAt: call.ended_at ? new Date(call.ended_at * 1000) : new Date(),
  };
  const saved = await prisma.call.upsert({
    where: { aircallCallId: externalId },
    create: {
      aircallCallId: externalId,
      startedAt: call.started_at ? new Date(call.started_at * 1000) : new Date(),
      ...data,
    },
    update: data,
  });

  if (leadId && finalOutcome) {
    const status =
      finalOutcome === "won"
        ? "won"
        : finalOutcome === "committed"
          ? "committed"
          : finalOutcome === "callback"
            ? "callback"
            : "lost";
    await prisma.lead.update({ where: { id: leadId }, data: { status } });
  }

  emit("call.update", { leadId, aircallCallId: externalId, reviewStatus, outcome: finalOutcome });

  return {
    callId: saved.id,
    aircallCallId: externalId,
    direction: call.direction,
    closer: call.user?.name ?? null,
    leadId,
    matchStatus: match.status,
    transcriptKind,
    reviewStatus,
    outcome: finalOutcome,
    qaScore,
  };
}
