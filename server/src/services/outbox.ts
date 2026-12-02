import { prisma } from "../db.js";
import { getProducer, TOPICS } from "./kafka.js";

const BATCH = 100;
const INTERVAL_MS = 1000;

let running = false;
let timer: NodeJS.Timeout | null = null;

// Poll pending outbox rows, publish to Kafka, mark sent. At-least-once:
// a crash after publish but before marking sent re-publishes — consumers are
// idempotent (upsert by orderId), so that is safe.
async function drainOnce(): Promise<number> {
  const rows = await prisma.outbox.findMany({
    where: { status: "pending" },
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });
  if (rows.length === 0) return 0;

  const producer = await getProducer();
  for (const row of rows) {
    try {
      await producer.send({
        topic: TOPICS.orders,
        messages: [{ key: row.aggregateId, value: row.payload }],
      });
      await prisma.outbox.update({
        where: { id: row.id },
        data: { status: "sent", sentAt: new Date() },
      });
    } catch (e) {
      await prisma.outbox.update({
        where: { id: row.id },
        data: { attempts: { increment: 1 } },
      });
      console.error("[outbox] publish failed for", row.id, e);
    }
  }
  return rows.length;
}

export function startOutboxRelay(): void {
  if (timer) return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      let n: number;
      do {
        n = await drainOnce();
      } while (n === BATCH); // keep draining while backlogged
    } catch (e) {
      console.error("[outbox] relay error", e);
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, INTERVAL_MS);
  console.log("[outbox] relay started");
}

export function stopOutboxRelay(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
