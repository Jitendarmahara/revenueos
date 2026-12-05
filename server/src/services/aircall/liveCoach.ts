import { prisma } from "../../db.js";
import { emit } from "../events.js";
import { getCall } from "./client.js";
import { matchLeadForCall, normalizePhone, phoneMatch } from "../correlation.js";
import { matchPlaybook, UNIVERSAL_PLAYBOOK, type Objection } from "../nudge.js";
import { nudgeMessages } from "../prompts.js";
import { fastLLM } from "../llm/index.js";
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
  recentLines: string[]; // AI lines already suggested this call — to avoid repeating them
  lastActivityAt: number;
  pending: string; // customer phrases coalesced while they keep talking
  pendingSince: number; // when the current pending thought began (0 = none)
  debounce: ReturnType<typeof setTimeout> | null; // fires one suggestion on a pause OR a hard cap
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

// A single live utterance from our own transcription (browser audio -> Deepgram streaming).
// This is the exact seam the Aircall realtime webhook would have driven: push the line into
// the open session and, when it's the customer, generate the next copilot suggestion. The
// call must already be bound (opened from the dashboard), so stray audio can't start a coach.
// Timing is mechanical only — no rules about what the words mean. We briefly coalesce the STT
// fragments of one turn, and let the models do the judging: Deepgram's endpointing decides where a
// turn ends (speech_final / UtteranceEnd), and the LLM decides whether the turn is actually finished
// and worth a line (it replies NONE if not). No hand-written "is this complete?" word-lists.
// A natural mid-sentence pause is ~200–500ms; a real end-of-turn gap is longer. Wait past the
// short pauses so one spoken thought isn't split into two fires (which then supersede each other).
// Deepgram's UtteranceEnd (1s) still flushes a held turn the moment the speaker truly stops.
const QUIET_GAP_MS = 650; // fire this long after the last fragment of a turn arrives
const MAX_WAIT_MS = 2200; // ...but never sit longer than this, even through continuous speech

export function feedUtterance(callId: string, role: "customer" | "closer", text: string): void {
  const session = sessions.get(String(callId));
  if (!session) return;
  const clean = text.trim();
  if (!clean) return;
  session.lastActivityAt = Date.now();
  session.transcript.push({ role, text: clean, ts: Date.now() });
  emit("coach.audio", { callId: session.callId, role }); // UI cue: which side is actually being heard
  if (role !== "customer" || !/[a-z0-9]/i.test(clean)) return;

  // Just coalesce the fragments of this turn and let a quiet gap (or Deepgram's UtteranceEnd, or the
  // cap) release it — no word-level judgement here. The LLM gets the full labelled transcript and
  // decides whether the turn is really finished, whether it's just the closer echoing back, and
  // whether a line even helps (else it replies NONE).
  session.pending = session.pending ? `${session.pending} ${clean}` : clean;
  if (!session.pendingSince) session.pendingSince = Date.now();
  if (session.debounce) clearTimeout(session.debounce);
  const elapsed = Date.now() - session.pendingSince;
  session.debounce = setTimeout(() => firePending(session), Math.max(0, Math.min(QUIET_GAP_MS, MAX_WAIT_MS - elapsed)));
}

// Deepgram marks a real turn boundary (~1s gap after the last word). If a still-open thought is
// waiting, fire it now instead of sitting until the cap — the customer has clearly stopped.
export function flushTurn(callId: string, role: "customer" | "closer"): void {
  if (role !== "customer") return;
  const session = sessions.get(String(callId));
  if (!session || !session.pending.trim()) return;
  if (session.debounce) clearTimeout(session.debounce);
  firePending(session);
}

function firePending(session: Session): void {
  const said = session.pending.trim();
  session.pending = "";
  session.pendingSince = 0;
  session.debounce = null;
  if (said) {
    console.log(`[coach] generating on customer: ${said}`);
    void generateLine(session, "reply", said); // bumps gen, superseding any stream in flight
  }
}

// Whether a coach is live for this call — lets the audio bridge drop audio for a call that
// wasn't started from the dashboard.
export function hasLiveSession(callId: string): boolean {
  return sessions.has(String(callId));
}

export function endLiveSession(callId: string): boolean {
  const id = String(callId);
  const session = sessions.get(id);
  if (session) {
    if (session.debounce) clearTimeout(session.debounce);
    session.gen++; // cancel any suggestion still streaming
  }
  const existed = !!session;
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
    recentLines: [],
    lastActivityAt: Date.now(),
    pending: "",
    pendingSince: 0,
    debounce: null,
  };
  sessions.set(callId, session);
  const prevActive = activeCallId;
  activeCallId = callId;
  emit("coach.active", { callId, leadId, customerName, detail, direction, playbookSize: playbook.length });
  // A closer is only ever on ONE call, so a new call supersedes any previous session — otherwise a
  // stale/aborted attempt keeps generating until the idle sweep. The panel already switched on the
  // coach.active above, so the superseded call's coach.ended is ignored by the client (no flicker).
  if (prevActive && prevActive !== callId) endLiveSession(prevActive);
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
    avoid: session.recentLines.slice(-3),
  });

  let full = "";
  let holding = "";
  let decided = false;
  let started = false;
  let streamError = false;
  let signal: string | null = null; // the [TAG] the model leads with, shown as a cue chip

  const { llm, model } = fastLLM();
  // Groq can drop a connection ("fetch failed") before a single token arrives. Retry once when
  // nothing has been shown yet — a transient network blip must not silently eat the suggestion.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      for await (const delta of llm.stream({
        system,
        messages: [{ role: "user", content: user }],
        model,
        temperature: 0.6,
        maxTokens: 300, // headroom so a short line (or the warm closing note) never truncates
      })) {
        if (session.gen !== myGen) {
          if (started) emit("coach.cancel", { callId: session.callId, id }); // don't leave a half card
          return; // a newer turn superseded this one
        }
        full += delta;

        if (!decided) {
          holding += delta;
          const trimmed = holding.trimStart();
          const probe = trimmed.toUpperCase().replace(/[^A-Z]/g, "");
          if (probe.length < 4 && "NONE".startsWith(probe)) continue; // still might be NONE
          if (trimmed.startsWith("[") && !trimmed.includes("]")) continue; // wait for the full [TAG]
          decided = true;
          if (probe.startsWith("NONE")) {
            if (mode === "opening") break; // opening always needs a line — fall back below
            return; // silence beats filler
          }
          // Peel off the leading [TAG] as the cue signal; stream only the spoken line.
          const m = trimmed.match(/^\[([A-Z_]+)\]\s*/);
          if (m) signal = m[1];
          const body = m ? trimmed.slice(m[0].length) : trimmed;
          started = true;
          emit("coach.start", { callId: session.callId, leadId: session.leadId, id, signal });
          if (body) emit("coach.token", { callId: session.callId, id, delta: body });
          holding = "";
        } else {
          emit("coach.token", { callId: session.callId, id, delta });
        }
      }
      streamError = false;
      break; // finished cleanly
    } catch (e: any) {
      if (session.gen !== myGen) {
        if (started) emit("coach.cancel", { callId: session.callId, id });
        return; // superseded while erroring — let the newer turn own the card
      }
      console.error(`[liveCoach] stream ${session.callId} failed (attempt ${attempt}):`, e?.message ?? e);
      if (started || attempt === 2) {
        streamError = true;
        break; // already showing tokens, or out of retries — fall through to the fallback
      }
      full = ""; // nothing shown yet: reset and try once more
      holding = "";
      decided = false;
      signal = null;
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  if (session.gen !== myGen) {
    if (started) emit("coach.cancel", { callId: session.callId, id });
    return;
  }

  // A stream that threw gives only a truncated half-line — never finalize that frozen fragment.
  // Replace it with a full universal line if one fits, otherwise drop the card cleanly.
  if (streamError) {
    if (mode !== "opening") {
      const hit = lastCustomer ? matchPlaybook(lastCustomer, UNIVERSAL_PLAYBOOK) : null;
      if (hit) {
        if (!started) emit("coach.start", { callId: session.callId, leadId: session.leadId, id });
        session.lastSuggestion = { source: "quick", text: hit.rebuttal };
        emit("coach.done", { callId: session.callId, id, text: hit.rebuttal }); // overwrites the partial
      } else if (started) {
        emit("coach.cancel", { callId: session.callId, id }); // nothing solid to show -> remove it
      }
      return;
    }
    full = ""; // opening must still land — fall through to the canned opening below
  }

  let text = clean(full.replace(/^\s*\[[A-Z_]+\]\s*/, "")); // drop the tag from the spoken line
  const isNone = text.toUpperCase().replace(/[^A-Z]/g, "") === "NONE" || !text;
  if (isNone) {
    if (mode !== "opening") {
      if (started) emit("coach.cancel", { callId: session.callId, id }); // nothing to say -> remove the card
      return;
    }
    text = session.direction === "outbound"
      ? `Hi ${session.customerName}, it's about your recent order — is now an okay moment?`
      : `Thanks for calling, ${session.customerName} — how can I help today?`;
  }

  if (!started) emit("coach.start", { callId: session.callId, leadId: session.leadId, id });
  session.lastSuggestion = { source: "ai", text };
  session.recentLines.push(text); // remembered so the next turns don't repeat this line
  if (session.recentLines.length > 6) session.recentLines.shift();
  console.log(`[coach] → [${signal ?? "-"}] ${text}`);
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
