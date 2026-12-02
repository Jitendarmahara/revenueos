import { startIsfyPoller } from "./sources/isfy.js";

// Chooses the lead source from env. Flip LEADS_SOURCE=isfy (and set the URL)
// on test day — no code change anywhere else.
export function startLeadSource(): void {
  const mode = process.env.LEADS_SOURCE ?? "mock";
  if (mode === "isfy") {
    startIsfyPoller();
  } else {
    console.log("[leads] mock mode — POST /webhooks/dev/fire-event to inject an order");
  }
}
