import { useEffect, useRef, useState } from "react";
import AircallWorkspace from "aircall-everywhere";
import { reviewLiveCall, dialNumber, bindCoach, endCoach, inboundCoach } from "./lib/api";

export default function CallPanel({
  active = true,
  dialTo,
  onDialed,
  armedLeadId,
}: {
  active?: boolean;
  dialTo?: string | null;
  onDialed?: () => void;
  armedLeadId?: string | null;
}) {
  const phoneRef = useRef<AircallWorkspace | null>(null);
  // Tracks the lead the closer just clicked Call on, read by the once-mounted widget listeners.
  const armedLeadRef = useRef<string | null>(null);
  armedLeadRef.current = armedLeadId ?? null;
  const readyRef = useRef(false);
  const [ready, setReady] = useState(false); // logged in
  const [needsLogin, setNeedsLogin] = useState(false); // confirmed signed out
  const [onCall, setOnCall] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [to, setTo] = useState("");
  const [status, setStatus] = useState<string | null>(null);

  const markReady = () => {
    readyRef.current = true;
    setReady(true);
    setNeedsLogin(false);
    setStatus(null);
  };

  useEffect(() => {
    const phone = new AircallWorkspace({
      domToLoadWorkspace: "#aircall-workspace",
      size: "auto",
      debug: false,
      onLogin: () => markReady(),
      onLogout: () => {
        readyRef.current = false;
        setReady(false);
        setNeedsLogin(true);
      },
    });
    // Bind this exact call to the armed lead so the coach activates for it (and only it).
    // Fire on whichever widget event first carries the call id.
    const bindIfArmed = (c: any) => {
      if (c?.call_id && armedLeadRef.current) {
        bindCoach(String(c.call_id), armedLeadRef.current);
        armedLeadRef.current = null;
      }
    };
    phone.on("outgoing_call", (c) => {
      setOnCall(true);
      setStatus(`Dialing ${c?.to ?? ""}…`);
      bindIfArmed(c);
    });
    phone.on("outgoing_answered", (c) => {
      setStatus("Connected — call in progress");
      bindIfArmed(c);
    });
    phone.on("incoming_call", (c) => {
      setOnCall(true);
      setStatus(`Incoming from ${c?.from ?? ""}`);
      // Open the coach for the caller the moment it rings, so the suggestion is up on pickup.
      if (c?.call_id) inboundCoach(String(c.call_id), String(c?.from ?? ""));
    });
    phone.on("call_ended", (c) => {
      setOnCall(false);
      setShowPhone(false);
      setStatus(`Call ended (${c?.duration ?? 0}s) — fetching transcript & scoring…`);
      armedLeadRef.current = null;
      if (c?.call_id) {
        endCoach(String(c.call_id)); // close the live panel for this exact call
        reviewLiveCall(c.call_id).catch(() => {});
      }
    });
    phoneRef.current = phone;

    // On load (including a refresh), connect quietly: onLogin fires on its own when the session is
    // valid, so the panel never has to appear. The early probe only CONFIRMS a live session (acting
    // on a premature "not logged in" is what flashed the board); the board is revealed only once,
    // from a settled signed-out state after onLogin has had a fair chance to fire.
    const probe = setTimeout(() => {
      try {
        phone.isLoggedIn((yes) => yes && markReady());
      } catch {
        /* decided by the settle check below */
      }
    }, 2000);
    const settle = setTimeout(() => {
      if (readyRef.current) return;
      try {
        phone.isLoggedIn((yes) => (yes ? markReady() : setNeedsLogin(true)));
      } catch {
        setNeedsLogin(true);
      }
    }, 6000);

    return () => {
      clearTimeout(probe);
      clearTimeout(settle);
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

  // The iframe stays mounted at all times so switching tabs never reloads it (and a live call
  // keeps its audio). Bring it on-screen only when actually needed, and only on the queue tab.
  const showInFlow = active && (needsLogin || onCall || showPhone);

  return (
    <>
      {active && (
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
              <span
                className={`h-2 w-2 rounded-full ${
                  ready ? "bg-emerald-400" : needsLogin ? "bg-neutral-600" : "animate-pulse bg-amber-400"
                }`}
              />
              {ready
                ? "Aircall phone connected"
                : needsLogin
                  ? "Log into the Aircall phone below to place calls"
                  : "Connecting to Aircall…"}
            </div>
            {ready && !onCall && (
              <button
                onClick={() => setShowPhone((v) => !v)}
                className="text-neutral-400 underline-offset-2 hover:text-neutral-200 hover:underline"
              >
                {showPhone ? "Hide phone" : "Show phone"}
              </button>
            )}
          </div>
        </div>
      )}
      <div
        id="aircall-workspace"
        className="overflow-hidden rounded-lg"
        style={
          showInFlow
            ? { width: 700, height: 700, maxWidth: "100%", marginTop: 4, marginBottom: 16 }
            : { width: 700, height: 700, position: "fixed", left: -99999, top: 0 }
        }
      />
    </>
  );
}
