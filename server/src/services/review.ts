import { getLLM, MODELS } from "./llm/index.js";

export interface ReviewCriterion {
  name: string;
  score: number;
  evidence: string;
  feedback: string;
}

export interface CallReview {
  overallScore: number; // 0-100
  outcome: "committed" | "lost" | "callback";
  summary: string;
  criteria: ReviewCriterion[];
  strengths: string[];
  improvements: string[];
  coachingRecommendations: string[];
}

const CRITERIA = [
  "Opening & rapport",
  "Discovery & listening",
  "Objection handling",
  "Product knowledge",
  "Closing & next step",
];

// Overall score is a deterministic weighted roll-up of these (sum = 1.0).
const CRITERIA_WEIGHTS: Record<string, number> = {
  "Opening & rapport": 0.15,
  "Discovery & listening": 0.2,
  "Objection handling": 0.25,
  "Product knowledge": 0.15,
  "Closing & next step": 0.25,
};

function systemPrompt(): string {
  return [
    "You are a demanding phone-sales QA coach for a done-for-you sales team.",
    "You grade one recorded call between a closer (internal) and a customer (external).",
    "Be fair but exacting: reward concrete selling behaviour, penalise missed buying signals,",
    "weak discovery, and soft closes. Ground every criterion score in the transcript.",
    "",
    "Grade EACH criterion on this fixed scale (same bar every call):",
    "  90-100 = textbook, nothing to fix",
    "  75-89  = strong, only minor polish",
    "  60-74  = competent but missed real chances",
    "  40-59  = weak, clear gaps",
    "  0-39   = poor or absent",
    "Do not compute the overall score yourself — it is derived from the criteria. Focus on",
    "grading each criterion accurately against the scale above and citing evidence.",
    "",
    "Return ONLY a JSON object, no prose, no markdown fences, with exactly this shape:",
    "{",
    '  "overallScore": <0-100 integer>,',
    '  "outcome": "committed" | "lost" | "callback",',
    '  "summary": "<2-3 sentence plain-English recap of what happened>",',
    '  "criteria": [',
    `    { "name": "<one of: ${CRITERIA.join(", ")}>", "score": <0-100>, "evidence": "<short quote from the transcript>", "feedback": "<one specific sentence>" }`,
    "  ],",
    '  "strengths": ["<short>", ...],',
    '  "improvements": ["<short>", ...],',
    '  "coachingRecommendations": ["<specific, actionable>", ...]',
    "}",
    `Grade all ${CRITERIA.length} criteria. "evidence" must be text that actually appears in the transcript;`,
    'if a criterion never came up, score it and set evidence to "(not addressed on this call)".',
    'outcome: judge the MEANING of the whole conversation, not specific keywords. "committed" if the',
    '  customer agreed to buy or clearly signalled they are ready to go ahead with the purchase — a',
    '  genuinely satisfied, ready-to-proceed customer counts, however they phrase it. "callback" if',
    '  they asked to be contacted later or stayed undecided. "lost" if they declined. Never output',
    '  "won": a paid sale is confirmed separately at checkout, never inferred from the transcript.',
  ].join("\n");
}

function userPrompt(input: { transcriptText: string; leadType?: string; orderTotalCents?: number; direction?: string }): string {
  const dollars = input.orderTotalCents != null ? `$${(input.orderTotalCents / 100).toFixed(2)}` : "unknown";
  return [
    `Call direction: ${input.direction ?? "unknown"}`,
    `Lead type: ${input.leadType ?? "unknown"}`,
    `Order value this call is about: ${dollars}`,
    "",
    "Transcript:",
    input.transcriptText,
  ].join("\n");
}

export async function reviewConversation(input: {
  transcriptText: string;
  leadType?: string;
  orderTotalCents?: number;
  direction?: string;
}): Promise<CallReview> {
  const system = systemPrompt();
  const user = userPrompt(input);
  const llm = getLLM();

  const raw = await llm.complete({
    system,
    messages: [{ role: "user", content: user }],
    model: MODELS.reasoning,
    temperature: 0.2, // steadier scores run-to-run
    maxTokens: 2000,
  });
  let parsed = extractJson(raw);

  // Fallback to strict-JSON mode if the reasoner's output wasn't usable.
  if (!Array.isArray(parsed.criteria) || !parsed.summary) {
    try {
      const strict = await llm.complete({
        system,
        messages: [{ role: "user", content: user }],
        model: MODELS.fast,
        json: true,
        temperature: 0.2,
        maxTokens: 1600,
      });
      const alt = extractJson(strict);
      if (Array.isArray(alt.criteria) && alt.summary) parsed = alt;
    } catch {
      /* keep the reasoner result */
    }
  }

  return normalizeReview(parsed);
}

function normalizeReview(p: any): CallReview {
  const criteria: ReviewCriterion[] = Array.isArray(p?.criteria)
    ? p.criteria.map((c: any) => ({
        name: String(c?.name ?? "").slice(0, 60) || "Criterion",
        score: clamp(c?.score),
        evidence: String(c?.evidence ?? "").slice(0, 400),
        feedback: String(c?.feedback ?? "").slice(0, 400),
      }))
    : [];
  return {
    overallScore: rollupOverall(criteria, clamp(p?.overallScore)),
    outcome: normalizeOutcome(p?.outcome),
    summary: String(p?.summary ?? ""),
    criteria,
    strengths: strArr(p?.strengths),
    improvements: strArr(p?.improvements),
    coachingRecommendations: strArr(p?.coachingRecommendations),
  };
}

export function rollupOverall(criteria: ReviewCriterion[], fallback: number): number {
  if (criteria.length === 0) return fallback;
  let totalW = 0;
  let acc = 0;
  for (const c of criteria) {
    const w = CRITERIA_WEIGHTS[c.name] ?? 1;
    totalW += w;
    acc += w * c.score;
  }
  return totalW ? Math.round(acc / totalW) : fallback;
}

function strArr(v: unknown): string[] {
  return Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean).slice(0, 8) : [];
}

function clamp(n: unknown): number {
  const x = Math.round(Number(n));
  return Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 0;
}

function normalizeOutcome(o: unknown): "committed" | "lost" | "callback" {
  const v = String(o ?? "").toLowerCase();
  if (v.includes("lost")) return "lost";
  // "won" can only come from a stray model answer; on the call that still just means they committed.
  if (v.includes("commit") || v.includes("won")) return "committed";
  return "callback";
}

function extractJson(s: string): any {
  const cleaned = s.replace(/```json/gi, "").replace(/```/g, "").trim();
  const candidates = [cleaned, ...balancedObjects(cleaned)].sort((a, b) => b.length - a.length);
  for (const c of candidates) {
    try {
      const v = JSON.parse(c);
      if (v && typeof v === "object") return v;
    } catch {
      /* next */
    }
  }
  return {};
}

function balancedObjects(s: string): string[] {
  const out: string[] = [];
  let depth = 0,
    start = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (s[i] === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) out.push(s.slice(start, i + 1));
    }
  }
  return out;
}
