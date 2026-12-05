// Backend origin; set VITE_API_BASE in prod.
export const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:4000";
export const WS_BASE = API_BASE.replace(/^http/, "ws");

export type Lead = {
  id: string;
  type: "recovery" | "upsell" | "reorder" | "high_ticket";
  score: number;
  status: string;
  assignedTo: string | null;
  createdAt: string;
  customer: { name: string; email: string; phone: string };
  order: {
    total: number; // cents
    status: string;
    items: { title: string; qty: number; price: number }[] | null;
  };
};

export async function getLeads(): Promise<Lead[]> {
  const r = await fetch(`${API_BASE}/leads`);
  return r.json();
}

export async function fireEvent(): Promise<void> {
  await fetch(`${API_BASE}/webhooks/dev/fire-event`, { method: "POST" });
}

export type Objection = { trigger: string; rebuttal: string };
export type Prep = {
  summary: string;
  talkingTrack: string[];
  objections: Objection[];
  upsell: string;
};
export type PrepResult = { prep: Prep; playbook: Objection[]; cached: boolean; ms?: number };

export async function getPrep(leadId: string): Promise<PrepResult> {
  const r = await fetch(`${API_BASE}/leads/${leadId}/prep`, { method: "POST" });
  if (!r.ok) throw new Error((await r.json()).error ?? "prep failed");
  return r.json();
}

// close + QA
export type PaymentLink = { url: string; amount: number; mock: boolean };
export type QAResult = {
  outcome: "committed" | "won" | "lost" | "callback";
  qaScore: number;
  summary: string;
  coachingNote: string;
};

export async function createPaymentLink(leadId: string): Promise<PaymentLink> {
  const r = await fetch(`${API_BASE}/calls/${leadId}/payment-link`, { method: "POST" });
  if (!r.ok) throw new Error((await r.json()).error ?? "payment link failed");
  return r.json();
}

export async function markPaid(leadId: string): Promise<{ ok: boolean; revenue: number }> {
  const r = await fetch(`${API_BASE}/calls/${leadId}/mark-paid`, { method: "POST" });
  if (!r.ok) throw new Error((await r.json()).error ?? "mark paid failed");
  return r.json();
}

export async function runQA(leadId: string): Promise<QAResult> {
  const r = await fetch(`${API_BASE}/calls/${leadId}/qa`, { method: "POST" });
  if (!r.ok) throw new Error((await r.json()).error ?? "qa failed");
  return r.json();
}

// Recording -> transcription -> QA (the Aircall post-call path). Runs on a sample
// recording today; identical downstream once a real Aircall recording is provided.
export type Utterance = { speaker: string; text: string; start: number; end: number };
export type Transcription = { language: string; utterances: Utterance[] };
export type AnalyzeResult = {
  slug: string;
  engine: string;
  transcription: Transcription;
  qa: QAResult;
};

export async function analyzeRecording(leadId: string, slug?: string): Promise<AnalyzeResult> {
  const r = await fetch(`${API_BASE}/calls/${leadId}/analyze-recording`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(slug ? { slug } : {}),
  });
  if (!r.ok) throw new Error((await r.json()).error ?? "analyze failed");
  return r.json();
}

// dashboard rollup
export type LeaderRow = { name: string; revenueRecovered: number; callsHandled: number };
export type CloseRow = { name: string; revenue: number; type: Lead["type"]; at: string | null };
export type Metrics = {
  revenueToday: number;
  wonToday: number;
  inProgress: number;
  inQueue: number;
  pipeline: number;
  avgQa: number | null;
  leaderboard: LeaderRow[];
  recentCloses: CloseRow[];
};

export async function getMetrics(): Promise<Metrics> {
  const r = await fetch(`${API_BASE}/metrics`);
  return r.json();
}

// Completed-calls history (outcome, score, summary, coaching, revenue).
export type CallHistoryRow = {
  leadId: string;
  customer: string;
  type: Lead["type"];
  orderTotal: number;
  outcome: "committed" | "won" | "lost" | "callback";
  reviewStatus: string;
  qaScore: number | null;
  summary: string | null;
  coachingNote: string | null;
  revenue: number;
  fromRecording: boolean;
  endedAt: string | null;
};

export async function getCallHistory(): Promise<CallHistoryRow[]> {
  const r = await fetch(`${API_BASE}/calls/history`);
  return r.json();
}

// ---- Aircall review pipeline ----
export type ReviewCriterion = { name: string; score: number; evidence: string; feedback: string };
export type CallReview = {
  overallScore: number;
  outcome: "committed" | "won" | "lost" | "callback";
  summary: string;
  criteria: ReviewCriterion[];
  strengths: string[];
  improvements: string[];
  coachingRecommendations: string[];
};
export type AircallCallRow = {
  aircallCallId: string;
  leadId: string | null;
  revenue: number;
  source: "aircall" | "live" | "recording" | string;
  customer: string;
  closer: string;
  direction: string;
  durationSec: number | null;
  matchStatus: string | null;
  transcriptKind: string | null;
  reviewStatus: string;
  outcome: "committed" | "won" | "lost" | "callback" | null;
  qaScore: number | null;
  summary: string | null;
  coachingNote: string | null;
  review: CallReview | null;
  transcript: { role: string; text: string; ts: number }[] | null;
  endedAt: string | null;
};
export type TeamRow = {
  name: string;
  calls: number;
  reviewed: number;
  won: number;
  committed: number;
  lost: number;
  callback: number;
  avgQa: number | null;
  winRate: number | null;
};

export async function getAircallCalls(): Promise<AircallCallRow[]> {
  const r = await fetch(`${API_BASE}/aircall/calls`);
  return r.json();
}

export async function getTeam(): Promise<TeamRow[]> {
  const r = await fetch(`${API_BASE}/aircall/team`);
  return r.json();
}

export async function importAircall(): Promise<{ started: number }> {
  const r = await fetch(`${API_BASE}/aircall/import`, { method: "POST" });
  if (!r.ok) throw new Error((await r.json()).error ?? "import failed");
  return r.json();
}

export async function dialNumber(to: string): Promise<{ ok: boolean; dialing: string }> {
  const r = await fetch(`${API_BASE}/aircall/dial`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to }),
  });
  if (!r.ok) throw new Error((await r.json()).error ?? "dial failed");
  return r.json();
}

export async function reviewLiveCall(callId: number | string): Promise<void> {
  await fetch(`${API_BASE}/aircall/review-live/${callId}`, { method: "POST" });
}

// The call currently on air (null if none) — so the coach banner only shows during a live call.
export type ActiveLive = {
  callId: string;
  leadId: string | null;
  customerName: string;
  detail?: string;
  direction?: "inbound" | "outbound";
  suggestion: { source: "quick" | "ai"; text: string } | null;
} | null;

export async function getActiveLive(): Promise<ActiveLive> {
  const r = await fetch(`${API_BASE}/aircall/live`);
  return r.json();
}

// Tell the coach which lead we're about to call, so only that call activates it, with context.
export async function armCoach(leadId: string): Promise<void> {
  await fetch(`${API_BASE}/aircall/coach/arm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ leadId }),
  }).catch(() => {});
}

// The widget gives us the real call id the moment it dials — bind it to the lead directly.
export async function bindCoach(callId: string, leadId: string): Promise<void> {
  await fetch(`${API_BASE}/aircall/coach/bind`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callId, leadId }),
  }).catch(() => {});
}

// Inbound callback: tell the coach who's ringing in so it opens with their context.
export async function inboundCoach(callId: string, from: string): Promise<void> {
  await fetch(`${API_BASE}/aircall/coach/inbound`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callId, from }),
  }).catch(() => {});
}

// End the coach session from the widget on hang-up, using the same call id we bound with.
export async function endCoach(callId: string): Promise<void> {
  await fetch(`${API_BASE}/aircall/coach/end`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callId }),
  }).catch(() => {});
}

export type Config = { sandbox: boolean };
export async function getConfig(): Promise<Config> {
  const r = await fetch(`${API_BASE}/config`);
  return r.json();
}
