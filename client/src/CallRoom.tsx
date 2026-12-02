import { useEffect, useRef, useState } from "react";
import {
  getPrep,
  createPaymentLink,
  markPaid,
  runQA,
  analyzeRecording,
  WS_BASE,
  type Lead,
  type PrepResult,
  type PaymentLink,
  type QAResult,
  type Utterance,
} from "./lib/api";
import { createRecognizer, type Recognizer } from "./lib/speech";

const money = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

type Line = { role: "customer" | "closer"; text: string };
type Instant = { trigger?: string; text: string };
type Refine = { text: string; streaming: boolean };

export default function CallRoom({
  lead,
  sandbox,
  onBack,
}: {
  lead: Lead;
  sandbox?: boolean;
  onBack: () => void;
}) {
  const [data, setData] = useState<PrepResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // live-call state
  const [calling, setCalling] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [instant, setInstant] = useState<Instant | null>(null);
  const [refine, setRefine] = useState<Refine | null>(null);
  // The copilot deliberately has nothing to add (call wrapping up / customer satisfied).
  const [quiet, setQuiet] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [draft, setDraft] = useState("");
  // Who the mic + text box are attributed to (one mic can't separate voices).
  const [speaker, setSpeaker] = useState<"customer" | "closer">("customer");
  // Who placed the call — changes how the copilot frames its suggestions.
  const [direction, setDirection] = useState<"outbound" | "inbound">("outbound");

  // close + QA state
  const [payLink, setPayLink] = useState<PaymentLink | null>(null);
  const [payLoading, setPayLoading] = useState(false);
  const [paid, setPaid] = useState<number | null>(null);
  const [qa, setQa] = useState<QAResult | null>(null);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaErr, setQaErr] = useState<string | null>(null);

  // recording -> transcription -> QA (Aircall post-call path)
  const [analyzing, setAnalyzing] = useState(false);
  const [recTranscript, setRecTranscript] = useState<Utterance[] | null>(null);
  const [recEngine, setRecEngine] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const recRef = useRef<Recognizer | null>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const qaStartedRef = useRef(false);
  const speakerRef = useRef<"customer" | "closer">("customer"); // read inside mic callback

  function pickSpeaker(role: "customer" | "closer") {
    setSpeaker(role);
    speakerRef.current = role;
  }

  useEffect(() => {
    let alive = true;
    setData(null);
    setErr(null);
    getPrep(lead.id)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setErr(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [lead.id]);

  useEffect(() => {
    feedRef.current?.scrollTo(0, feedRef.current.scrollHeight);
  }, [lines, interim]);

  // cleanup on unmount (hard close, no QA)
  useEffect(
    () => () => {
      recRef.current?.stop();
      try {
        wsRef.current?.close();
      } catch {
        /* already closed */
      }
    },
    []
  );

  async function doQA() {
    if (qaStartedRef.current) return;
    qaStartedRef.current = true;
    setQaLoading(true);
    setQaErr(null);
    try {
      setQa(await runQA(lead.id));
    } catch (e: any) {
      setQaErr(String(e?.message ?? e));
    } finally {
      setQaLoading(false);
    }
  }

  async function doAnalyzeRecording() {
    setAnalyzing(true);
    setQaErr(null);
    setQa(null);
    setRecTranscript(null);
    qaStartedRef.current = true; // the recording is the call; don't double-run QA
    try {
      const r = await analyzeRecording(lead.id);
      setRecEngine(r.engine);
      setRecTranscript(r.transcription.utterances);
      setQa(r.qa);
    } catch (e: any) {
      setQaErr(String(e?.message ?? e));
    } finally {
      setAnalyzing(false);
    }
  }

  async function sendPaymentLink() {
    setPayLoading(true);
    try {
      setPayLink(await createPaymentLink(lead.id));
    } catch (e: any) {
      setQaErr(String(e?.message ?? e));
    } finally {
      setPayLoading(false);
    }
  }

  async function confirmPaid() {
    try {
      const r = await markPaid(lead.id);
      setPaid(r.revenue);
    } catch (e: any) {
      setQaErr(String(e?.message ?? e));
    }
  }

  function startCall() {
    const ws = new WebSocket(`${WS_BASE}/ws/call?leadId=${lead.id}&direction=${direction}`);
    wsRef.current = ws;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "nudge") setInstant({ trigger: m.trigger, text: m.text });
      else if (m.type === "nudge_start") {
        setQuiet(false);
        setInstant(null);
        setRefine({ text: "", streaming: true });
      }
      else if (m.type === "nudge_delta")
        setRefine((r) => ({ text: (r?.text ?? "") + m.text, streaming: true }));
      else if (m.type === "nudge_done")
        setRefine({ text: m.text, streaming: false });
      else if (m.type === "nudge_none") {
        setInstant(null);
        setRefine(null);
        setQuiet(true);
      }
      else if (m.type === "ended") {
        try {
          wsRef.current?.close();
        } catch {
          /* closed */
        }
        wsRef.current = null;
        doQA();
      }
    };
    setCalling(true);
    setLines([]);
    setInstant(null);
    setRefine(null);
    setQuiet(false);
    // reset close/QA state for a fresh call
    setPayLink(null);
    setPaid(null);
    setQa(null);
    setQaErr(null);
    qaStartedRef.current = false;
    // Whoever placed the call speaks first.
    pickSpeaker(direction === "outbound" ? "closer" : "customer");

    const rec = createRecognizer((text, isFinal) => {
      if (isFinal) {
        setInterim("");
        if (text.trim()) sendLine(speakerRef.current, text.trim());
      } else {
        setInterim(text);
      }
    });
    recRef.current = rec;
    if (rec.supported) {
      rec.start();
      setMicOn(true);
    }
  }

  function sendLine(role: "customer" | "closer", text: string) {
    // Keep the current suggestion on screen until the next one starts streaming
    // (the server's nudge_start clears it), so it never flashes empty mid-call.
    setLines((l) => [...l, { role, text }]);
    wsRef.current?.send(JSON.stringify({ type: "transcript", role, text, final: true }));
  }

  function endCall() {
    recRef.current?.stop();
    recRef.current = null;
    setMicOn(false);
    setCalling(false);
    setInterim("");
    try {
      // Ask the server to persist the transcript, then it replies "ended".
      wsRef.current?.send(JSON.stringify({ type: "end" }));
    } catch {
      /* closed */
    }
    // Fallback QA if the server's "ended" ack never arrives.
    setTimeout(doQA, 2500);
  }

  return (
    <div className="min-h-screen px-5 py-8 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <button onClick={onBack} className="mb-5 text-sm text-neutral-400 transition hover:text-white">
          ← Back to queue
        </button>

        {/* Customer header */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold">{lead.customer.name}</h2>
              <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/30">
                {lead.type.replace("_", " ")}
              </span>
            </div>
            <div className="mt-1 text-sm text-neutral-400">
              {lead.customer.phone} · {lead.customer.email}
            </div>
            <div className="mt-1 text-sm text-neutral-500">
              {money(lead.order.total)} · {lead.order.status.replace("_", " ")} ·{" "}
              {lead.order.items?.map((i) => `${i.qty}× ${i.title}`).join(", ")}
            </div>
          </div>
          {!calling ? (
            <div className="flex items-center gap-2.5">
              <div className="flex flex-col items-start gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Call direction</span>
                <div className="flex rounded-lg border border-neutral-700 bg-neutral-800 p-0.5 text-xs font-medium">
                  <button
                    onClick={() => setDirection("outbound")}
                    className={`rounded-md px-2.5 py-1 transition ${direction === "outbound" ? "bg-neutral-700 text-white" : "text-neutral-400 hover:text-neutral-200"}`}
                  >
                    I'm calling them
                  </button>
                  <button
                    onClick={() => setDirection("inbound")}
                    className={`rounded-md px-2.5 py-1 transition ${direction === "inbound" ? "bg-neutral-700 text-white" : "text-neutral-400 hover:text-neutral-200"}`}
                  >
                    They called me
                  </button>
                </div>
              </div>
              {!sandbox && (
                <button
                  onClick={doAnalyzeRecording}
                  disabled={analyzing}
                  title="Transcribe a call recording and run post-call AI QA (the Aircall path)"
                  className="rounded-lg border border-neutral-700 bg-neutral-800 px-4 py-2.5 text-sm font-semibold text-neutral-200 transition hover:bg-neutral-700 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {analyzing ? "Analyzing…" : "▶ Analyze recording"}
                </button>
              )}
              <button
                onClick={startCall}
                disabled={!data}
                title={data ? "" : "Preparing call brief…"}
                className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {data ? "● Start call" : "Preparing…"}
              </button>
            </div>
          ) : (
            <button
              onClick={endCall}
              className="rounded-lg bg-red-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-red-400 active:scale-95"
            >
              ■ End call
            </button>
          )}
        </div>

        {/* LIVE COPILOT */}
        {calling && (
          <div className="mb-6 grid gap-5 lg:grid-cols-5">
            {/* Suggestions */}
            <div className="space-y-3 lg:col-span-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                Copilot — say this
              </div>

              {!instant && !refine && quiet && (
                <div className="rounded-xl border border-dashed border-emerald-700/40 bg-emerald-500/[0.04] p-6 text-center text-sm text-emerald-300/80">
                  ✓ You're on track — nothing to prompt right now. The copilot stays quiet until it has something worth saying.
                </div>
              )}

              {!instant && !refine && !quiet && (
                <div className="rounded-xl border border-dashed border-neutral-800 p-6 text-center text-sm text-neutral-500">
                  {direction === "outbound" ? (
                    <>Preparing your opening line — you called <span className="text-neutral-300">{lead.customer.name}</span> about their order. As the customer replies, the copilot adapts each suggestion.</>
                  ) : (
                    <><span className="text-neutral-300">{lead.customer.name}</span> called in — preparing your greeting. The copilot reacts to each customer line as it comes.</>
                  )}{" "}
                  Flip the <span className="text-neutral-300">Speaking</span> toggle to log each side.
                </div>
              )}

              {instant && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-amber-400">⚡ Instant</span>
                    {instant.trigger && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium uppercase text-amber-300">
                        {instant.trigger}
                      </span>
                    )}
                  </div>
                  <p className="text-sm leading-relaxed text-amber-100">{instant.text}</p>
                </div>
              )}

              {refine && (
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4">
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-indigo-300">
                    ✦ AI refined {refine.streaming && <span className="animate-pulse">·</span>}
                  </div>
                  <p className="text-sm leading-relaxed text-indigo-100">
                    {refine.text}
                    {refine.streaming && <span className="ml-0.5 inline-block animate-pulse">▋</span>}
                  </p>
                </div>
              )}
            </div>

            {/* Transcript */}
            <div className="lg:col-span-2">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-neutral-400">
                <span>Transcript</span>
                <span className={micOn ? "text-emerald-400" : "text-neutral-600"}>
                  {micOn ? `🎙 mic → ${speaker}` : "mic off"}
                </span>
              </div>
              <div
                ref={feedRef}
                className="h-40 space-y-2 overflow-y-auto rounded-xl border border-neutral-800 bg-neutral-950/50 p-3 text-sm"
              >
                {lines.map((l, i) => (
                  <div key={i} className={l.role === "customer" ? "text-neutral-100" : "text-sky-300/80"}>
                    <span
                      className={`text-[10px] font-semibold uppercase ${
                        l.role === "customer" ? "text-amber-400/80" : "text-sky-400/70"
                      }`}
                    >
                      {l.role}:{" "}
                    </span>
                    {l.text}
                  </div>
                ))}
                {interim && (
                  <div className="italic text-neutral-500">
                    <span className="text-[10px] uppercase text-neutral-600">{speaker}… </span>
                    {interim}
                  </div>
                )}
                {lines.length === 0 && !interim && (
                  <div className="text-neutral-600">No speech yet…</div>
                )}
              </div>

              {/* Who's speaking */}
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[10px] uppercase tracking-wide text-neutral-600">Speaking</span>
                <div className="flex overflow-hidden rounded-lg border border-neutral-700 text-xs font-medium">
                  {(["customer", "closer"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => pickSpeaker(r)}
                      className={`px-3 py-1.5 capitalize transition ${
                        speaker === r
                          ? r === "customer"
                            ? "bg-amber-500/20 text-amber-200"
                            : "bg-sky-500/20 text-sky-200"
                          : "text-neutral-400 hover:text-neutral-200"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draft.trim()) {
                    sendLine(speaker, draft.trim());
                    setDraft("");
                  }
                }}
              >
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Type the ${speaker}’s line…`}
                  className="flex-1 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm outline-none focus:border-neutral-500"
                />
                <button className="rounded-lg bg-neutral-700 px-3 py-2 text-sm font-medium transition hover:bg-neutral-600">
                  Send
                </button>
              </form>
            </div>

            {/* Close the deal */}
            <div className="lg:col-span-5">
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-4">
                <span className="text-xs font-semibold uppercase tracking-wide text-emerald-300">
                  Close
                </span>
                {!payLink ? (
                  <button
                    onClick={sendPaymentLink}
                    disabled={payLoading}
                    className="rounded-lg bg-emerald-500/90 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {payLoading ? "Creating…" : `💳 Send payment link · ${money(lead.order.total)}`}
                  </button>
                ) : (
                  <>
                    <a
                      href={payLink.url}
                      target="_blank"
                      rel="noreferrer"
                      className="max-w-[260px] truncate rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 font-mono text-xs text-emerald-300 hover:border-emerald-500/40"
                      title={payLink.url}
                    >
                      {payLink.url}
                    </a>
                    {payLink.mock && (
                      <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] uppercase text-neutral-400">
                        test
                      </span>
                    )}
                    {paid == null ? (
                      <button
                        onClick={confirmPaid}
                        className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-400"
                      >
                        Mark paid (test)
                      </button>
                    ) : (
                      <span className="text-sm font-semibold text-emerald-300">
                        ✓ Paid · {money(paid)} recovered
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Recording transcript (Aircall post-call path) */}
        {!calling && recTranscript && (
          <div className="mb-6 rounded-xl border border-neutral-800 bg-neutral-900/50 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                Call recording · transcript
              </h3>
              <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] uppercase text-neutral-400">
                {recEngine === "deepgram" ? "deepgram" : "whisper · local"}
              </span>
            </div>
            <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-neutral-800 bg-neutral-950/50 p-3 text-sm">
              {recTranscript.map((u, i) => (
                <div key={i} className={u.speaker === "customer" ? "text-neutral-100" : "text-sky-300/80"}>
                  <span
                    className={`text-[10px] font-semibold uppercase ${
                      u.speaker === "customer" ? "text-amber-400/80" : "text-sky-400/70"
                    }`}
                  >
                    {u.speaker}:{" "}
                  </span>
                  {u.text}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Post-call QA */}
        {!calling && (qaLoading || analyzing || qa || paid != null) && (
          <div className="mb-6 rounded-xl border border-neutral-800 bg-neutral-900/50 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                Post-call QA
              </h3>
              <span className="text-[10px] text-neutral-600">deepseek-reasoner</span>
            </div>

            {analyzing && (
              <p className="text-sm text-neutral-500">
                Transcribing the recording and scoring the call…
              </p>
            )}

            {paid != null && (
              <div className="mb-4 inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-sm font-semibold text-emerald-300">
                💰 {money(paid)} revenue recovered — attributed to this call
              </div>
            )}

            {qaLoading && (
              <p className="text-sm text-neutral-500">Scoring the call with the reasoning model…</p>
            )}

            {qa && (
              <div className="grid gap-5 sm:grid-cols-3">
                <div className="sm:col-span-2 space-y-4">
                  <div className="flex items-center gap-3">
                    <OutcomeBadge outcome={qa.outcome} />
                    <span className="text-sm text-neutral-400">
                      QA score{" "}
                      <span className="font-semibold text-neutral-100">{qa.qaScore}</span>
                      <span className="text-neutral-600">/100</span>
                    </span>
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                      Summary
                    </div>
                    <p className="text-sm leading-relaxed text-neutral-300">{qa.summary}</p>
                  </div>
                </div>
                <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-4">
                  <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                    Coaching note
                  </div>
                  <p className="text-sm leading-relaxed text-amber-100/90">{qa.coachingNote}</p>
                </div>
              </div>
            )}

            {qaErr && <p className="text-sm text-red-400">QA error: {qaErr}</p>}
          </div>
        )}

        {err && (
          <div className="rounded-xl border border-red-900 bg-red-950/40 p-4 text-sm text-red-300">
            Prep failed: {err}
          </div>
        )}
        {!data && !err && <PrepSkeleton />}

        {data && (
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-5">
              <Card title="Situation" badge={data.cached ? "cached" : `${data.ms}ms`}>
                <p className="text-sm leading-relaxed text-neutral-300">{data.prep.summary}</p>
              </Card>
              <Card title="Talking track">
                <ol className="space-y-2">
                  {data.prep.talkingTrack.map((t, i) => (
                    <li key={i} className="flex gap-3 text-sm text-neutral-300">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-[11px] font-semibold text-neutral-400">
                        {i + 1}
                      </span>
                      {t}
                    </li>
                  ))}
                </ol>
              </Card>
              <Card title="Suggested upsell" accent>
                <p className="text-sm leading-relaxed text-indigo-200">{data.prep.upsell}</p>
              </Card>
            </div>

            <Card title={`Objection playbook · ${data.playbook.length}`}>
              <p className="mb-3 text-xs text-neutral-500">
                Pre-computed so the live copilot can surface these instantly mid-call.
              </p>
              <div className="space-y-2.5">
                {data.playbook.map((o, i) => (
                  <div key={i} className="rounded-lg border border-neutral-800 bg-neutral-950/50 p-3">
                    <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                      {o.trigger}
                    </div>
                    <div className="text-sm text-neutral-300">{o.rebuttal}</div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

function OutcomeBadge({ outcome }: { outcome: "won" | "lost" | "callback" }) {
  const styles = {
    won: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    lost: "border-red-500/40 bg-red-500/15 text-red-300",
    callback: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  }[outcome];
  const label = { won: "✓ Won", lost: "✕ Lost", callback: "↻ Callback" }[outcome];
  return (
    <span className={`rounded-md border px-2.5 py-1 text-xs font-semibold uppercase ${styles}`}>
      {label}
    </span>
  );
}

function Card({
  title,
  children,
  badge,
  accent,
}: {
  title: string;
  children: React.ReactNode;
  badge?: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`rounded-xl border p-5 ${
        accent ? "border-indigo-500/30 bg-indigo-500/5" : "border-neutral-800 bg-neutral-900/50"
      }`}
    >
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">{title}</h3>
        {badge && <span className="text-[10px] text-neutral-600">{badge}</span>}
      </div>
      {children}
    </div>
  );
}

function PrepSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {[0, 1].map((c) => (
        <div key={c} className="space-y-5">
          {[0, 1].map((r) => (
            <div key={r} className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-5">
              <div className="mb-3 h-3 w-24 animate-pulse rounded bg-neutral-800" />
              <div className="space-y-2">
                <div className="h-3 w-full animate-pulse rounded bg-neutral-800" />
                <div className="h-3 w-5/6 animate-pulse rounded bg-neutral-800" />
                <div className="h-3 w-4/6 animate-pulse rounded bg-neutral-800" />
              </div>
            </div>
          ))}
        </div>
      ))}
      <p className="col-span-full text-center text-sm text-neutral-500">Generating AI call brief…</p>
    </div>
  );
}
