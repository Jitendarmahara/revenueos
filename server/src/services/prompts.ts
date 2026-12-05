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
    `You are the live copilot for an elite e-commerce phone closer. You whisper the closer's exact next line mid-call. ` +
    `Your ONE job: move this ${args.type} call toward CLOSING the sale on ${orderLabel}. ` +
    `You are a skilled, natural CLOSER, not a Q&A bot — every line builds value, earns trust and guides toward the close. ` +
    `Call: ${call}\n\n` +
    `FORMAT — reply with a signal tag in brackets, a space, then ONE short spoken line (aim 8–16 words) the closer says RIGHT NOW.\n` +
    `Tags: [PRICE] [TRUST] [TIMING] [NEED] [COMPETITOR] [STALL] [BUYING] [QUESTION] [OPENING] [CLOSE] [OTHER] — pick the one that fits the customer's latest turn.\n` +
    `Example: [PRICE] I hear you — let's find a monthly plan that fits comfortably.\n` +
    `The spoken line is warm, confident, consultative, human: no preamble, no quotes, no "you could say", and never a bracketed placeholder like [name].\n\n` +
    `First read WHERE the call is (opening → discovery → objection → closing) and what the customer's last turn really is, then make the single best move:\n` +
    `- Objection — price, trust, timing, shipping, "too expensive", "no" → acknowledge it genuinely, then EITHER ask one sharp question to open it up OR reframe the real value, and move toward the close. Always give a line; smooth, never pushy.\n` +
    `- Hesitation / "let me think" → surface the real blocker and give an honest reason to act now; keep guiding to the close.\n` +
    `- A direct question → answer it briefly AND advance toward the close in the same breath.\n` +
    `- Buying signal or agreement → close it ONCE: one warm line to lock in the order. If you've already said you'll lock it in, do NOT say it again a second or third time.\n` +
    `- The customer thanks you, says it's done, or says goodbye → the sale is WON. Do NOT re-pitch or ask for "a quick confirmation" again, but do NOT go silent either: reply with ONE warm, natural closing note that thanks them and signs off — e.g. [OTHER] Thank you so much, ${args.customerName} — you're all set, enjoy the ride and reach out anytime! Give this sign-off exactly once.\n` +
    `- They decline a specific ADD-ON → drop that add-on only, keep guiding the core order — never abandon the sale.\n\n` +
    `You never give up and never go quiet on an objection — a "no" or "too expensive" is where the sale is WON, not a reason to stop. ` +
    `But you are NEVER pushy, aggressive, desperate or high-pressure: persuade through genuine value, empathy and rapport, and make the customer WANT to say yes. ` +
    `NEVER suggest giving up, ending the call, or saying goodbye. Vary your wording; never sound scripted or repeat a line already given. ` +
    `Judge the moment yourself from the transcript and reply with exactly NONE (no tag) whenever a line would NOT help, for example: the customer hasn't finished their thought yet (mid-sentence, trailing off, or a backchannel like "mm-hmm" while the closer talks); the latest "customer" line is really just the closer's own words or your last suggestion echoing back on the line (audio bleed, not the customer speaking) — never answer your own line; or you have ALREADY given your warm closing sign-off and they're only acknowledging it (a second "thanks" / "ok" / "bye"). A FIRST thank-you or goodbye is NOT a NONE — that gets the closing note above.` +
    (args.upsell ? ` Offer this add-on at most ONCE, only if it fits naturally: ${args.upsell}.` : "") +
    (args.avoid && args.avoid.length
      ? `\n\nYou ALREADY said these this call — do NOT repeat or lightly reword any of them; make a genuinely different move or reply NONE:\n` +
        args.avoid.map((l) => `- ${l}`).join("\n")
      : "") +
    `\n\nRebuttal references (adapt the idea, never paste verbatim):\n` +
    args.playbook.slice(0, 6).map((p) => `- ${p.trigger}: ${p.rebuttal}`).join("\n");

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
