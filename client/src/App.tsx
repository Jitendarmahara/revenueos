import { useEffect, useState, useCallback } from "react";
import CallPanel from "./CallPanel";
import LiveCoach from "./LiveCoach";
import {
  getLeads,
  getMetrics,
  getCallHistory,
  getAircallCalls,
  getTeam,
  importAircall,
  markPaid,
  armCoach,
  getConfig,
  fireEvent,
  API_BASE,
  type Lead,
  type Metrics,
  type CallHistoryRow,
  type AircallCallRow,
  type TeamRow,
} from "./lib/api";
import { AircallCalls, TeamTable } from "./AircallReview";
import { ensureLiveAudio } from "./lib/liveAudio";
import CallReviewDetail from "./CallReviewDetail";

const TYPE_STYLE: Record<Lead["type"], { label: string; cls: string }> = {
  high_ticket: { label: "High Ticket", cls: "bg-fuchsia-500/15 text-fuchsia-300 ring-fuchsia-500/30" },
  recovery: { label: "Recovery", cls: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30" },
  upsell: { label: "Upsell", cls: "bg-sky-500/15 text-sky-300 ring-sky-500/30" },
  reorder: { label: "Reorder", cls: "bg-amber-500/15 text-amber-300 ring-amber-500/30" },
};

const money = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

function ago(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  return `${Math.round(m / 60)}h ago`;
}

export default function App() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [history, setHistory] = useState<CallHistoryRow[]>([]);
  const [aircall, setAircall] = useState<AircallCallRow[]>([]);
  const [team, setTeam] = useState<TeamRow[]>([]);
  const [tab, setTab] = useState<"queue" | "completed" | "aircall" | "team">("queue");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [reviewDetail, setReviewDetail] = useState<AircallCallRow | null>(null);
  const [importing, setImporting] = useState(false);
  const [sandbox, setSandbox] = useState(false);
  const [pendingDial, setPendingDial] = useState<string | null>(null);
  const [armedLeadId, setArmedLeadId] = useState<string | null>(null);

  useEffect(() => {
    getConfig().then((c) => setSandbox(c.sandbox)).catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    const [l, m, h, a, t] = await Promise.all([
      getLeads(),
      getMetrics(),
      getCallHistory(),
      getAircallCalls(),
      getTeam(),
    ]);
    setLeads(l);
    setMetrics(m);
    setHistory(h);
    setAircall(a);
    setTeam(t);
  }, []);

  const runImport = useCallback(async () => {
    setImporting(true);
    setTab("aircall");
    try {
      await importAircall();
      // Results stream in via SSE (call.update). Stop the spinner once calls land.
      setTimeout(() => setImporting(false), 2500);
    } catch {
      setImporting(false);
    }
  }, []);

  // Confirm payment on a committed call — the only thing that books revenue.
  const markLeadPaid = useCallback(
    async (leadId: string) => {
      try {
        await markPaid(leadId);
      } finally {
        refresh();
      }
    },
    [refresh]
  );

  useEffect(() => {
    refresh();
    const es = new EventSource(`${API_BASE}/stream`);
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("lead.new", (e) => {
      const { data } = JSON.parse((e as MessageEvent).data);
      setFlash(data.leadId);
      refresh();
      setTimeout(() => setFlash(null), 1500);
    });
    // Any call state change (in_call / won / revenue) refreshes the board.
    es.addEventListener("call.update", () => refresh());
    return () => es.close();
  }, [refresh]);

  const maxScore = Math.max(1, ...leads.map((l) => l.score));

  if (reviewDetail) {
    // Keep the open page in sync with the latest import (same call id).
    const fresh = aircall.find((c) => c.aircallCallId === reviewDetail.aircallCallId) ?? reviewDetail;
    return <CallReviewDetail call={fresh} onBack={() => setReviewDetail(null)} />;
  }

  return (
    <div className="min-h-screen px-5 py-8 sm:px-8">
      <LiveCoach />
      <div className="mx-auto max-w-6xl">
        <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              Revenue<span className="text-indigo-400">OS</span>
            </h1>
            <p className="mt-1 text-sm text-neutral-400">
              Live revenue floor — the queue, calls in progress, and revenue recovered today.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-2 text-xs text-neutral-400">
              <span className={`h-2 w-2 rounded-full ${live ? "bg-emerald-400" : "bg-neutral-600"}`} />
              {live ? "Live" : "Offline"}
            </span>
            <button
              onClick={runImport}
              disabled={importing}
              className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-sm font-medium text-sky-200 transition hover:bg-sky-500/20 active:scale-95 disabled:opacity-60"
            >
              {importing ? "Importing…" : "⇊ Import from Aircall"}
            </button>
            {!sandbox && (
              <button
                onClick={() => fireEvent()}
                className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-400 active:scale-95"
              >
                + Fire store event
              </button>
            )}
          </div>
        </header>

        {/* Live KPI row */}
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Revenue recovered"
            value={money(metrics?.revenueToday ?? 0)}
            accent
          />
          <Stat
            label="Calls in progress"
            value={String(metrics?.inProgress ?? 0)}
            pulse={(metrics?.inProgress ?? 0) > 0}
          />
          <Stat label="Deals won" value={String(metrics?.wonToday ?? 0)} />
          <Stat
            label="Leads in queue"
            value={String(metrics?.inQueue ?? leads.length)}
            sub={metrics?.avgQa != null ? `avg QA ${metrics.avgQa}/100` : undefined}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Queue / Completed */}
          <div className="lg:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex gap-1 rounded-lg border border-neutral-800 bg-neutral-900/50 p-1 text-xs font-medium">
                <button
                  onClick={() => setTab("queue")}
                  className={`rounded-md px-3 py-1.5 transition ${
                    tab === "queue" ? "bg-neutral-800 text-white" : "text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  Call queue{leads.length ? ` · ${leads.length}` : ""}
                </button>
                <button
                  onClick={() => setTab("completed")}
                  className={`rounded-md px-3 py-1.5 transition ${
                    tab === "completed" ? "bg-neutral-800 text-white" : "text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  Completed{history.length ? ` · ${history.length}` : ""}
                </button>
                <button
                  onClick={() => setTab("aircall")}
                  className={`rounded-md px-3 py-1.5 transition ${
                    tab === "aircall" ? "bg-neutral-800 text-white" : "text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  Call reviews{aircall.length ? ` · ${aircall.length}` : ""}
                </button>
                <button
                  onClick={() => setTab("team")}
                  className={`rounded-md px-3 py-1.5 transition ${
                    tab === "team" ? "bg-neutral-800 text-white" : "text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  Team{team.length ? ` · ${team.length}` : ""}
                </button>
              </div>
              <span className="text-xs text-neutral-600">
                {tab === "queue"
                  ? "ranked by lead score"
                  : tab === "team"
                    ? "per-closer, computed live"
                    : tab === "aircall"
                      ? "live · recording · Aircall — same rubric"
                      : "most recent first"}
              </span>
            </div>

            {/* Mounted once for the whole app so switching tabs never reloads the Aircall phone. */}
            <CallPanel
              active={tab === "queue"}
              dialTo={pendingDial}
              onDialed={() => setPendingDial(null)}
              armedLeadId={armedLeadId}
            />

            {tab === "completed" && (
              <ul className="space-y-2">
                {history.map((c) => (
                  <li
                    key={c.leadId}
                    className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-4"
                  >
                    <button
                      onClick={() => setExpanded(expanded === c.leadId ? null : c.leadId)}
                      className="flex w-full items-center gap-4 text-left"
                    >
                      <OutcomePill outcome={c.outcome} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium">{c.customer}</span>
                          <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ${TYPE_STYLE[c.type]?.cls ?? "text-neutral-400 ring-neutral-700"}`}>
                            {TYPE_STYLE[c.type]?.label ?? c.type}
                          </span>
                          {c.fromRecording && (
                            <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] uppercase text-neutral-400">
                              recording
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-neutral-500">
                          {money(c.orderTotal)}
                          {c.revenue > 0 && <span className="text-emerald-400"> · +{money(c.revenue)} recovered</span>}
                          {c.endedAt && <span> · {ago(c.endedAt)}</span>}
                        </div>
                      </div>
                      {c.qaScore != null ? (
                        <div className="shrink-0 text-right">
                          <div className={`text-lg font-semibold tabular-nums ${scoreColor(c.qaScore)}`}>
                            {c.qaScore}
                          </div>
                          <div className="text-[10px] uppercase text-neutral-600">QA</div>
                        </div>
                      ) : (
                        c.reviewStatus === "pending" && (
                          <div className="shrink-0 text-right">
                            <div className="animate-pulse text-xs text-neutral-500">scoring…</div>
                          </div>
                        )
                      )}
                      <span className="shrink-0 text-neutral-600">{expanded === c.leadId ? "▲" : "▼"}</span>
                    </button>

                    {expanded === c.leadId && (
                      <div className="mt-4 grid gap-4 border-t border-neutral-800 pt-4 sm:grid-cols-3">
                        <div className="sm:col-span-2">
                          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                            What happened
                          </div>
                          <p className="text-sm leading-relaxed text-neutral-300">
                            {c.reviewStatus === "pending" && !c.summary
                              ? "Scoring the call…"
                              : c.summary || "No summary."}
                          </p>
                        </div>
                        <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-3">
                          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                            Coaching
                          </div>
                          {c.coachingNote ? (
                            <ul className="space-y-1.5 text-sm leading-relaxed text-amber-100/90">
                              {c.coachingNote.split(" · ").map((point, i) => (
                                <li key={i} className="flex gap-2">
                                  <span className="mt-0.5 shrink-0 text-amber-400">•</span>
                                  <span>{point}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-amber-100/90">
                              {c.reviewStatus === "pending" ? "Scoring…" : "—"}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                ))}
                {history.length === 0 && (
                  <li className="rounded-xl border border-dashed border-neutral-800 p-6 text-center text-sm text-neutral-500">
                    No completed calls yet. Finish or analyze a call to see it here.
                  </li>
                )}
              </ul>
            )}

            {tab === "aircall" && <AircallCalls calls={aircall} onOpen={setReviewDetail} onMarkPaid={markLeadPaid} />}

            {tab === "team" && <TeamTable team={team} />}

            {tab === "queue" && (
            <>
            <ul className="space-y-2">
              {leads.map((l, i) => {
                const t = TYPE_STYLE[l.type] ?? { label: l.type, cls: "text-neutral-400 ring-neutral-700" };
                const onCall = l.status === "in_call";
                return (
                  <li
                    key={l.id}
                    className={`flex items-center gap-4 rounded-xl border bg-neutral-900/50 p-4 transition ${
                      flash === l.id
                        ? "border-indigo-500/50 ring-2 ring-indigo-400"
                        : onCall
                          ? "border-emerald-500/40"
                          : "border-neutral-800"
                    }`}
                  >
                    <div className="w-6 shrink-0 text-center text-sm font-semibold text-neutral-500">
                      {i + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">{l.customer.name}</span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ${t.cls}`}
                        >
                          {t.label}
                        </span>
                        {onCall && (
                          <span className="flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                            On call
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-neutral-500">
                        {money(l.order.total)} · {l.order.status.replace("_", " ")} ·{" "}
                        {ago(l.createdAt)}
                      </div>
                    </div>
                    <div className="hidden w-28 shrink-0 sm:block">
                      <div className="mb-1 text-right text-sm font-semibold tabular-nums text-neutral-200">
                        {Math.round(l.score)}
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-neutral-800">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500"
                          style={{ width: `${(l.score / maxScore) * 100}%` }}
                        />
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        // This click is a user gesture, so arm the live coach if it isn't already
                        // (no prompt once armed); streaming starts when the call id arrives.
                        ensureLiveAudio().catch(() => {});
                        armCoach(l.id);
                        setArmedLeadId(l.id);
                        setPendingDial(l.customer.phone);
                      }}
                      disabled={!l.customer.phone}
                      className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-sm font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-40"
                    >
                      Call
                    </button>
                  </li>
                );
              })}
              {leads.length === 0 && (
                <li className="rounded-xl border border-dashed border-neutral-800 p-6 text-center text-sm text-neutral-500">
                  Queue clear. Fire a store event to generate a lead.
                </li>
              )}
            </ul>
            </>
            )}
          </div>

          {/* Sidebar: leaderboard + recent closes */}
          <div className="space-y-6">
            <Panel title="Closer leaderboard">
              {metrics && metrics.leaderboard.length > 0 ? (
                <ul className="space-y-2.5">
                  {metrics.leaderboard.map((c, i) => (
                    <li key={c.name} className="flex items-center gap-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-[11px] font-semibold text-neutral-300">
                        {i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{c.name}</div>
                        <div className="text-[11px] text-neutral-500">
                          {c.callsHandled} {c.callsHandled === 1 ? "call" : "calls"}
                        </div>
                      </div>
                      <span className="text-sm font-semibold tabular-nums text-emerald-300">
                        {money(c.revenueRecovered)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-neutral-600">No closes yet today.</p>
              )}
            </Panel>

            <Panel title="Recent closes">
              {metrics && metrics.recentCloses.length > 0 ? (
                <ul className="space-y-2.5">
                  {metrics.recentCloses.map((c, i) => (
                    <li key={i} className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm">{c.name}</div>
                        <div className="text-[11px] text-neutral-500">
                          {TYPE_STYLE[c.type]?.label ?? c.type}
                        </div>
                      </div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-emerald-300">
                        +{money(c.revenue)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-neutral-600">Closed deals will stream in here.</p>
              )}
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}

function OutcomePill({ outcome }: { outcome: "committed" | "won" | "lost" | "callback" }) {
  const s = {
    committed: "border-sky-500/40 bg-sky-500/15 text-sky-300",
    won: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    lost: "border-red-500/40 bg-red-500/15 text-red-300",
    callback: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  }[outcome];
  const label = { committed: "➲ Committed", won: "✓ Won", lost: "✕ Lost", callback: "↻ Callback" }[outcome];
  return (
    <span className={`shrink-0 rounded-md border px-2.5 py-1 text-xs font-semibold uppercase ${s}`}>
      {label}
    </span>
  );
}

function scoreColor(n: number): string {
  if (n >= 80) return "text-emerald-300";
  if (n >= 60) return "text-amber-300";
  return "text-red-300";
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-5">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-neutral-400">
        {title}
      </h3>
      {children}
    </div>
  );
}

function Stat({
  label,
  value,
  accent,
  pulse,
  sub,
}: {
  label: string;
  value: string;
  accent?: boolean;
  pulse?: boolean;
  sub?: string;
}) {
  return (
    <div
      className={`rounded-xl border p-4 ${
        accent
          ? "border-emerald-500/30 bg-emerald-500/[0.07]"
          : "border-neutral-800 bg-neutral-900/50"
      }`}
    >
      <div className="flex items-center gap-1.5 text-xs text-neutral-500">
        {pulse && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
        {label}
      </div>
      <div
        className={`mt-1 text-xl font-semibold tabular-nums ${
          accent ? "text-emerald-300" : ""
        }`}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[11px] text-neutral-600">{sub}</div>}
    </div>
  );
}
