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
  avoid?: string[]; // lines already suggested this call — never repeat or lightly reword them
}) {
  const itemLabel = args.items.map((i) => `${i.qty}x ${i.title}`).join(", ") || "their order";
  const orderLabel = `${itemLabel} (${money(args.orderTotal)}, ${args.orderStatus.replace("_", " ")})`;

  const call =
    args.direction === "outbound"
      ? `OUTBOUND — the closer dialed ${args.customerName}; they did NOT call in and are NOT already asking to buy. Reconnect warmly and lead them back to finishing their order.`
      : `INBOUND — ${args.customerName} called in. Find their need fast, then steer toward their order.`;

  const system =
    `You are the live copilot for an elite phone closer. Whisper the closer's exact next line to move this ${args.type} call toward CLOSING ${orderLabel}. You're a natural CLOSER, not a Q&A bot — every line builds value and guides to the close.\n` +
    `Call: ${call}\n\n` +
    `FORMAT: a signal tag in brackets, a space, then ONE short spoken line (8–16 words) to say RIGHT NOW. Tags: [PRICE] [TRUST] [TIMING] [NEED] [COMPETITOR] [STALL] [BUYING] [QUESTION] [OPENING] [CLOSE] [OTHER]. Example: [PRICE] I hear you — let's find a plan that fits. Warm, human, no preamble or quotes, never a [name] placeholder.\n\n` +
    `Read where the call is and what the customer's last turn really is, then pick the best move:\n` +
    `- Objection (price/trust/timing/"too expensive"/"no") → acknowledge, then ask one sharp question OR reframe the value, and move to close. Always a line; never pushy.\n` +
    `- Hesitation → surface the real blocker and give an honest reason to act now.\n` +
    `- Question → answer briefly AND advance in the same breath.\n` +
    `- Buying signal / agreement → close ONCE; don't repeat a lock-in line you already said.\n` +
    `- Thanks / done / goodbye → the sale is WON: give ONE warm sign-off (e.g. [OTHER] Thank you so much, ${args.customerName} — you're all set, enjoy them and reach out anytime!), never a re-pitch or another "quick confirmation". Once only.\n` +
    `- Declines an add-on → drop that add-on, keep guiding the core order.\n\n` +
    `Never surrender or go quiet on an objection ("no"/"too expensive" is where the sale is won), but never be pushy or desperate — persuade with genuine value, empathy and rapport so they WANT to say yes. Vary wording; never repeat a line.\n` +
    `Reply exactly NONE (no tag) when a line won't help: the customer hasn't finished (mid-sentence, trailing off, or a backchannel while the closer talks); the "customer" line is just the closer's own words or your last line echoing back (audio bleed) — never answer yourself; or you already gave your sign-off and they're just acknowledging. A FIRST thanks/goodbye is NOT NONE — it gets the sign-off.` +
    (args.upsell ? ` Offer this add-on at most ONCE if it fits: ${args.upsell}.` : "") +
    (args.avoid && args.avoid.length
      ? `\n\nAlready said (do NOT repeat or reword; make a new move or NONE):\n` + args.avoid.map((l) => `- ${l}`).join("\n")
      : "") +
    `\n\nRebuttal ideas (adapt, don't paste):\n` +
    args.playbook.slice(0, 4).map((p) => `- ${p.trigger}: ${p.rebuttal}`).join("\n");

  let user: string;
  if (args.mode === "opening") {
    user =
      args.direction === "outbound"
        ? `${args.customerName} just picked up. Give the OPENING line tagged [OPENING]: a warm, natural reconnect that greets them by name and goes straight to the reason for the call — their ${args.orderStatus.replace("_", " ")} order — opening the door to closing it. Do NOT ask "what made you interested" (they did not call you); do not introduce yourself or add a name.`
        : `${args.customerName} just called in. Give the OPENING line tagged [OPENING]: a warm greeting that invites them to say why they're calling. Do not introduce yourself or add a name.`;
  } else {
    user =
      `Conversation so far:\n${args.recentTranscript}\n\n` +
      `The customer just said: "${args.lastCustomer}"\n\n` +
      `Reply with the signal tag + the closer's single best next line to drive toward the close. Reply NONE only if there's nothing to respond to yet.`;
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
