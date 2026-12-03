import { useEffect, useRef, useState } from "react";
import AircallWorkspace from "aircall-everywhere";
import { reviewLiveCall, dialNumber } from "./lib/api";

export default function CallPanel({ dialTo, onDialed }: { dialTo?: string | null; onDialed?: () => void }) {
  const phoneRef = useRef<AircallWorkspace | null>(null);
  const [ready, setReady] = useState(false);
  const [onCall, setOnCall] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const phone = new AircallWorkspace({
      domToLoadWorkspace: "#aircall-workspace",
      size: "auto",
      debug: false,
      onLogin: () => {
        setReady(true);
        setStatus(null);
      },
      onLogout: () => setReady(false),
    });
    phone.on("outgoing_call", (c) => {
      setOnCall(true);
      setStatus(`Dialing ${c?.to ?? ""}…`);
    });
    phone.on("outgoing_answered", () => setStatus("Connected — call in progress"));
    phone.on("incoming_call", (c) => {
      setOnCall(true);
      setStatus(`Incoming from ${c?.from ?? ""}`);
    });
    phone.on("call_ended", (c) => {
      setOnCall(false);
      setShowPhone(false);
      setStatus(`Call ended (${c?.duration ?? 0}s) — fetching transcript & scoring…`);
      if (c?.call_id) reviewLiveCall(c.call_id).catch(() => {});
    });
    phoneRef.current = phone;
    return () => {
      ["outgoing_call", "outgoing_answered", "incoming_call", "call_ended"].forEach((e) => {
        try {
          phone.removeListener(e);
        } catch {
          /* noop */
        }
      });
    };
  }, []);

  const dial = async (num?: string) => {
    const n = (num ?? to).trim();
    if (!n) return;
    if (num) setTo(num);
    setStatus("Dialing…");
    setShowPhone(true); // show the phone so call controls (mute/hangup) are available
    try {
      await dialNumber(n); // backend starts the call directly on this agent's connected phone
    } catch (e: any) {
      setStatus(`Couldn't dial: ${e?.message ?? e}`);
    }
  };

  // A lead row can request a call; dial it and show the phone.
  useEffect(() => {
    if (dialTo) {
      dial(dialTo);
      onDialed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialTo]);

  // The phone must stay mounted to carry audio; we hide it off-screen when idle.
  const visible = !ready || onCall || showPhone;

  return (
    <div className="mb-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <input
          value={to}
          onChange={(e) => setTo(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && dial()}
          placeholder="Call a number via Aircall — +15551234567"
          className="flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm text-neutral-200 outline-none focus:border-neutral-500"
        />
        <button
          onClick={() => dial()}
          disabled={!to.trim()}
          className="shrink-0 rounded-lg bg-emerald-500 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-emerald-400 disabled:opacity-50"
        >
          Call
        </button>
      </div>
      {status && <div className="mb-2 text-xs text-neutral-400">{status}</div>}
      <div className="flex items-center justify-between text-xs text-neutral-500">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${ready ? "bg-emerald-400" : "bg-neutral-600"}`} />
          {ready ? "Aircall phone connected" : "Log into the Aircall phone below to place calls"}
        </div>
        {ready && !onCall && (
          <button onClick={() => setShowPhone((v) => !v)} className="text-neutral-400 underline-offset-2 hover:text-neutral-200 hover:underline">
            {showPhone ? "Hide phone" : "Show phone"}
          </button>
        )}
      </div>
      <div
        id="aircall-workspace"
        className="overflow-hidden rounded-lg"
        style={
          visible
            ? { width: 700, height: 700, maxWidth: "100%", marginTop: 12 }
            : { width: 700, height: 700, position: "fixed", left: -99999, top: 0 }
        }
      />
    </div>
  );
}
