import type { AircallCallRow, TeamRow } from "./lib/api";

function scoreColor(n: number): string {
  if (n >= 80) return "text-emerald-300";
  if (n >= 60) return "text-amber-300";
  return "text-red-300";
}

const SOURCE_STYLE: Record<string, { label: string; cls: string }> = {
  aircall: { label: "Aircall", cls: "bg-sky-500/15 text-sky-300 ring-sky-500/30" },
  live: { label: "Live", cls: "bg-indigo-500/15 text-indigo-300 ring-indigo-500/30" },
  recording: { label: "Recording", cls: "bg-amber-500/15 text-amber-300 ring-amber-500/30" },
};
export function SourceBadge({ source }: { source: string }) {
  const s = SOURCE_STYLE[source] ?? { label: source, cls: "bg-neutral-700/40 text-neutral-300 ring-neutral-600/40" };
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide ring-1 ${s.cls}`}>{s.label}</span>
  );
}

function OutcomePill({ outcome }: { outcome: "committed" | "won" | "lost" | "callback" | null }) {
  if (!outcome)
    return (
      <span className="shrink-0 rounded-md border border-neutral-700 bg-neutral-800/60 px-2.5 py-1 text-xs font-semibold uppercase text-neutral-400">
        — No QA
      </span>
    );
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

// Why a call wasn't graded (voicemail / empty / one-sided / failed).
function KindBadge({ kind, review }: { kind: string | null; review: string }) {
  if (review === "done") return null;
  const map: Record<string, string> = {
    voicemail: "Voicemail",
    empty: "No transcript",
    one_sided: "One-sided",
  };
  const label = review === "failed" ? "Fetch failed" : map[kind ?? ""] ?? kind ?? "Skipped";
  return (
    <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-neutral-400">
      {label}
    </span>
  );
}

export function AircallCalls({
  calls,
  onOpen,
  onMarkPaid,
}: {
  calls: AircallCallRow[];
  onOpen: (c: AircallCallRow) => void;
  onMarkPaid: (leadId: string) => void;
}) {
  if (calls.length === 0)
    return (
      <div className="rounded-xl border border-dashed border-neutral-800 p-8 text-center text-sm text-neutral-500">
        No Aircall calls imported yet. Click <span className="text-neutral-300">Import from Aircall</span> to
        pull calls, transcribe, and review them.
      </div>
    );

  return (
    <ul className="space-y-2">
      {calls.map((c) => (
        <li key={c.aircallCallId}>
          <button
            onClick={() => onOpen(c)}
            className="flex w-full items-center gap-4 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4 text-left transition hover:border-neutral-600 hover:bg-neutral-900"
          >
            <OutcomePill outcome={c.outcome} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-medium">{c.customer}</span>
                <SourceBadge source={c.source} />
                <KindBadge kind={c.transcriptKind} review={c.reviewStatus} />
                {c.matchStatus && c.matchStatus !== "matched" && (
                  <span className="rounded bg-orange-500/15 px-1.5 py-0.5 text-[10px] uppercase text-orange-300">
                    {c.matchStatus}
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate text-xs text-neutral-500">
                {c.direction} · {c.closer}
                {c.durationSec != null && <span> · {c.durationSec}s</span>}
              </div>
            </div>
            {c.qaScore != null && (
              <div className="shrink-0 text-right">
                <div className={`text-lg font-semibold tabular-nums ${scoreColor(c.qaScore)}`}>{c.qaScore}</div>
                <div className="text-[10px] uppercase text-neutral-600">QA</div>
              </div>
            )}
            <span className="shrink-0 text-neutral-600">→</span>
          </button>

          {/* A committed call is a verbal yes, not money. Confirm payment here to book revenue. */}
          {c.outcome === "committed" && c.leadId && (
            <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5">
              <span className="text-xs text-emerald-200/80">
                Customer committed on the call — confirm the payment to count it as revenue.
              </span>
              <button
                onClick={() => onMarkPaid(c.leadId!)}
                className="shrink-0 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-sm font-medium text-white transition hover:bg-emerald-400"
              >
                Mark as paid
              </button>
            </div>
          )}
          {c.outcome === "won" && c.revenue > 0 && (
            <div className="mt-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.07] px-4 py-2 text-xs text-emerald-300">
              ✓ Paid · +${(c.revenue / 100).toLocaleString()} booked as revenue
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function TeamTable({ team }: { team: TeamRow[] }) {
  if (team.length === 0)
    return (
      <div className="rounded-xl border border-dashed border-neutral-800 p-8 text-center text-sm text-neutral-500">
        No closer activity yet. Import Aircall calls to attribute them to closers.
      </div>
    );
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-800">
      <table className="w-full text-sm">
        <thead className="bg-neutral-900/70 text-[11px] uppercase tracking-wide text-neutral-500">
          <tr>
            <th className="px-4 py-2.5 text-left font-semibold">Closer</th>
            <th className="px-3 py-2.5 text-right font-semibold">Calls</th>
            <th className="px-3 py-2.5 text-right font-semibold">Reviewed</th>
            <th className="px-3 py-2.5 text-right font-semibold">Win rate</th>
            <th className="px-3 py-2.5 text-right font-semibold">Avg QA</th>
            <th className="px-4 py-2.5 text-right font-semibold">Cm / W / L / Cb</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800">
          {team.map((r) => (
            <tr key={r.name} className="bg-neutral-900/40">
              <td className="px-4 py-3 font-medium text-neutral-200">{r.name}</td>
              <td className="px-3 py-3 text-right tabular-nums text-neutral-300">{r.calls}</td>
              <td className="px-3 py-3 text-right tabular-nums text-neutral-400">{r.reviewed}</td>
              <td className="px-3 py-3 text-right tabular-nums">
                {r.winRate != null ? <span className={scoreColor(r.winRate)}>{r.winRate}%</span> : <span className="text-neutral-600">—</span>}
              </td>
              <td className="px-3 py-3 text-right tabular-nums">
                {r.avgQa != null ? <span className={`font-semibold ${scoreColor(r.avgQa)}`}>{r.avgQa}</span> : <span className="text-neutral-600">—</span>}
              </td>
              <td className="px-4 py-3 text-right tabular-nums text-neutral-400">
                <span className="text-sky-300">{r.committed}</span> / <span className="text-emerald-300">{r.won}</span> /{" "}
                <span className="text-red-300">{r.lost}</span> / <span className="text-amber-300">{r.callback}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
