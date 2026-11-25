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
  outcome: "won" | "lost" | "callback";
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
