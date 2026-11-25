import { useEffect, useState, useCallback } from "react";
import {
  getLeads,
  getMetrics,
  fireEvent,
  API_BASE,
  type Lead,
  type Metrics,
} from "./lib/api";
import CallRoom from "./CallRoom";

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
  const [live, setLive] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [active, setActive] = useState<Lead | null>(null);

  const refresh = useCallback(async () => {
    const [l, m] = await Promise.all([getLeads(), getMetrics()]);
    setLeads(l);
    setMetrics(m);
  }, []);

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

  if (active) return <CallRoom lead={active} onBack={() => setActive(null)} />;

  return (
    <div className="min-h-screen px-5 py-8 sm:px-8">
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
              onClick={() => fireEvent()}
              className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-400 active:scale-95"
            >
              + Fire store event
            </button>
          </div>
        </header>

        {/* Live KPI row */}
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Revenue recovered today"
            value={money(metrics?.revenueToday ?? 0)}
            accent
          />
          <Stat
            label="Calls in progress"
            value={String(metrics?.inProgress ?? 0)}
            pulse={(metrics?.inProgress ?? 0) > 0}
          />
          <Stat label="Deals won today" value={String(metrics?.wonToday ?? 0)} />
          <Stat
            label="Leads in queue"
            value={String(metrics?.inQueue ?? leads.length)}
            sub={metrics?.avgQa != null ? `avg QA ${metrics.avgQa}/100` : undefined}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {/* Queue */}
          <div className="lg:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">
                Call queue
              </h2>
              <span className="text-xs text-neutral-600">ranked by lead score</span>
            </div>
            <ul className="space-y-2">
              {leads.map((l, i) => {
                const t = TYPE_STYLE[l.type];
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
                      onClick={() => setActive(l)}
                      className="shrink-0 rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-300 transition hover:border-neutral-500 hover:text-white"
                    >
                      Call →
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
