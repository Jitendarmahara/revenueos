import { useEffect, useRef, useState } from "react";
import { API_BASE, getActiveLive } from "./lib/api";

type Item = { key: number; source: "quick" | "ai"; text: string; streaming: boolean; aiStarted: boolean };

const CAP = 8; // keep the last few turns in view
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
  const keyRef = useRef(0);
  const aiIdRef = useRef<string | null>(null);
  const aiCardRef = useRef<number | null>(null); // card the current AI stream writes into
  const pendingQuickRef = useRef<number | null>(null); // quick card awaiting a possible AI upgrade
  const feedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" });
  }, [items]);

  useEffect(() => {
    getActiveLive()
      .then((live) => {
        if (!live) return;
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
      aiIdRef.current = null;
      aiCardRef.current = null;
      pendingQuickRef.current = null;
    };

    es.addEventListener("coach.active", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      setActive(true);
      setWho(data.customerName);
      setDetail(data.detail ?? "");
      setDirection(data.direction ?? "");
      reset();
    });

    es.addEventListener("coach.ended", () => {
      setActive(false);
      reset();
    });

    // Instant tier: a new turn card with the pre-written line, ready for an AI upgrade.
    es.addEventListener("coach.nudge", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (data.source !== "playbook") return;
      keyRef.current += 1;
      const k = keyRef.current;
      pendingQuickRef.current = k;
      setItems((p) => cap([...p, { key: k, source: "quick", text: data.text, streaming: false, aiStarted: false }]));
    });

    es.addEventListener("coach.start", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      aiIdRef.current = data.id;
      if (pendingQuickRef.current != null) {
        aiCardRef.current = pendingQuickRef.current; // upgrade the quick card in place
        pendingQuickRef.current = null;
      } else {
        keyRef.current += 1;
        const k = keyRef.current;
        aiCardRef.current = k;
        setItems((p) => cap([...p, { key: k, source: "ai", text: "", streaming: true, aiStarted: false }]));
      }
    });

    es.addEventListener("coach.token", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      if (data.id !== aiIdRef.current) return;
      const k = aiCardRef.current;
      if (k == null) return;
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
      if (data.id !== aiIdRef.current) return;
      const k = aiCardRef.current;
      setItems((p) =>
        p.map((it) =>
          it.key !== k ? it : data.text ? { ...it, source: "ai", text: data.text, streaming: false, aiStarted: true } : { ...it, streaming: false }
        )
      );
      aiCardRef.current = null;
    });

    return () => es.close();
  }, []);

  if (!active) return null;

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
          <span className="ml-auto font-normal normal-case text-neutral-600">on call</span>
        </div>
        {who && <div className="mt-1.5 truncate text-sm font-semibold text-white">{who}</div>}
        {detail && <div className="truncate text-xs text-neutral-400">{detail}</div>}
      </div>

      <div ref={feedRef} className="flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {items.length === 0 && (
          <div className="px-1 py-2 text-sm text-neutral-600">Listening… suggestions will appear here as you talk.</div>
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
              <div className={`mb-1 text-[10px] font-semibold uppercase tracking-wide ${quick ? "text-emerald-400" : "text-indigo-300"}`}>
                {quick ? "⚡ Quick" : "✦ AI"}
                {it.streaming && <span className="text-neutral-500"> · typing…</span>}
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
