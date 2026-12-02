import { Router } from "express";
import { prisma } from "../db.js";
import { listCalls } from "../services/aircall/client.js";
import { processAircallCall } from "../services/aircall/processor.js";
import { emit } from "../services/events.js";

export const aircallRouter = Router();

// Fetch every Aircall call and process it in the background (streams to the UI via SSE).
aircallRouter.post("/import", async (_req, res) => {
  let calls;
  try {
    calls = await listCalls();
  } catch (e: any) {
    return res.status(502).json({ error: `Aircall list failed: ${e?.message ?? e}` });
  }
  res.status(202).json({ started: calls.length, callIds: calls.map((c) => c.id) });

  for (const c of calls) {
    try {
      await processAircallCall(c.id);
    } catch (e: any) {
      console.error(`[aircall] process ${c.id} failed:`, e?.message ?? e);
    }
  }

  // Retry any call left in a transient failure state, once.
  const failed = await prisma.call.findMany({
    where: { source: "aircall", reviewStatus: "failed" },
    select: { aircallCallId: true },
  });
  for (const f of failed) {
    if (!f.aircallCallId) continue;
    try {
      await processAircallCall(f.aircallCallId);
    } catch {
      /* stays failed until the next import */
    }
  }

  emit("call.update", { importComplete: true });
});

// Process a single call on demand.
aircallRouter.post("/import/:id", async (req, res) => {
  try {
    const r = await processAircallCall(req.params.id);
    res.json(r);
  } catch (e: any) {
    res.status(502).json({ error: String(e?.message ?? e) });
  }
});

// Every reviewed call across sources (Aircall, live, recording), one shape.
aircallRouter.get("/calls", async (_req, res) => {
  const calls = await prisma.call.findMany({
    where: { OR: [{ source: "aircall" }, { outcome: { not: null } }, { reviewJson: { not: null } }] },
    orderBy: { endedAt: "desc" },
    include: { lead: { include: { order: { include: { customer: true } } } } },
  });
  const closerNames = await closerNameMap();
  res.json(
    calls.map((c) => ({
      aircallCallId: c.aircallCallId ?? c.id,
      source: c.source,
      customer: c.lead?.order.customer.name ?? "Unknown caller",
      closer: closerNames.get(c.closerId) ?? "Unassigned",
      direction: c.direction,
      durationSec: c.duration,
      matchStatus: c.matchStatus,
      transcriptKind: c.transcriptKind,
      reviewStatus: c.reviewStatus,
      outcome: c.outcome,
      qaScore: c.qaScore,
      summary: c.summary,
      coachingNote: c.coachingNote,
      review: c.reviewJson ? JSON.parse(c.reviewJson) : null,
      transcript: safeJson(c.transcript),
      endedAt: c.endedAt,
    }))
  );
});

// Per-closer stats, computed on read.
aircallRouter.get("/team", async (_req, res) => {
  const calls = await prisma.call.findMany({
    where: { OR: [{ source: "aircall" }, { outcome: { not: null } }] },
    select: { closerId: true, outcome: true, qaScore: true, reviewStatus: true, leadId: true },
  });
  const closerNames = await closerNameMap();

  const byCloser = new Map<string, any>();
  for (const c of calls) {
    const key = c.closerId;
    const row =
      byCloser.get(key) ??
      byCloser
        .set(key, {
          closerId: key,
          name: closerNames.get(key) ?? "Unassigned",
          calls: 0,
          reviewed: 0,
          won: 0,
          lost: 0,
          callback: 0,
          qaSum: 0,
          qaCount: 0,
        })
        .get(key);
    row.calls++;
    if (c.reviewStatus === "done") row.reviewed++;
    if (c.outcome === "won") row.won++;
    else if (c.outcome === "lost") row.lost++;
    else if (c.outcome === "callback") row.callback++;
    if (c.qaScore != null) {
      row.qaSum += c.qaScore;
      row.qaCount++;
    }
  }

  const team = [...byCloser.values()]
    .map((r) => ({
      name: r.name,
      calls: r.calls,
      reviewed: r.reviewed,
      won: r.won,
      lost: r.lost,
      callback: r.callback,
      avgQa: r.qaCount ? Math.round(r.qaSum / r.qaCount) : null,
      winRate: r.reviewed ? Math.round((r.won / r.reviewed) * 100) : null,
    }))
    .sort((a, b) => (b.avgQa ?? -1) - (a.avgQa ?? -1));

  res.json(team);
});

async function closerNameMap(): Promise<Map<string, string>> {
  const closers = await prisma.closer.findMany({ select: { id: true, name: true } });
  return new Map(closers.map((c) => [c.id, c.name]));
}

function safeJson(s: string | null): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
