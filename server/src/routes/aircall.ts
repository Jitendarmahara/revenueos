import { Router } from "express";
import { prisma } from "../db.js";
import { listCalls, startOutboundCall } from "../services/aircall/client.js";
import { processAircallCall } from "../services/aircall/processor.js";
import { getActiveLive, armLead, bindCall, bindInbound, endLiveSession, hasLiveSession } from "../services/aircall/liveCoach.js";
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

// The call currently on air (if any) — lets a page refresh restore or hide the coach.
aircallRouter.get("/live", (_req, res) => {
  res.json(getActiveLive());
});

// Does a coach session still exist for this call? The panel polls this so it self-heals shut if the
// coach.ended event was ever lost in transit (e.g. an SSE reconnect while the call was hanging up).
aircallRouter.get("/coach/alive/:callId", (req, res) => {
  res.json({ alive: hasLiveSession(String(req.params.callId)) });
});

// Nudge every open dashboard to re-fetch the board (e.g. after a lead's details were edited
// out-of-band) — the client refreshes on call.update.
aircallRouter.post("/refresh-board", (_req, res) => {
  emit("call.update", { reason: "refresh" });
  res.json({ ok: true });
});

// The closer clicked Call on a lead — arm the coach so the matching call (and only it)
// activates with this lead's full context.
aircallRouter.post("/coach/arm", async (req, res) => {
  const leadId = String(req.body?.leadId ?? "");
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: { order: { include: { customer: true } } },
  });
  if (!lead) return res.status(404).json({ error: "lead not found" });
  armLead(leadId, lead.order.customer.phone);
  res.json({ ok: true });
});

// The widget knows the real call id the instant it dials — bind it to the lead directly.
aircallRouter.post("/coach/bind", async (req, res) => {
  const callId = String(req.body?.callId ?? "").trim();
  const leadId = String(req.body?.leadId ?? "").trim();
  if (!callId || !leadId) return res.status(400).json({ error: "callId and leadId required" });
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return res.status(404).json({ error: "lead not found" });
  console.log(`[coach] bind call=${callId} lead=${leadId}`);
  try {
    await bindCall(callId, leadId);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message ?? e) });
  }
});

// Inbound callback: the widget reports an incoming call id + caller number -> open the coach
// with that caller's context so the suggestion is ready as the closer picks up.
aircallRouter.post("/coach/inbound", async (req, res) => {
  const callId = String(req.body?.callId ?? "").trim();
  const from = String(req.body?.from ?? "").trim();
  if (!callId) return res.status(400).json({ error: "callId required" });
  try {
    await bindInbound(callId, from);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message ?? e) });
  }
});

// End the live coach for a call on hang-up (from the widget, using the id it bound with).
aircallRouter.post("/coach/end", (req, res) => {
  const callId = String(req.body?.callId ?? "").trim();
  if (!callId) return res.status(400).json({ error: "callId required" });
  endLiveSession(callId);
  res.json({ ok: true });
});

// Place a real outbound call from the configured agent's Aircall Workspace.
aircallRouter.post("/dial", async (req, res) => {
  const to = String(req.body?.to ?? "").trim();
  const userId = process.env.AIRCALL_USER_ID;
  const numberId = Number(process.env.AIRCALL_NUMBER_ID);
  if (!userId || !numberId)
    return res.status(400).json({ error: "set AIRCALL_USER_ID and AIRCALL_NUMBER_ID in server/.env" });
  if (!/^\+[1-9]\d{6,14}$/.test(to))
    return res.status(400).json({ error: "destination must be E.164, e.g. +15551234567" });
  try {
    await startOutboundCall(userId, numberId, to);
    res.json({ ok: true, dialing: to });
  } catch (e: any) {
    const status = typeof e?.status === "number" && e.status >= 400 && e.status < 600 ? e.status : 502;
    res.status(status).json({ error: String(e?.message ?? e) });
  }
});

// After a live call ends, the transcript lands a little later — poll, then review.
aircallRouter.post("/review-live/:id", async (req, res) => {
  const id = req.params.id;
  res.status(202).json({ started: true, callId: id });
  const deadline = Date.now() + 180_000;
  try {
    let r = await processAircallCall(id);
    while (r.transcriptKind === "empty" && Date.now() < deadline) {
      await new Promise((s) => setTimeout(s, 8000));
      r = await processAircallCall(id);
    }
  } catch (e: any) {
    console.error(`[aircall] review-live ${id} failed:`, e?.message ?? e);
  }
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
      leadId: c.leadId,
      revenue: c.revenue,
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
          committed: 0,
          lost: 0,
          callback: 0,
          qaSum: 0,
          qaCount: 0,
        })
        .get(key);
    row.calls++;
    if (c.reviewStatus === "done") row.reviewed++;
    if (c.outcome === "won") row.won++;
    else if (c.outcome === "committed") row.committed++;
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
      committed: r.committed,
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
