import { Router } from "express";
import { ingestOrder } from "../ingest/ingest.js";
import { mapIsfyLead } from "../ingest/sources/isfy.js";
import { randomOrder } from "../ingest/sources/mock.js";
import { processAircallCall } from "../services/aircall/processor.js";
import { onRealtimeUtterances, endLiveSession, prewarmFromCall } from "../services/aircall/liveCoach.js";

export const webhooksRouter = Router();

// Trigger-only: read the call id from the event and re-fetch authoritative data.
// Before wiring a real Aircall key, also verify the Aircall HMAC signature header.
webhooksRouter.post("/aircall", async (req, res) => {
  const event = req.body ?? {};

  const expected = process.env.AIRCALL_WEBHOOK_TOKEN;
  if (expected && event.token !== expected) {
    return res.status(401).json({ error: "invalid webhook token" });
  }

  const kind = String(event.event ?? "");
  if (kind) console.log(`[webhook] aircall event: ${kind} call=${event?.data?.id ?? event?.data?.call?.id ?? "?"}`);

  // Live path: utterances stream in during the call -> feed the copilot, suggest in real time.
  if (/realtime_transcription/i.test(kind)) {
    res.status(200).json({ ok: true, received: kind });
    onRealtimeUtterances(event).catch((e: any) =>
      console.error(`[webhook] realtime failed:`, e?.message ?? e)
    );
    return;
  }

  const callId = event?.data?.id;
  if (!callId) return res.status(400).json({ error: "no call id in event" });

  res.status(200).json({ ok: true, received: event.event ?? "unknown", callId });

  // call.created: activate the coach only if this call matches a lead armed from the dashboard.
  if (/call\.created/i.test(kind)) {
    void prewarmFromCall(String(callId), event?.data?.direction, event?.data?.raw_digits);
    return;
  }

  // call.ended: free the live session. Only review calls the copilot actually ran (our own
  // dashboard calls) — this is a shared production account, so reviewing every call.ended would
  // flood the board with the whole team's traffic. Our demo calls are reviewed via the widget's
  // call_ended -> reviewLiveCall path instead.
  const wasCoached = /call\.(ended|hungup)/i.test(kind) ? endLiveSession(String(callId)) : false;
  if (!event.event || wasCoached) {
    try {
      await processAircallCall(callId);
    } catch (e: any) {
      console.error(`[webhook] aircall call ${callId} failed:`, e?.message ?? e);
    }
  }
});

// ISFY leads endpoint can PUSH here (if they push instead of us polling).
webhooksRouter.post("/isfy", async (req, res) => {
  const result = await ingestOrder(mapIsfyLead(req.body));
  res.json({ ok: true, ...result });
});

// Generic store webhook (Shopify/Woo/etc.) — body already in normalized shape.
webhooksRouter.post("/shopify", async (req, res) => {
  const result = await ingestOrder(req.body);
  res.json({ ok: true, ...result });
});

// Dev: inject one believable order through the REAL pipeline (mock mode only).
// Refused in sandbox mode so no non-sandbox data can ever enter the demo.
webhooksRouter.post("/dev/fire-event", async (_req, res) => {
  if (process.env.LEADS_SOURCE === "isfy")
    return res
      .status(403)
      .json({ error: "disabled in sandbox mode — leads come live from the sandbox endpoint" });
  const result = await ingestOrder(randomOrder());
  res.json({ ok: true, ...result, note: "flowing through outbox -> kafka -> worker" });
});
