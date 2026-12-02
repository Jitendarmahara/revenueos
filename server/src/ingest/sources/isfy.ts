import { ingestOrder } from "../ingest.js";
import type { OrderInput } from "../types.js";

// Poll ISFY's leads endpoint and feed each lead into the pipeline.
// Idempotent ingest (by externalId) means re-polling the same lead is a no-op.
export function startIsfyPoller(): void {
  const url = process.env.LEADS_ENDPOINT_URL;
  const token = process.env.LEADS_ENDPOINT_TOKEN;
  const everyMs = Number(process.env.LEADS_POLL_SECONDS ?? 20) * 1000;
  if (!url) {
    console.warn("[leads:isfy] LEADS_ENDPOINT_URL not set — poller idle");
    return;
  }

  let busy = false;
  const poll = async () => {
    if (busy) return;
    busy = true;
    try {
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`leads endpoint ${res.status}`);
      const body = await res.json();
      const rows: any[] = Array.isArray(body) ? body : body.data ?? body.leads ?? [];
      let n = 0;
      for (const raw of rows) {
        const r = await ingestOrder(mapIsfyLead(raw));
        if (r.created) n++;
      }
      if (n) console.log(`[leads:isfy] ingested ${n} new lead(s)`);
    } catch (e: any) {
      console.error("[leads:isfy] poll error:", e?.message ?? e);
    } finally {
      busy = false;
    }
  };

  setInterval(poll, everyMs);
  void poll();
  console.log(`[leads:isfy] polling ${url} every ${everyMs / 1000}s`);
}

// Maps ISFY's lead payload into the normalized OrderInput. This is the only
// place that knows their field names; everything downstream uses OrderInput.
// Shape (sandbox): { event_type, customer{first_name,last_name,email,phone,past_orders},
//   order{id,status,total_cents,items[{name,quantity,unit_price_cents}]} }.
// The single-lead endpoint wraps the lead in { data: {...} }; list rows are flat.
export function mapIsfyLead(raw: any): OrderInput {
  const lead = raw?.data && typeof raw.data === "object" && raw.data.id ? raw.data : raw;
  const order = lead.order ?? {};
  const cust = lead.customer ?? {};

  // ISFY sends amounts in explicit *_cents fields — trust them as-is. Only the
  // generic `price`/`total` fallbacks (other sources) need dollars-vs-cents guessing.
  const items =
    Array.isArray(order.items) && order.items.length
      ? order.items.map((i: any) => ({
          title: i.name ?? i.title ?? "item",
          qty: Number(i.quantity ?? i.qty ?? 1),
          price:
            i.unit_price_cents != null ? Math.round(Number(i.unit_price_cents)) : toCents(i.price ?? 0),
        }))
      : [
          {
            title: order.id ?? "order",
            qty: 1,
            price: order.total_cents != null ? Math.round(Number(order.total_cents)) : toCents(0),
          },
        ];

  return {
    // Idempotent on the order id (falls back to the lead/event id).
    externalId: String(order.id ?? lead.id ?? lead.event_id ?? ""),
    source: "isfy",
    customer: {
      name: [cust.first_name, cust.last_name].filter(Boolean).join(" ") || "Customer",
      email: cust.email ?? "",
      phone: cust.phone ?? "",
    },
    items,
    // event_type is the authoritative signal; order.status is the fallback.
    status: lead.event_type ?? order.status,
    pastOrders: Number(cust.past_orders ?? 0),
  };
}

// Accept cents (int) or dollars (float/string) -> always return cents.
function toCents(v: any): number {
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  if (!isFinite(n)) return 0;
  return Number.isInteger(n) && n > 1000 ? n : Math.round(n * 100);
}
