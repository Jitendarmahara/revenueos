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
