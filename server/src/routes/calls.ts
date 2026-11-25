import { Router } from "express";
import { prisma } from "../db.js";
import { createPaymentLink } from "../services/payment.js";
import { getLLM, MODELS } from "../services/llm/index.js";
import { qaMessages } from "../services/prompts.js";
import { emit } from "../services/events.js";
import type { LeadType } from "../services/scoring.js";

export const callsRouter = Router();

const CLOSER_ID = "demo-closer";
const CLOSER_NAME = "Demo Closer";

// Ensure a Call row exists for a lead.
async function ensureCall(leadId: string) {
  const existing = await prisma.call.findUnique({ where: { leadId } });
  if (existing) return existing;
  return prisma.call.create({ data: { leadId, closerId: CLOSER_ID } });
}

// Generate a payment link for the lead's order total.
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

// Mark the payment paid: attribute revenue, close the lead, credit the closer.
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
    data: { revenue, outcome: "won", endedAt: new Date() },
  });
  await prisma.lead.update({ where: { id: lead.id }, data: { status: "won" } });
  await prisma.closer.upsert({
    where: { id: CLOSER_ID },
    create: { id: CLOSER_ID, name: CLOSER_NAME, revenueRecovered: revenue, callsHandled: 1 },
    update: { revenueRecovered: { increment: revenue }, callsHandled: { increment: 1 } },
  });

  emit("call.update", { leadId: lead.id, status: "won", revenue });
  res.json({ ok: true, revenue });
});

// Post-call QA with the reasoning model: outcome, qaScore, summary, coaching.
callsRouter.post("/:leadId/qa", async (req, res) => {
  const lead = await prisma.lead.findUnique({
    where: { id: req.params.leadId },
    include: { order: true, call: true },
  });
  if (!lead) return res.status(404).json({ error: "not found" });
  const call = lead.call ?? (await ensureCall(lead.id));

  const lines = safeArr(call.transcript);
  const transcript =
    lines.map((t: any) => `${t.role}: ${t.text}`).join("\n") || "(no speech captured on this call)";

  const { system, user } = qaMessages({
    type: lead.type as LeadType,
    transcript,
    orderTotal: lead.order.total,
  });

  let parsed: any;
  try {
    const raw = await getLLM().complete({
      system,
      messages: [{ role: "user", content: user }],
      model: MODELS.reasoning, // deepseek-reasoner; no json mode, extract from text
      maxTokens: 700,
    });
    parsed = extractJson(raw);
  } catch (e: any) {
    return res.status(502).json({ error: String(e?.message ?? e) });
  }

  // A confirmed payment is the ground truth; QA can't downgrade a won deal.
  const alreadyWon = call.outcome === "won";
  const outcome: string = alreadyWon ? "won" : normalizeOutcome(parsed.outcome);
  const qaScore = clampScore(parsed.qaScore);
  const summary = String(parsed.summary ?? "");
  const coachingNote = String(parsed.coachingNote ?? "");

  await prisma.call.update({
    where: { id: call.id },
    data: { outcome, qaScore, summary, endedAt: call.endedAt ?? new Date() },
  });

  if (!alreadyWon) {
    const status = outcome === "won" ? "won" : outcome === "callback" ? "callback" : "lost";
    await prisma.lead.update({ where: { id: lead.id }, data: { status } });
    emit("call.update", { leadId: lead.id, status });
  }

  res.json({ outcome, qaScore, summary, coachingNote });
});

function safeArr(s: string | null): any[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function extractJson(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    const m = s.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {
        /* fall through */
      }
    }
    return { outcome: "callback", qaScore: 0, summary: "", coachingNote: "" };
  }
}

function normalizeOutcome(o: unknown): string {
  const v = String(o ?? "").toLowerCase();
  if (v.includes("won")) return "won";
  if (v.includes("lost")) return "lost";
  return "callback";
}

function clampScore(n: unknown): number {
  const x = Math.round(Number(n));
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(100, x));
}
