import { Router } from "express";
import { prisma } from "../db.js";

export const metricsRouter = Router();

// Live dashboard rollup. Small-scale demo data, so we aggregate in JS.
metricsRouter.get("/", async (_req, res) => {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const [openLeads, calls, closers] = await Promise.all([
    prisma.lead.findMany({
      where: { status: { in: ["queued", "in_call", "callback"] } },
      include: { order: true },
    }),
    prisma.call.findMany({
      include: { lead: { include: { order: { include: { customer: true } } } } },
    }),
    prisma.closer.findMany({ orderBy: { revenueRecovered: "desc" } }),
  ]);

  const callsToday = calls.filter((c) => (c.endedAt ?? c.startedAt) >= startOfDay);
  const wonToday = callsToday.filter((c) => c.outcome === "won");
  const revenueToday = wonToday.reduce((s, c) => s + c.revenue, 0);

  const scored = callsToday.filter((c) => c.qaScore != null);
  const avgQa = scored.length
    ? Math.round(scored.reduce((s, c) => s + (c.qaScore ?? 0), 0) / scored.length)
    : null;

  const inProgress = openLeads.filter((l) => l.status === "in_call").length;
  const inQueue = openLeads.filter((l) => l.status === "queued").length;
  const pipeline = openLeads.reduce((s, l) => s + l.order.total, 0);

  const recentCloses = wonToday
    .slice()
    .sort((a, b) => (b.endedAt?.getTime() ?? 0) - (a.endedAt?.getTime() ?? 0))
    .slice(0, 5)
    .map((c) => ({
      name: c.lead.order.customer.name,
      revenue: c.revenue,
      type: c.lead.type,
      at: c.endedAt,
    }));

  res.json({
    revenueToday,
    wonToday: wonToday.length,
    inProgress,
    inQueue,
    pipeline,
    avgQa,
    leaderboard: closers.map((c) => ({
      name: c.name,
      revenueRecovered: c.revenueRecovered,
      callsHandled: c.callsHandled,
    })),
    recentCloses,
  });
});
