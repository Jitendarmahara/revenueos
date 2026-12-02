import { kafka, TOPICS } from "../services/kafka.js";
import { prisma } from "../db.js";
import { classifyOrder } from "../services/classify.js";
import { scoreLead } from "../services/scoring.js";
import { generatePrepForLead } from "../services/prep.js";
import { emit } from "../services/events.js";

// Consumer group: run N instances (worker 1/2/3 in the diagram) and Kafka
// splits the 3 partitions across them. Here one process joins the group.
export async function startLeadWorker(): Promise<void> {
  const consumer = kafka.consumer({ groupId: "lead-workers" });
  await consumer.connect();
  await consumer.subscribe({ topic: TOPICS.orders, fromBeginning: false });

  await consumer.run({
    eachMessage: async ({ message }) => {
      const { orderId } = JSON.parse(message.value?.toString() ?? "{}");
      if (!orderId) return;
      await processOrder(orderId);
    },
  });

  console.log("[worker] lead-workers consuming", TOPICS.orders);
}

// Idempotent: upsert by orderId, so a redelivered event updates the same lead.
async function processOrder(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { customer: true },
  });
  if (!order) return;

  // 1. classify. Prior purchases = what we've seen in our own DB PLUS what the
  // source reported about this customer's history (sandbox customers are new to us).
  const ownOrders = await prisma.order.count({
    where: { customerId: order.customerId },
  });
  const priorOrders = ownOrders + order.customer.pastOrders;
  const type = classifyOrder({ status: order.status, total: order.total, priorOrders });

  // 2. score / rank
  const score = scoreLead({ type, total: order.total, createdAt: order.createdAt });

  // 3. save the lead (upsert = idempotent on redelivery)
  const lead = await prisma.lead.upsert({
    where: { orderId: order.id },
    create: { orderId: order.id, type, score },
    update: { type, score },
  });

  emit("lead.new", {
    leadId: lead.id,
    type,
    score,
    customer: order.customer.name,
  });

  // 4. kick off AI prep so the call is instant later (best-effort, off the hot path)
  generatePrepForLead(lead.id).catch((e) =>
    console.error("[worker] prep failed for", lead.id, e?.message ?? e)
  );
}
