import { useEffect, useRef, useState } from "react";
import { API_BASE, getActiveLive } from "./lib/api";

type Item = { key: number; source: "quick" | "ai"; text: string; streaming: boolean; aiStarted: boolean; signal?: string | null };

// The cue type the model tagged the turn with — shown as a small chip so the closer gets
// instant orientation (what kind of moment this is) before reading the line.
const SIGNAL: Record<string, { label: string; cls: string }> = {
  PRICE: { label: "Price", cls: "bg-amber-500/15 text-amber-300" },
  TRUST: { label: "Trust", cls: "bg-amber-500/15 text-amber-300" },
  TIMING: { label: "Timing", cls: "bg-amber-500/15 text-amber-300" },
  NEED: { label: "Needs fit", cls: "bg-sky-500/15 text-sky-300" },
  COMPETITOR: { label: "Competitor", cls: "bg-amber-500/15 text-amber-300" },
  STALL: { label: "Stalling", cls: "bg-orange-500/15 text-orange-300" },
  BUYING: { label: "Buying signal", cls: "bg-emerald-500/15 text-emerald-300" },
  QUESTION: { label: "Question", cls: "bg-sky-500/15 text-sky-300" },
  OPENING: { label: "Opening", cls: "bg-neutral-500/20 text-neutral-300" },
  CLOSE: { label: "Close now", cls: "bg-emerald-500/15 text-emerald-300" },
};

const CAP = 4; // keep only the last few turns in view — not a wall of lines
const cap = (a: Item[]) => (a.length > CAP ? a.slice(a.length - CAP) : a);

// A side panel that opens when a call starts and streams coaching one turn at a time,
// newest at the bottom — a running feed, not a popup. Each customer turn is ONE card:
// the instant playbook line lands first, then the AI line upgrades that same card in
// place. Hidden whenever no call is on air (restored on refresh from /aircall/live).
export default function LiveCoach() {
  const [active, setActive] = useState(false);
  const [who, setWho] = useState("");
  const [detail, setDetail] = useState("");
  const [direction, setDirection] = useState<"inbound" | "outbound" | "">("");
  const [items, setItems] = useState<Item[]>([]);
  const [channelAt, setChannelAt] = useState<{ customer: number; closer: number }>({ customer: 0, closer: 0 });
  const [, setNowTick] = useState(0); // ticks so the live-audio dots dim on their own
  const keyRef = useRef(0);
  const activeCallRef = useRef<string | null>(null); // only react to the call that's actually on air
  const aiIdRef = useRef<string | null>(null);
  const aiCardRef = useRef<number | null>(null); // card the current AI stream writes into
  const lastTokenAtRef = useRef(0); // when the streaming card last advanced — watchdog uses this
  const pendingQuickRef = useRef<number | null>(null); // quick card awaiting a possible AI upgrade
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" });
  }, [items]);

  // While a call is live, tick so the audio dots fade out on their own when a side goes quiet.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNowTick((n) => n + 1), 700);
    return () => clearInterval(t);
  }, [active]);

  // Self-heal the panel shut: if the server no longer has a session for the call we're showing
  // (the call ended but coach.ended was lost in transit), close the panel instead of hanging.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => {
      const callId = activeCallRef.current;
      if (!callId) return;
      try {
        const r = await fetch(`${API_BASE}/aircall/coach/alive/${encodeURIComponent(callId)}`);
        if (!r.ok) return;
        const { alive } = await r.json();
        if (alive === false && activeCallRef.current === callId) {
          activeCallRef.current = null;
          aiIdRef.current = null;
          aiCardRef.current = null;
          pendingQuickRef.current = null;
          setItems([]);
          setChannelAt({ customer: 0, closer: 0 });
          setActive(false);
        }
      } catch {
        /* server unreachable — keep the panel; next tick retries */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [active]);

  // Watchdog: a card must NEVER hang on "typing…". If an AI card stops advancing (e.g. the SSE tail
  // was lost on a reconnect), pull the server's authoritative final line and finalize the card.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => {
      const k = aiCardRef.current;
      if (k == null || Date.now() - lastTokenAtRef.current < 3500) return; // still flowing (or nothing streaming)
      try {
        const live = await getActiveLive();
        const full = live?.suggestion?.text ?? "";
        const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
        aiCardRef.current = null; // resolve once, whichever branch
        setItems((p) =>
          p.map((it) => {
            if (it.key !== k || !it.streaming) return it;
            // Same line, just truncated (ignoring spacing/punctuation) -> complete it with the full
            // text. Otherwise just stop the spinner so it can never hang.
            return full && (it.text === "" || norm(full).startsWith(norm(it.text)))
              ? { ...it, source: "ai", text: full, streaming: false, aiStarted: true }
              : { ...it, streaming: false };
          })
        );
      } catch {
        /* server unreachable — leave it; next tick retries */
        aiCardRef.current = k;
      }
    }, 1200);
    return () => clearInterval(t);
  }, [active]);

  useEffect(() => {
    getActiveLive()
      .then((live) => {
        if (!live) return;
        activeCallRef.current = live.callId ?? null;
        setActive(true);
        setWho(live.customerName);
        setDetail(live.detail ?? "");
        setDirection(live.direction ?? "");
        if (live.suggestion) {
          keyRef.current += 1;
          setItems([{ key: keyRef.current, source: live.suggestion.source, text: live.suggestion.text, streaming: false, aiStarted: live.suggestion.source === "ai" }]);
        }
      })
      .catch(() => {});

    const es = new EventSource(`${API_BASE}/stream`);

    const reset = () => {
      setItems([]);
      setChannelAt({ customer: 0, closer: 0 });
      aiIdRef.current = null;
      aiCardRef.current = null;
      pendingQuickRef.current = null;
    };

    es.addEventListener("coach.active", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      activeCallRef.current = data.callId ?? null; // this call owns the panel now
      setActive(true);
      setWho(data.customerName);
      setDetail(data.detail ?? "");
      setDirection(data.direction ?? "");
      reset();
    });

    es.addEventListener("coach.ended", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (activeCallRef.current && data.callId && data.callId !== activeCallRef.current) return; // a stale call ended, not ours
      activeCallRef.current = null;
      setActive(false);
      reset();
    });

    // Every coaching event is scoped to the call on air — ignore a stale/overlapping call's events.
    const forActiveCall = (data: any) => !activeCallRef.current || data.callId === activeCallRef.current;

    // Live "which side are we hearing" cue, so a silent customer channel is obvious at a glance.
    es.addEventListener("coach.audio", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (!forActiveCall(data)) return;
      setChannelAt((p) => ({ ...p, [data.role]: Date.now() }));
    });

    // Instant tier: a new turn card with the pre-written line, ready for an AI upgrade.
    es.addEventListener("coach.nudge", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (!forActiveCall(data)) return;
      if (data.source !== "playbook") return;
      keyRef.current += 1;
      const k = keyRef.current;
      pendingQuickRef.current = k;
      setItems((p) => cap([...p, { key: k, source: "quick", text: data.text, streaming: false, aiStarted: false }]));
    });

    es.addEventListener("coach.start", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (!forActiveCall(data)) return;
      aiIdRef.current = data.id;
      let k: number;
      if (pendingQuickRef.current != null) {
        k = pendingQuickRef.current; // upgrade the quick card in place
        pendingQuickRef.current = null;
      } else {
        keyRef.current += 1;
        k = keyRef.current;
      }
      aiCardRef.current = k;
      lastTokenAtRef.current = Date.now();
      // Drop any card still streaming from a superseded turn (and the quick card we're upgrading),
      // then add this fresh card the tokens stream straight into.
      setItems((p) => cap([...p.filter((it) => !it.streaming && it.key !== k), { key: k, source: "ai", text: "", streaming: true, aiStarted: false, signal: data.signal ?? null }]));
    });

    es.addEventListener("coach.token", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (!forActiveCall(data) || data.id !== aiIdRef.current) return;
      const k = aiCardRef.current;
      if (k == null) return;
      lastTokenAtRef.current = Date.now();
      // Render each token the instant it arrives — never hold tokens back.
      setItems((p) =>
        p.map((it) =>
          it.key !== k
            ? it
            : it.aiStarted
              ? { ...it, text: it.text + data.delta }
              : { ...it, source: "ai", text: data.delta, streaming: true, aiStarted: true }
        )
      );
    });

    es.addEventListener("coach.done", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (!forActiveCall(data) || data.id !== aiIdRef.current) return;
      const k = aiCardRef.current;
      setItems((p) => {
        const next = p.map((it): Item =>
          it.key !== k ? it : data.text ? { ...it, source: "ai", text: data.text, streaming: false, aiStarted: true } : { ...it, streaming: false }
        );
        return next.filter((it) => !(it.key === k && !it.text)); // never leave an empty "…" card behind
      });
      aiCardRef.current = null;
    });

    // A turn was superseded or had nothing to say: drop its half-written card so it never sticks.
    es.addEventListener("coach.cancel", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (!forActiveCall(data) || data.id !== aiIdRef.current) return;
      const k = aiCardRef.current;
      setItems((p) => p.filter((it) => it.key !== k));
      aiCardRef.current = null;
      aiIdRef.current = null;
    });

    return () => es.close();
  }, []);

  if (!active) return null;

  const now = Date.now();
  const custLive = now - channelAt.customer < 2500; // customer (phone) audio heard recently
  const closerLive = now - channelAt.closer < 2500; // your mic heard recently

  return (
    <div className="fixed right-4 top-20 bottom-4 z-50 flex w-[340px] max-w-[90vw] flex-col rounded-2xl border border-indigo-500/40 bg-neutral-950/95 shadow-2xl shadow-indigo-900/30 backdrop-blur">
      <div className="border-b border-neutral-800 px-4 py-3">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-indigo-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-400" />
          Live coach
          {direction && (
            <span
              className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                direction === "inbound" ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"
              }`}
            >
              {direction === "inbound" ? "↙ Inbound" : "↗ Outbound"}
            </span>
          )}
          <span className="ml-auto flex items-center gap-2 font-normal normal-case">
            <span className="flex items-center gap-1" title="Customer (phone) audio — this is what triggers suggestions">
              <span className={`h-1.5 w-1.5 rounded-full ${custLive ? "bg-emerald-400" : "bg-neutral-700"}`} />
              <span className={custLive ? "text-emerald-300" : "text-neutral-600"}>Cust</span>
            </span>
            <span className="flex items-center gap-1" title="Your mic">
              <span className={`h-1.5 w-1.5 rounded-full ${closerLive ? "bg-indigo-400" : "bg-neutral-700"}`} />
              <span className={closerLive ? "text-indigo-300" : "text-neutral-600"}>You</span>
            </span>
          </span>
        </div>
        {who && <div className="mt-1.5 truncate text-sm font-semibold text-white">{who}</div>}
        {detail && <div className="truncate text-xs text-neutral-400">{detail}</div>}
      </div>

      <div ref={feedRef} className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {items.length === 0 && (
          <div className="px-1 py-2 text-sm text-neutral-600">
            {closerLive && !custLive
              ? "Hearing your mic, but not the customer yet — suggestions fire on the customer's side (the phone audio)."
              : "Listening… suggestions will appear here as you talk."}
          </div>
        )}
        {items.map((it, i) => {
          const latest = i === items.length - 1;
          const quick = it.source === "quick";
          return (
            <div
              key={it.key}
              className={`rounded-xl border px-3 py-2.5 transition ${
                latest
                  ? quick
                    ? "border-emerald-500/40 bg-emerald-500/[0.08]"
                    : "border-indigo-500/40 bg-indigo-500/[0.08]"
                  : "border-neutral-800 bg-neutral-900/40 opacity-70"
              }`}
            >
              <div className="mb-1 flex items-center gap-1.5">
                {it.signal && SIGNAL[it.signal] && (
                  <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${SIGNAL[it.signal].cls}`}>
                    {SIGNAL[it.signal].label}
                  </span>
                )}
                <span className={`text-[10px] font-semibold uppercase tracking-wide ${quick ? "text-emerald-400" : "text-indigo-300"}`}>
                  {quick ? "⚡ Quick" : "✦ AI"}
                </span>
                {it.streaming && <span className="text-[10px] text-neutral-500">typing…</span>}
              </div>
              <p className={`text-sm leading-snug ${latest ? "text-white" : "text-neutral-400"}`}>
                {it.text || <span className="text-neutral-600">…</span>}
                {it.streaming && <span className="ml-0.5 inline-block h-4 w-1 animate-pulse bg-indigo-400 align-middle" />}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
