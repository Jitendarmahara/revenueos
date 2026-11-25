import { Router } from "express";
import { prisma } from "../db.js";
import { getLLM, MODELS } from "../services/llm/index.js";
import { prepMessages } from "../services/prompts.js";
import type { LeadType } from "../services/scoring.js";

export const prepRouter = Router();

// Generate (or return cached) the call brief + objection playbook for a lead.
prepRouter.post("/:id/prep", async (req, res) => {
  const lead = await prisma.lead.findUnique({
    where: { id: req.params.id },
    include: { order: { include: { customer: true } } },
  });
  if (!lead) return res.status(404).json({ error: "not found" });

  if (lead.prep && !req.query.refresh) {
    return res.json({
      prep: JSON.parse(lead.prep),
      playbook: JSON.parse(lead.playbook ?? "[]"),
      cached: true,
    });
  }

  const items = JSON.parse(lead.order.items);
  const { system, user } = prepMessages({
    type: lead.type as LeadType,
    customerName: lead.order.customer.name,
    orderTotal: lead.order.total,
    orderStatus: lead.order.status,
    items,
  });

  const t0 = Date.now();
  try {
    const raw = await getLLM().complete({
      system,
      messages: [{ role: "user", content: user }],
      model: MODELS.fast,
      json: true,
      maxTokens: 900,
    });
    const parsed = safeParse(raw);
    const playbook = Array.isArray(parsed.objections) ? parsed.objections : [];

    await prisma.lead.update({
      where: { id: lead.id },
      data: { prep: JSON.stringify(parsed), playbook: JSON.stringify(playbook) },
    });

    res.json({ prep: parsed, playbook, cached: false, ms: Date.now() - t0 });
  } catch (e: any) {
    res.status(502).json({ error: String(e?.message ?? e) });
  }
});

function safeParse(s: string): any {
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
    return { summary: "", talkingTrack: [], objections: [], upsell: "" };
  }
}
