import { Router } from "express";
import { prisma } from "../db.js";

export const metricsRouter = Router();

// Dashboard rollup, computed on read from calls/leads.
metricsRouter.get("/", async (_req, res) => {
  const [openLeads, calls, closers] = await Promise.all([
    prisma.lead.findMany({
      where: { status: { in: ["queued", "in_call", "callback"] } },
      include: { order: true },
    }),
    prisma.call.findMany({
      include: { lead: { include: { order: { include: { customer: true } } } } },
    }),
    prisma.closer.findMany({ select: { id: true, name: true } }),
  ]);

  const won = calls.filter((c) => c.outcome === "won");
  const revenueRecovered = won.reduce((s, c) => s + c.revenue, 0);

  const scored = calls.filter((c) => c.qaScore != null);
  const avgQa = scored.length
    ? Math.round(scored.reduce((s, c) => s + (c.qaScore ?? 0), 0) / scored.length)
    : null;

  const inProgress = openLeads.filter((l) => l.status === "in_call").length;
  const inQueue = openLeads.filter((l) => l.status === "queued" || l.status === "callback").length;
  const pipeline = openLeads.reduce((s, l) => s + l.order.total, 0);

  const names = new Map(closers.map((c) => [c.id, c.name]));
  const byCloser = new Map<string, { name: string; revenueRecovered: number; callsHandled: number }>();
  for (const c of calls) {
    if (c.closerId === "unassigned") continue; // missed / unattributed
    const row =
      byCloser.get(c.closerId) ?? { name: names.get(c.closerId) ?? "Unknown", revenueRecovered: 0, callsHandled: 0 };
    row.callsHandled++;
    row.revenueRecovered += c.revenue;
    byCloser.set(c.closerId, row);
  }
  const leaderboard = [...byCloser.values()].sort((a, b) => b.revenueRecovered - a.revenueRecovered);

  const recentCloses = won
    .slice()
    .sort((a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0))
    .slice(0, 5)
    .map((c) => ({
      name: c.lead?.order.customer.name ?? "Unknown caller",
      revenue: c.revenue,
      type: c.lead?.type ?? "—",
      at: c.endedAt,
    }));

  res.json({
    revenueToday: revenueRecovered,
    wonToday: won.length,
    inProgress,
    inQueue,
    pipeline,
    avgQa,
    leaderboard,
    recentCloses,
  });
});
