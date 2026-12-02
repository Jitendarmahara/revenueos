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

// Live nudge: short, fast model. Aware of who placed the call (direction).
export function nudgeMessages(args: {
  mode: "opening" | "reply";
  direction: "outbound" | "inbound";
  customerName: string;
  type: LeadType;
  orderStatus: string;
  orderTotal: number;
  items: { title: string; qty: number; price: number }[];
  playbook: { trigger: string; rebuttal: string }[];
  upsell: string;
  recentTranscript: string;
  lastCustomer?: string;
}) {
  const itemLabel = args.items.map((i) => `${i.qty}x ${i.title}`).join(", ");
  const orderLabel = `${itemLabel} (${money(args.orderTotal)}, ${args.orderStatus.replace("_", " ")})`;

  const context =
    args.direction === "outbound"
      ? `This is an OUTBOUND call: the CLOSER dialed the customer. The customer did NOT call in and is NOT already asking to buy — never imply they reached out or are "interested today". The closer drives the call: reconnect warmly, bridge to the reason for calling — their order (${orderLabel}) — surface the real blocker, and move toward completing it.`
      : `This is an INBOUND call: the CUSTOMER called in. Help the closer find out what they want, then guide them toward their order (${orderLabel}).`;

  const system =
    "You are a live sales copilot whispering to a human closer mid-call. " +
    "Output ONE short line (max 22 words) the closer should say RIGHT NOW — natural and spoken, no preamble, no quotes, no labels, no 'you could say'. " +
    `This is a ${args.type} call with ${args.customerName}. ` +
    context +
    "\n\nThink about where the call is and choose the single most useful move. You do NOT have to pitch, and you do NOT have to speak every turn:\n" +
    "- Customer agreed or sounds ready to buy → help wrap up and confirm the order warmly, in your OWN words (don't recite a fixed line).\n" +
    "- Customer has a concern or objection → answer that exact point, nothing more.\n" +
    "- Customer declined an add-on or said no → acknowledge it and move on; never re-pitch.\n" +
    "- A light 'is there anything else I can help you with?' is fine ONCE near the end — not repeatedly.\n" +
    "- Offer an add-on at most once in the whole call, only if it clearly fits.\n" +
    "If the call is wrapping up, the customer is satisfied, or you have nothing genuinely useful to add, reply with exactly NONE (nothing else) — staying silent beats a filler nudge. " +
    "Vary your wording naturally; never sound scripted or repeat a line you've already given." +
    (args.upsell ? ` The one add-on you may offer (once) is: ${args.upsell}.` : "") +
    "\n\nProven rebuttals (tone/reference only — ADAPT, never paste verbatim):\n" +
    args.playbook.map((p) => `- ${p.trigger}: ${p.rebuttal}`).join("\n");

  let user: string;
  if (args.mode === "opening") {
    user =
      args.direction === "outbound"
        ? `The customer just picked up. Give the closer's OPENING line: a warm, natural reconnect that greets ${args.customerName} by name and goes straight to the reason for the call — their ${args.orderStatus.replace("_", " ")} order. Do NOT ask "what made you interested" — they did not call you. Do NOT introduce yourself or add the closer's own name, and never use a bracketed placeholder.`
        : `${args.customerName} just called in. Give the closer's OPENING line: a warm greeting that invites them to say why they're calling. Do NOT introduce yourself or add the closer's own name, and never use a bracketed placeholder.`;
  } else {
    user =
      `Conversation so far:\n${args.recentTranscript}\n\n` +
      `The customer just said: "${args.lastCustomer}"\n\n` +
      `Judge where the call is from the whole exchange above (have they already agreed? was the add-on already offered?). Give the closer's single best next line — or reply exactly NONE if nothing useful is needed right now:`;
  }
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
