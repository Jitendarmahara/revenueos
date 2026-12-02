import { prisma } from "../db.js";
import { getLLM, MODELS } from "./llm/index.js";
import { prepMessages } from "./prompts.js";
import type { LeadType } from "./scoring.js";

export type Prep = {
  summary: string;
  talkingTrack: string[];
  objections: { trigger: string; rebuttal: string }[];
  upsell: string;
};

// Generate the call brief + objection playbook for a lead and persist them.
// Called by the Kafka worker (precompute) and the /prep route (on-demand refresh).
export async function generatePrepForLead(
  leadId: string,
  opts: { force?: boolean } = {}
): Promise<{ prep: Prep; playbook: Prep["objections"]; cached: boolean }> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: { order: { include: { customer: true } } },
  });
  if (!lead) throw new Error("lead not found");

  if (lead.prep && !opts.force) {
    return {
      prep: JSON.parse(lead.prep),
      playbook: JSON.parse(lead.playbook ?? "[]"),
      cached: true,
    };
  }

  const items = JSON.parse(lead.order.items);
  const { system, user } = prepMessages({
    type: lead.type as LeadType,
    customerName: lead.order.customer.name,
    orderTotal: lead.order.total,
    orderStatus: lead.order.status,
    items,
  });

  const raw = await getLLM().complete({
    system,
    messages: [{ role: "user", content: user }],
    model: MODELS.fast,
    json: true,
    maxTokens: 900,
  });

  const prep = safeParse(raw);
  const playbook = Array.isArray(prep.objections) ? prep.objections : [];

  await prisma.lead.update({
    where: { id: lead.id },
    data: { prep: JSON.stringify(prep), playbook: JSON.stringify(playbook) },
  });

  return { prep, playbook, cached: false };
}

export function safeParse(s: string): Prep {
  const fallback: Prep = { summary: "", talkingTrack: [], objections: [], upsell: "" };
  try {
    return { ...fallback, ...JSON.parse(s) };
  } catch {
    const m = s.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return { ...fallback, ...JSON.parse(m[0]) };
      } catch {
        /* fall through */
      }
    }
    return fallback;
  }
}
