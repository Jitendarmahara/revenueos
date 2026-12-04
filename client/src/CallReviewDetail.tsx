import type { AircallCallRow } from "./lib/api";
import { SourceBadge } from "./AircallReview";

const scoreText = (n: number) => (n >= 80 ? "text-emerald-300" : n >= 60 ? "text-amber-300" : "text-red-300");
const scoreBar = (n: number) => (n >= 80 ? "bg-emerald-400" : n >= 60 ? "bg-amber-400" : "bg-red-400");
const scoreStroke = (n: number) => (n >= 80 ? "#34d399" : n >= 60 ? "#fbbf24" : "#f87171");

function Gauge({ value }: { value: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const off = c * (1 - value / 100);
  return (
    <div className="relative h-32 w-32 shrink-0">
      <svg className="h-32 w-32 -rotate-90" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r={r} fill="none" stroke="#262626" strokeWidth="10" />
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={scoreStroke(value)}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={off}
          style={{ transition: "stroke-dashoffset .6s ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`text-3xl font-bold tabular-nums ${scoreText(value)}`}>{value}</span>
        <span className="text-[10px] uppercase tracking-wide text-neutral-500">QA score</span>
      </div>
    </div>
  );
}

function OutcomePill({ outcome }: { outcome: "committed" | "won" | "lost" | "callback" | null }) {
  if (!outcome)
    return (
      <span className="rounded-md border border-neutral-700 bg-neutral-800/60 px-2.5 py-1 text-xs font-semibold uppercase text-neutral-400">
        No QA
      </span>
    );
  const s = {
    committed: "border-sky-500/40 bg-sky-500/15 text-sky-300",
    won: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    lost: "border-red-500/40 bg-red-500/15 text-red-300",
    callback: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  }[outcome];
  const label = { committed: "➲ Committed", won: "✓ Won", lost: "✕ Lost", callback: "↻ Callback" }[outcome];
  return <span className={`rounded-md border px-2.5 py-1 text-xs font-semibold uppercase ${s}`}>{label}</span>;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-400">{title}</h2>
        {hint && <span className="text-[11px] text-neutral-600">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function PointList({ items, tone }: { items: string[]; tone: "emerald" | "red" }) {
  const dot = tone === "emerald" ? "text-emerald-400" : "text-red-400";
  const ring = tone === "emerald" ? "border-emerald-500/20 bg-emerald-500/[0.05]" : "border-red-500/20 bg-red-500/[0.05]";
  return (
    <ul className={`space-y-2 rounded-xl border p-4 ${ring}`}>
      {items.map((it, i) => (
        <li key={i} className="flex gap-2.5 text-sm leading-relaxed text-neutral-200">
          <span className={`mt-0.5 shrink-0 ${dot}`}>{tone === "emerald" ? "✓" : "✕"}</span>
          <span>{it}</span>
        </li>
      ))}
    </ul>
  );
}

export default function CallReviewDetail({ call, onBack }: { call: AircallCallRow; onBack: () => void }) {
  const r = call.review;
  return (
    <div className="min-h-screen px-5 py-8 sm:px-8">
      <div className="mx-auto max-w-4xl">
        <button
          onClick={onBack}
          className="mb-6 flex items-center gap-1.5 text-sm text-neutral-400 transition hover:text-white"
        >
          ← Back to calls
        </button>

        {/* Hero */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-6 rounded-2xl border border-neutral-800 bg-gradient-to-br from-neutral-900 to-neutral-900/40 p-6">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{call.customer}</h1>
              <OutcomePill outcome={call.outcome} />
              <SourceBadge source={call.source} />
            </div>
            <p className="text-sm text-neutral-400">
              {call.direction} call · handled by <span className="text-neutral-200">{call.closer}</span>
              {call.durationSec != null && <span> · {call.durationSec}s</span>}
            </p>
          </div>
          {r && <Gauge value={r.overallScore} />}
        </div>

        <div className="space-y-8">
          {/* Summary */}
          <Section title="What happened">
            <p className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-5 text-[15px] leading-relaxed text-neutral-200">
              {call.summary || "—"}
            </p>
          </Section>

          {r ? (
            <>
              {/* Scorecard */}
              <Section title="Scorecard" hint="each graded on a fixed rubric, with evidence from the call">
                <div className="grid gap-3 sm:grid-cols-2">
                  {r.criteria.map((cr, i) => (
                    <div key={i} className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
                      <div className="flex items-center gap-3">
                        <span className="flex-1 text-sm font-medium text-neutral-100">{cr.name}</span>
                        <span className={`text-lg font-bold tabular-nums ${scoreText(cr.score)}`}>{cr.score}</span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-800">
                        <div className={`h-full rounded-full ${scoreBar(cr.score)}`} style={{ width: `${cr.score}%` }} />
                      </div>
                      <p className="mt-3 border-l-2 border-neutral-600 pl-3 text-[13px] italic leading-relaxed text-neutral-400">
                        “{cr.evidence}”
                      </p>
                      <p className="mt-2 text-[13px] leading-relaxed text-neutral-300">{cr.feedback}</p>
                    </div>
                  ))}
                </div>
              </Section>

              {/* What went well / what to fix */}
              {(r.strengths.length > 0 || r.improvements.length > 0) && (
                <div className="grid gap-4 md:grid-cols-2">
                  {r.strengths.length > 0 && (
                    <Section title="What went well">
                      <PointList items={r.strengths} tone="emerald" />
                    </Section>
                  )}
                  {r.improvements.length > 0 && (
                    <Section title="What went wrong">
                      <PointList items={r.improvements} tone="red" />
                    </Section>
                  )}
                </div>
              )}

              {/* Coaching plan */}
              {r.coachingRecommendations.length > 0 && (
                <Section title="Coaching plan" hint="specific, actionable — for this closer">
                  <ol className="space-y-2.5">
                    {r.coachingRecommendations.map((rec, i) => (
                      <li
                        key={i}
                        className="flex gap-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.05] p-4"
                      >
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-xs font-bold text-amber-300">
                          {i + 1}
                        </span>
                        <span className="text-sm leading-relaxed text-amber-50/90">{rec}</span>
                      </li>
                    ))}
                  </ol>
                </Section>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-neutral-800 p-6 text-center text-sm text-neutral-500">
              This call wasn’t graded ({call.transcriptKind ?? call.reviewStatus}) — no two-sided sales
              conversation to score.
            </div>
          )}

          {/* Transcript */}
          {call.transcript && call.transcript.length > 0 && (
            <Section title="Transcript" hint={`${call.transcript.length} turns`}>
              <div className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900/50 p-5">
                {call.transcript.map((t, i) => (
                  <div key={i} className="flex gap-3 text-sm leading-relaxed">
                    <span
                      className={`w-16 shrink-0 text-right text-[11px] font-semibold uppercase ${
                        t.role === "closer" ? "text-indigo-300" : "text-neutral-500"
                      }`}
                    >
                      {t.role}
                    </span>
                    <span className="text-neutral-300">{t.text}</span>
                  </div>
                ))}
              </div>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
