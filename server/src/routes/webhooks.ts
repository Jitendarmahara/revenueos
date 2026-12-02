import { Router } from "express";
import { ingestOrder } from "../ingest/ingest.js";
import { mapIsfyLead } from "../ingest/sources/isfy.js";
import { randomOrder } from "../ingest/sources/mock.js";
import { processAircallCall } from "../services/aircall/processor.js";

export const webhooksRouter = Router();

// Trigger-only: read the call id from the event and re-fetch authoritative data.
// Before wiring a real Aircall key, also verify the Aircall HMAC signature header.
webhooksRouter.post("/aircall", async (req, res) => {
  const event = req.body ?? {};

  const expected = process.env.AIRCALL_WEBHOOK_TOKEN;
  if (expected && event.token !== expected) {
    return res.status(401).json({ error: "invalid webhook token" });
  }

  const callId = event?.data?.id;
  if (!callId) return res.status(400).json({ error: "no call id in event" });

  res.status(200).json({ ok: true, received: event.event ?? "unknown", callId });

  // Only call.ended means the transcript is ready; ignore call.created.
  const kind = String(event.event ?? "");
  if (!event.event || /call\.ended|transcription/i.test(kind)) {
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
