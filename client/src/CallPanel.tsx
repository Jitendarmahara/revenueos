import { useEffect, useRef, useState } from "react";
import AircallWorkspace from "aircall-everywhere";
import { reviewLiveCall } from "./lib/api";

export default function CallPanel() {
  const phoneRef = useRef<AircallWorkspace | null>(null);
  const [ready, setReady] = useState(false);
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    const phone = new AircallWorkspace({
      domToLoadWorkspace: "#aircall-workspace",
      size: "big",
      debug: false,
      onLogin: () => {
        setReady(true);
        setStatus(null);
      },
      onLogout: () => setReady(false),
    });
    phone.on("outgoing_call", (c) => setStatus(`Dialing ${c?.to ?? ""}…`));
    phone.on("outgoing_answered", () => setStatus("Connected — call in progress"));
    phone.on("incoming_call", (c) => setStatus(`Incoming from ${c?.from ?? ""}`));
    phone.on("call_ended", (c) => {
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

  const dial = () => {
    const num = to.trim();
    const phone = phoneRef.current;
    if (!phone || !num) return;
    setStatus(null);
    phone.send("dial_number", { phone_number: num }, (ok, data) => {
      if (!ok) setStatus(`Couldn't dial: ${data?.message ?? "log into the phone below first"}`);
    });
  };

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
          onClick={dial}
          disabled={!to.trim()}
          className="shrink-0 rounded-lg bg-emerald-500 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-emerald-400 disabled:opacity-50"
        >
          Call
        </button>
      </div>
      {status && <div className="mb-2 text-xs text-neutral-400">{status}</div>}
      <div className="mb-3 flex items-center gap-2 text-xs text-neutral-500">
        <span className={`h-2 w-2 rounded-full ${ready ? "bg-emerald-400" : "bg-neutral-600"}`} />
        {ready ? "Aircall phone connected" : "Log into the Aircall phone below to place calls"}
      </div>
      <div id="aircall-workspace" className="overflow-hidden rounded-lg" style={{ width: 666, height: 376, maxWidth: "100%" }} />
    </div>
  );
}
