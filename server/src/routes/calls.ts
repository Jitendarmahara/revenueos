import { Router } from "express";
import { prisma } from "../db.js";
import { createPaymentLink } from "../services/payment.js";
import { emit } from "../services/events.js";
import { runQa } from "../services/qa.js";
import { getTranscriber } from "../services/transcription/index.js";
import {
  listSamples,
  resolveSample,
  sampleOrderTotal,
  pickSlugForLead,
  readCachedTranscription,
  writeCachedTranscription,
} from "../services/recordings.js";

export const callsRouter = Router();

const CLOSER_ID = "demo-closer";
const CLOSER_NAME = "Demo Closer";

async function ensureCall(leadId: string) {
  const existing = await prisma.call.findFirst({
    where: { leadId },
    orderBy: { startedAt: "desc" },
  });
  if (existing) return existing;
  return prisma.call.create({ data: { leadId, closerId: CLOSER_ID } });
}

callsRouter.post("/:leadId/payment-link", async (req, res) => {
  const lead = await prisma.lead.findUnique({
    where: { id: req.params.leadId },
    include: { order: true },
  });
  if (!lead) return res.status(404).json({ error: "not found" });

  const link = createPaymentLink({ amount: lead.order.total, description: `${lead.type} close` });
  const call = await ensureCall(lead.id);
  await prisma.call.update({ where: { id: call.id }, data: { paymentLinkUrl: link.url } });

  res.json({ url: link.url, amount: lead.order.total, mock: link.mock });
});

callsRouter.post("/:leadId/mark-paid", async (req, res) => {
  const lead = await prisma.lead.findUnique({
    where: { id: req.params.leadId },
    include: { order: true },
  });
  if (!lead) return res.status(404).json({ error: "not found" });

  const call = await ensureCall(lead.id);
  const revenue = lead.order.total;

  await prisma.call.update({
    where: { id: call.id },
    data: { revenue, outcome: "won", endedAt: new Date(), reviewStatus: "pending" },
  });
  await prisma.lead.update({ where: { id: lead.id }, data: { status: "won" } });
  await prisma.closer.upsert({
    where: { id: CLOSER_ID },
    create: { id: CLOSER_ID, name: CLOSER_NAME, revenueRecovered: revenue, callsHandled: 1 },
    update: { revenueRecovered: { increment: revenue }, callsHandled: { increment: 1 } },
  });

  emit("call.update", { leadId: lead.id, status: "won", revenue });
  res.json({ ok: true, revenue });

  // Guarantee the won deal gets a full review even if the client never ends the call.
  void runQa(lead.id, revenue).catch((e) => console.error(`[mark-paid] review failed for ${lead.id}:`, e?.message ?? e));
});

callsRouter.get("/samples", async (_req, res) => {
  res.json(await listSamples());
});

callsRouter.get("/history", async (_req, res) => {
  const calls = await prisma.call.findMany({
    where: { outcome: { not: null } },
    orderBy: { endedAt: "desc" },
    include: { lead: { include: { order: { include: { customer: true } } } } },
  });
  res.json(
    calls.map((c) => ({
      leadId: c.leadId,
      customer: c.lead?.order.customer.name ?? "Unknown caller",
      type: c.lead?.type ?? "—",
      orderTotal: c.lead?.order.total ?? 0,
      outcome: c.outcome,
      reviewStatus: c.reviewStatus,
      qaScore: c.qaScore,
      summary: c.summary,
      coachingNote: c.coachingNote,
      revenue: c.revenue,
      fromRecording: (c.recordingKey ?? "").startsWith("sample:"),
      endedAt: c.endedAt,
    }))
  );
});

callsRouter.post("/:leadId/analyze-recording", async (req, res) => {
  // Sample recordings are a mock-mode stand-in; sandbox mode uses live Aircall only.
  if (process.env.LEADS_SOURCE === "isfy")
    return res
      .status(403)
      .json({ error: "sample recordings disabled in sandbox mode — use the live Aircall import" });
  const lead = await prisma.lead.findUnique({
    where: { id: req.params.leadId },
    include: { order: true },
  });
  if (!lead) return res.status(404).json({ error: "not found" });

  const slug = (req.body?.slug as string) || pickSlugForLead(lead);
  let sample: { audio: string; manifest: string };
  try {
    sample = resolveSample(slug);
  } catch (e: any) {
    return res.status(404).json({ error: String(e?.message ?? e) });
  }

  try {
    const transcriber = getTranscriber();
    let transcription = await readCachedTranscription(slug);
    if (!transcription) {
      transcription = await transcriber.transcribe(sample.audio, sample.manifest || undefined);
      await writeCachedTranscription(slug, transcription);
    }

    const transcript = transcription.utterances.map((u) => ({
      role: u.speaker,
      text: u.text,
      ts: Math.round(u.start * 1000),
    }));
    const call = await ensureCall(lead.id);
    await prisma.call.update({
      where: { id: call.id },
      data: { transcript: JSON.stringify(transcript), recordingKey: `sample:${slug}`, source: "recording" },
    });

    const total = (await sampleOrderTotal(sample.manifest)) || lead.order.total;
    const qa = await runQa(lead.id, total);
    res.json({ slug, engine: transcriber.name, transcription, qa });
  } catch (e: any) {
    res.status(502).json({ error: String(e?.message ?? e) });
  }
});

callsRouter.post("/:leadId/qa", async (req, res) => {
  try {
    const result = await runQa(req.params.leadId);
    res.json(result);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    res.status(msg.includes("not found") ? 404 : 502).json({ error: msg });
  }
});
