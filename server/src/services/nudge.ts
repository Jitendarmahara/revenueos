export type Objection = { trigger: string; rebuttal: string };

// Keyword -> pre-computed rebuttal, so a nudge is instant (no LLM round-trip).
const SYNONYMS: Record<string, string[]> = {
  price: ["price", "expensive", "cost", "afford", "cheaper", "budget", "money", "pricey", "too much", "discount"],
  shipping: ["ship", "shipping", "delivery", "deliver", "arrive", "tracking", "when will"],
  timing: ["later", "not now", "busy", "time", "think about", "rush", "wait", "next month", "call back", "not ready"],
  trust: ["scam", "legit", "trust", "not sure", "reviews", "guarantee", "real", "safe", "skeptical", "worried"],
  need: ["need", "already have", "enough", "why", "use", "necessary", "don't want", "do not want", "no thanks"],
  quality: ["quality", "work", "effective", "results", "does it", "will it"],
  interest: ["interested", "not interested", "maybe", "cancel", "stop"],
  value: ["worth", "value", "benefit", "roi", "why pay", "justify", "pay more"],
  overwhelm: ["overwhelm", "too much", "complicated", "confusing", "a lot", "complex"],
  competitor: ["competitor", "another", "elsewhere", "someone else", "amazon", "alternative", "other option"],
  quantity: ["quantity", "how many", "too many", "smaller", "less", "just one", "bulk"],
  commitment: ["commit", "subscription", "contract", "lock in", "cancel anytime", "obligation"],
};

// A small, curated set of strong GENERAL rebuttals — the instant layer. Fires in
// microseconds for the common objections with no per-lead generation needed; the LLM
// handles everything specific to the actual product and what the customer just said.
export const UNIVERSAL_PLAYBOOK: Objection[] = [
  { trigger: "price", rebuttal: "I hear you on the price — let's make sure the value matches it. What would make this an easy yes for you?" },
  { trigger: "timing", rebuttal: "Totally fair — what would need to change for the timing to work? I'd rather get it right than rush you." },
  { trigger: "trust", rebuttal: "Great question — we back this with a money-back guarantee, so there's no real risk in trying it." },
  { trigger: "shipping", rebuttal: "Good question — let me check the delivery window for your address so you know exactly when it lands." },
  { trigger: "need", rebuttal: "Makes sense — tell me what you're trying to solve, and I'll be straight about whether this is right for you." },
  { trigger: "value", rebuttal: "Fair — let me show you exactly what you get, so it's clear why people feel it's worth it." },
  { trigger: "competitor", rebuttal: "Reasonable to compare — what matters most to you? I'll be honest about where we win and where we don't." },
  { trigger: "commitment", rebuttal: "No long lock-in — you can start and adjust as you go, so you're never stuck." },
];

/** Best matching objection for a customer utterance, or null if nothing fits. */
export function matchPlaybook(text: string, playbook: Objection[]): Objection | null {
  const t = text.toLowerCase();
  let best: Objection | null = null;
  let bestScore = 0;

  for (const o of playbook) {
    const label = o.trigger.toLowerCase().split(/[\s|/,]+/)[0];
    let score = 0;
    if (label && t.includes(label)) score += 2;
    for (const s of SYNONYMS[label] ?? []) if (t.includes(s)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  return bestScore > 0 ? best : null;
}
