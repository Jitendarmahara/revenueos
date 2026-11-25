import type { LeadType } from "./scoring.js";

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

export type PrepInput = {
  type: LeadType;
  customerName: string;
  orderTotal: number;
  orderStatus: string;
  items: { title: string; qty: number; price: number }[];
};

// Pre-call brief + the objection->rebuttal playbook used for instant nudges.
export function prepMessages(input: PrepInput) {
  const itemList = input.items
    .map((i) => `${i.qty}x ${i.title} (${money(i.price)})`)
    .join(", ");

  const system =
    "You are a sales enablement assistant for an e-commerce phone sales team. " +
    "A human closer is about to call a customer. Produce a concise, practical, " +
    "spoken-natural call brief. Respond ONLY with a JSON object.";

  const user = `Call type: ${input.type}
Customer: ${input.customerName}
Order: ${itemList}
Order total: ${money(input.orderTotal)}
Order status: ${input.orderStatus}

Return JSON with exactly this shape:
{
  "summary": "1-2 sentence situation summary for the closer",
  "talkingTrack": ["3-5 short, ordered talking points"],
  "objections": [{"trigger": "short label like price|shipping|trust|timing|need", "rebuttal": "one spoken sentence the closer can say"}],
  "upsell": "the single best upsell or cross-sell to suggest, one sentence"
}

Give 4-6 objections covering the likeliest concerns for a ${input.type} call. Keep every string tight and natural to say out loud.`;

  return { system, user };
}

// Live nudge: short, fast model, answers the latest customer line.
export function nudgeMessages(args: {
  customerName: string;
  type: LeadType;
  playbook: { trigger: string; rebuttal: string }[];
  upsell: string;
  recentTranscript: string;
  lastCustomer: string;
}) {
  const system =
    "You are a live sales copilot whispering to a human closer mid-call. " +
    "Output ONE short line (max 20 words) the closer should say RIGHT NOW, answering the " +
    "customer's LAST message specifically. Hard rules: " +
    "respond to exactly what they just said and echo their own words/specifics; " +
    "be natural and spoken; no preamble, no quotes, no labels, no 'you could say'. " +
    `This is a ${args.type} call with ${args.customerName}.` +
    (args.upsell ? ` If it fits naturally, you may steer toward: ${args.upsell}.` : "") +
    "\n\nThese proven rebuttals are tone/reference only — ADAPT them to this exact moment, " +
    "never paste one verbatim:\n" +
    args.playbook.map((p) => `- ${p.trigger}: ${p.rebuttal}`).join("\n");

  const user =
    `Conversation so far:\n${args.recentTranscript}\n\n` +
    `The customer just said: "${args.lastCustomer}"\n\n` +
    `The closer's next line, answering that specific point:`;
  return { system, user };
}

// Post-call analysis.
export function qaMessages(args: { type: LeadType; transcript: string; orderTotal: number }) {
  const system =
    "You are a sales QA analyst. Review the call transcript and respond ONLY with a JSON object.";
  const user = `Call type: ${args.type}. Order value: ${money(args.orderTotal)}.
Transcript:
${args.transcript}

Return JSON exactly:
{
  "outcome": "won | lost | callback",
  "qaScore": 0-100,
  "summary": "2-3 sentence recap of what happened",
  "coachingNote": "one specific thing the closer could do better next time"
}`;
  return { system, user };
}
