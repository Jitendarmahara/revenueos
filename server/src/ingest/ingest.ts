import { prisma } from "../db.js";
import type { OrderInput } from "./types.js";

export type IngestResult = { orderId: string; created: boolean };

// Backend box: accept an order, write it + an outbox row in ONE transaction.
// No lead/scoring here — that happens downstream in the Kafka worker, exactly
// as the diagram shows (Backend -> DB+outbox -> queue -> consumers classify/score).
export async function ingestOrder(input: OrderInput): Promise<IngestResult> {
  // Idempotent: the same source id never creates two orders (redelivery-safe).
  if (input.externalId) {
    const existing = await prisma.order.findUnique({
      where: { externalId: input.externalId },
      select: { id: true },
    });
    if (existing) return { orderId: existing.id, created: false };
  }

  const total = input.items.reduce((s, i) => s + i.price * i.qty, 0);
  const status = normalizeStatus(input.status);

  try {
    const orderId = await prisma.$transaction(async (tx) => {
      // Reuse a customer by email so repeat buyers are detectable (reorder vs upsell).
      let customer = input.customer.email
        ? await tx.customer.findFirst({ where: { email: input.customer.email } })
        : null;
      if (!customer) {
        customer = await tx.customer.create({
          data: { ...input.customer, pastOrders: input.pastOrders ?? 0 },
        });
      }

      const order = await tx.order.create({
        data: {
          externalId: input.externalId ?? null,
          source: input.source ?? "unknown",
          customerId: customer.id,
          items: JSON.stringify(input.items),
          total,
          status,
        },
      });

      // Same transaction -> the event exists iff the order committed.
      await tx.outbox.create({
        data: {
          aggregate: "order",
          aggregateId: order.id,
          eventType: "order.created",
          payload: JSON.stringify({ orderId: order.id }),
        },
      });

      return order.id;
    });

    return { orderId, created: true };
  } catch (e: any) {
    // Unique race on externalId -> someone else just ingested it; treat as idempotent hit.
    if (e?.code === "P2002" && input.externalId) {
      const existing = await prisma.order.findUnique({
        where: { externalId: input.externalId },
        select: { id: true },
      });
      if (existing) return { orderId: existing.id, created: false };
    }
    throw e;
  }
}

function normalizeStatus(s?: string): string {
  const v = (s ?? "").toLowerCase();
  if (["abandoned", "abandoned_cart", "cart_abandoned"].includes(v)) return "abandoned";
  if (["payment_failed", "failed", "failed_payment", "declined"].includes(v)) return "payment_failed";
  if (["completed", "paid", "complete", "fulfilled", "order_completed"].includes(v)) return "completed";
  return v || "completed";
}
