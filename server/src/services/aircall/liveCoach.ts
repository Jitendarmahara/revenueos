import { prisma } from "../../db.js";
import { emit } from "../events.js";
import { getCall } from "./client.js";
import { matchLeadForCall, normalizePhone, phoneMatch } from "../correlation.js";
import { matchPlaybook, UNIVERSAL_PLAYBOOK, type Objection } from "../nudge.js";
import { nudgeMessages } from "../prompts.js";
import { getLLM, MODELS } from "../llm/index.js";
import type { LeadType } from "../scoring.js";

// One in-flight call. Built once (lead + playbook loaded), then fed utterances live.
type Line = { role: "customer" | "closer"; text: string; ts: number };
type Session = {
  callId: string;
  leadId: string | null;
  direction: "inbound" | "outbound";
  customerName: string;
  detail: string; // short "who/what" line for the panel header
  type: LeadType;
  orderStatus: string;
  orderTotal: number;
  items: { title: string; qty: number; price: number }[];
  playbook: Objection[];
  upsell: string;
  transcript: Line[];
  gen: number; // bumps on each new customer turn so a stale stream self-cancels
  opened: boolean;
  lastSuggestion: { source: "quick" | "ai"; text: string } | null;
  lastActivityAt: number;
};

const sessions = new Map<string, Session>();

// Safety net: if call.ended never arrives, an idle session must not linger (and keep
// the banner up). Sweep it after a few minutes of silence.
const IDLE_MS = 90_000;
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.lastActivityAt > IDLE_MS) endLiveSession(id);
}, 60_000).unref?.();
// The call currently on air, so a page refresh mid-call can restore the banner
// (and, with no active call, show nothing instead of a stale line).
let activeCallId: string | null = null;

// Only restore the panel on load for a call that's genuinely still active. A session with
// no recent activity is treated as over, so a stale/leftover one never pops up before a call.
const RESTORE_FRESH_MS = 45_000;
export function getActiveLive() {
  if (!activeCallId) return null;
  const s = sessions.get(activeCallId);
  if (!s) return null;
  if (Date.now() - s.lastActivityAt > RESTORE_FRESH_MS) return null;
  return { callId: s.callId, leadId: s.leadId, customerName: s.customerName, detail: s.detail, direction: s.direction, suggestion: s.lastSuggestion };
}

// The closer "arms" a lead by clicking Call in the dashboard. Only a call that matches
// an armed lead activates the coach — so it never fires for other agents' calls on the
// shared account, and it knows exactly who is being called.
type Armed = { leadId: string; phone: string; at: number };
const armed: Armed[] = [];
const ARM_TTL = 120_000;

export function armLead(leadId: string, phone: string): void {
  const now = Date.now();
  for (let i = armed.length - 1; i >= 0; i--) if (now - armed[i].at > ARM_TTL) armed.splice(i, 1);
  armed.push({ leadId, phone: normalizePhone(phone), at: now });
}

function findArmed(rawPhone: string): Armed | null {
  const now = Date.now();
  for (let i = armed.length - 1; i >= 0; i--) {
    const a = armed[i];
    if (now - a.at > ARM_TTL) continue;
    if (phoneMatch(a.phone, rawPhone)) return a;
  }
  return null;
}

// Aircall's realtime payload shape isn't pinned in the docs — parse defensively and
// log the raw body on the first hit so we adapt to what actually arrives.
let loggedShape = false;

export async function onRealtimeUtterances(event: any): Promise<void> {
  const data = event?.data ?? event ?? {};
  const callId = String(data?.call?.id ?? data?.id ?? "").trim();
  const direction = (data?.call?.direction ?? data?.direction) === "inbound" ? "inbound" : "outbound";
  const utterances: any[] = Array.isArray(data?.utterances) ? data.utterances : [];

  if (!loggedShape) {
    loggedShape = true;
    console.log("[liveCoach] first realtime payload:", JSON.stringify(event).slice(0, 1200));
  }
  if (!callId || utterances.length === 0) return;

  // Only coach a call the closer armed from the dashboard (prewarmed on call.created).
  const session = sessions.get(callId);
  if (!session) return;
  session.lastActivityAt = Date.now();

  // internal = our closer, external = the customer. Keep only new, non-empty lines.
  let newestCustomer: string | null = null;
  for (const u of utterances) {
    const text = String(u?.text ?? "").trim();
    if (!text) continue;
    const role = u?.participant_type === "external" ? "customer" : "closer";
    session.transcript.push({ role, text, ts: Number(u?.timestamp) || Date.now() });
    if (role === "customer") newestCustomer = text;
  }

  // The LLM is the real-time suggestion — it reads the full context and what was just
  // said, not keywords, so it won't misfire on "it's expensive… but I'll take it".
  if (newestCustomer && /[a-z0-9]/i.test(newestCustomer)) {
    void generateLine(session, "reply", newestCustomer);
  }
}

export function endLiveSession(callId: string): boolean {
  const id = String(callId);
  const existed = sessions.has(id);
  if (existed) emit("coach.ended", { callId: id });
  if (activeCallId === id) activeCallId = null;
  sessions.delete(id);
  return existed;
}

async function ensureSession(
  callId: string,
  direction: "inbound" | "outbound",
  explicitLeadId?: string | null,
  callerLabel?: string // fallback identity for an inbound call we can't match to a lead
): Promise<Session> {
  const existing = sessions.get(callId);
  if (existing) return existing;

  // The lead is known from the dashboard click (armed); only fall back to phone
  // correlation if, for some reason, we weren't told who.
  let leadId: string | null = explicitLeadId ?? null;
  let playbook: Objection[] = [];
  let upsell = "";
  let customerName = callerLabel || "the customer";
  let type: LeadType = "recovery";
  let orderStatus = "abandoned";
  let orderTotal = 0;
  let items: { title: string; qty: number; price: number }[] = [];

  if (!leadId) {
    try {
      const call = await getCall(callId);
      const match = await matchLeadForCall(call);
      leadId =
        match.status === "matched"
          ? match.leadId
          : match.status === "ambiguous"
            ? match.candidateLeadIds[0]
            : null;
    } catch (e: any) {
      console.error(`[liveCoach] correlate ${callId} failed:`, e?.message ?? e);
    }
  }

  if (leadId) {
    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      include: { order: { include: { customer: true } } },
    });
    if (lead) {
      playbook = safeJson<Objection[]>(lead.playbook) ?? [];
      const prep = safeJson<any>(lead.prep) ?? {};
      upsell = prep.upsell ?? "";
      customerName = lead.order.customer.name;
      type = lead.type as LeadType;
      orderStatus = lead.order.status;
      orderTotal = lead.order.total;
      items = safeJson<typeof items>(lead.order.items) ?? [];
    }
  }

  // No per-lead playbook (prep is now optional) -> use the curated universal set for the
  // instant layer. The LLM, which has the full lead + conversation context, does the rest.
  if (!playbook.length) playbook = UNIVERSAL_PLAYBOOK;

  // Short "who/what" line for the panel: product · order status · value (known leads),
  // otherwise just the caller so the closer knows who's on the line.
  const money = orderTotal ? `$${(orderTotal / 100).toLocaleString("en-US")}` : "";
  const detail = leadId
    ? [items[0]?.title, orderStatus, money].filter(Boolean).join(" · ")
    : callerLabel
      ? `${direction === "inbound" ? "Inbound" : "Outbound"} · ${callerLabel}`
      : "";

  const session: Session = {
    callId,
    leadId,
    direction,
    customerName,
    detail,
    type,
    orderStatus,
    orderTotal,
    items,
    playbook,
    upsell,
    transcript: [],
    gen: 0,
    opened: false,
    lastSuggestion: null,
    lastActivityAt: Date.now(),
  };
  sessions.set(callId, session);
  activeCallId = callId;
  emit("coach.active", { callId, leadId, customerName, detail, direction, playbookSize: playbook.length });
  // Give the closer their opening line the moment the call connects — before the customer speaks.
  session.opened = true;
  void generateLine(session, "opening");
  return session;
}

// On call.created: activate the coach ONLY if this call matches a lead the closer armed
// (clicked Call on). Loads the lead + playbook and fires the opening line before the first
// word. Returns false for any call that wasn't initiated from the dashboard.
export async function prewarmFromCall(callId: string, direction: string, rawDigits?: string): Promise<boolean> {
  if (armed.length === 0) return false; // nothing armed from the dashboard -> not one of our calls
  const a = findArmed(normalizePhone(rawDigits ?? ""));
  if (!a) return false;
  try {
    await ensureSession(String(callId), direction === "inbound" ? "inbound" : "outbound", a.leadId);
    return true;
  } catch (e: any) {
    console.error(`[liveCoach] prewarm ${callId} failed:`, e?.message ?? e);
    return false;
  }
}

// The reliable path for a dashboard-initiated call: the Aircall widget hands the browser the
// exact call id the moment it starts dialing, so we bind that call id to the lead directly —
// no correlating against the account-wide webhook flood.
export async function bindCall(callId: string, leadId: string, direction: "inbound" | "outbound" = "outbound"): Promise<void> {
  await ensureSession(String(callId), direction, leadId);
}

// Inbound callback: identify the caller by their number, match them to a lead, and open the
// coach with that context the moment the phone rings — so the suggestion is up as it's picked up.
export async function bindInbound(callId: string, fromPhone: string): Promise<void> {
  const digits = normalizePhone(fromPhone);
  let leadId: string | null = null;
  if (digits) {
    const leads = await prisma.lead.findMany({ include: { order: { include: { customer: true } } } });
    const hit = leads.find((l) => phoneMatch(normalizePhone(l.order.customer.phone), digits));
    leadId = hit?.id ?? null;
  }
  const callerLabel = fromPhone?.trim() || "Unknown caller";
  await ensureSession(String(callId), "inbound", leadId, callerLabel);
}

// Streams the LLM line to the dashboard token-by-token so the first words show in
// a few hundred ms. A NONE-safe gate holds the opening tokens until we know the model
// isn't choosing silence, so "NONE" never flashes on screen.
async function generateLine(session: Session, mode: "opening" | "reply", lastCustomer?: string): Promise<void> {
  const myGen = ++session.gen;
  session.lastActivityAt = Date.now(); // keep an actively-coached call "fresh" for restore
  const id = Math.random().toString(36).slice(2);
  const recent = session.transcript.slice(-6).map((t) => `${t.role}: ${t.text}`).join("\n");

  const { system, user } = nudgeMessages({
    mode,
    direction: session.direction,
    customerName: session.customerName,
    type: session.type,
    orderStatus: session.orderStatus,
    orderTotal: session.orderTotal,
    items: session.items,
    playbook: session.playbook,
    upsell: session.upsell,
    recentTranscript: recent,
    lastCustomer,
  });

  let full = "";
  let holding = "";
  let decided = false;
  let started = false;
  let streamError = false;

  try {
    for await (const delta of getLLM().stream({
      system,
      messages: [{ role: "user", content: user }],
      model: MODELS.fast,
      temperature: 0.7,
      maxTokens: 70,
    })) {
      if (session.gen !== myGen) return; // a newer turn superseded this one
      full += delta;

      if (!decided) {
        holding += delta;
        const probe = holding.trimStart().toUpperCase().replace(/[^A-Z]/g, "");
        if (probe.length < 4 && "NONE".startsWith(probe)) continue; // still might be NONE
        decided = true;
        if (probe.startsWith("NONE")) {
          if (mode === "opening") break; // opening always needs a line — fall back below
          return; // silence beats filler
        }
        started = true;
        emit("coach.start", { callId: session.callId, leadId: session.leadId, id });
        emit("coach.token", { callId: session.callId, id, delta: holding });
        holding = "";
      } else {
        emit("coach.token", { callId: session.callId, id, delta });
      }
    }
  } catch (e: any) {
    streamError = true;
    console.error(`[liveCoach] stream ${session.callId} failed:`, e?.message ?? e);
  }

  if (session.gen !== myGen) return;

  let text = clean(full);
  const isNone = text.toUpperCase().replace(/[^A-Z]/g, "") === "NONE" || !text;
  if (isNone) {
    if (mode !== "opening") {
      // The LLM gave nothing. If it genuinely FAILED, drop to a universal line so the
      // closer is never left hanging. If it chose silence (NONE), stay silent.
      if (streamError && lastCustomer) {
        const hit = matchPlaybook(lastCustomer, UNIVERSAL_PLAYBOOK);
        if (hit) {
          if (!started) emit("coach.start", { callId: session.callId, leadId: session.leadId, id });
          session.lastSuggestion = { source: "quick", text: hit.rebuttal };
          emit("coach.done", { callId: session.callId, id, text: hit.rebuttal });
          return;
        }
      }
      if (started) emit("coach.done", { callId: session.callId, id, text: "" });
      return;
    }
    text = session.direction === "outbound"
      ? `Hi ${session.customerName}, it's about your recent order — is now an okay moment?`
      : `Thanks for calling, ${session.customerName} — how can I help today?`;
  }

  if (!started) emit("coach.start", { callId: session.callId, leadId: session.leadId, id });
  session.lastSuggestion = { source: "ai", text };
  emit("coach.done", { callId: session.callId, id, text });
}

function clean(s: string): string {
  return s
    .replace(/\s*\[[^\]]*\]\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.!?;:—-])/g, "$1")
    .trim();
}

function safeJson<T>(s: string | null): T | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}
