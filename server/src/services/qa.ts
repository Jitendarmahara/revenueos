import { prisma } from "../db.js";
import { emit } from "./events.js";
import { reviewConversation } from "./review.js";

export interface QaResult {
  outcome: string;
  qaScore: number;
  summary: string;
  coachingNote: string;
}

// Dedupe concurrent reviews of the same lead — payment-triggered and end-of-call can race.
const inFlight = new Map<string, Promise<QaResult>>();
export function runQa(leadId: string, orderTotal?: number): Promise<QaResult> {
  const running = inFlight.get(leadId);
  if (running) return running;
  const p = reviewLead(leadId, orderTotal).finally(() => inFlight.delete(leadId));
  inFlight.set(leadId, p);
  return p;
}

// Post-call review for a live or recorded call, through the same rubric as Aircall.
async function reviewLead(leadId: string, orderTotal?: number): Promise<QaResult> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: { order: true, calls: { orderBy: { startedAt: "desc" }, take: 1 } },
  });
  if (!lead) throw new Error("lead not found");
  const call = lead.calls[0] ?? (await prisma.call.create({ data: { leadId, closerId: "demo-closer" } }));

  const lines = safeArr(call.transcript);
  const transcriptText = lines.map((t: any) => `${t.role}: ${t.text}`).join("\n");

  // No speech captured — don't fabricate a grade.
  if (!transcriptText.trim()) {
    const empty = { outcome: "callback", qaScore: 0, summary: "No speech captured on this call.", coachingNote: "" };
    await prisma.call.update({
      where: { id: call.id },
      data: { ...empty, reviewStatus: "skipped", transcriptKind: "empty", endedAt: call.endedAt ?? new Date() },
    });
    return empty;
  }

  const review = await reviewConversation({
    transcriptText,
    leadType: lead.type,
    orderTotalCents: orderTotal ?? lead.order.total,
    direction: call.direction,
  });

  // A confirmed payment is ground truth; QA can't downgrade a won deal.
  const alreadyWon = call.outcome === "won";
  const outcome = alreadyWon ? "won" : review.outcome;
  const qaScore = review.overallScore;
  const summary = review.summary;
  const coachingNote = review.coachingRecommendations.join(" · ");
  const orderTotalCents = orderTotal ?? lead.order.total;
  const revenue = outcome === "won" ? orderTotalCents : 0;

  await prisma.call.update({
    where: { id: call.id },
    data: {
      outcome,
      qaScore,
      summary,
      coachingNote,
      revenue,
      reviewJson: JSON.stringify(review),
      reviewStatus: "done",
      transcriptKind: "reviewable",
      endedAt: call.endedAt ?? new Date(),
    },
  });

  if (!alreadyWon) {
    const status =
      outcome === "won"
        ? "won"
        : outcome === "committed"
          ? "committed"
          : outcome === "callback"
            ? "callback"
            : "lost";
    await prisma.lead.update({ where: { id: lead.id }, data: { status } });
  }
  // Always notify the dashboard the review is done — even for an already-won deal,
  // so the summary/coaching/score show up without a manual refresh.
  emit("call.update", { leadId: lead.id, reviewStatus: "done", outcome });

  return { outcome, qaScore, summary, coachingNote };
}

function safeArr(s: string | null): any[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
