import { Kafka, logLevel, type Producer } from "kafkajs";

const brokers = (process.env.KAFKA_BROKERS ?? "localhost:29092").split(",");

export const TOPICS = {
  orders: "orders", // order.created events from the outbox relay
} as const;

export const kafka = new Kafka({
  clientId: "revenueos",
  brokers,
  logLevel: logLevel.NOTHING,
  retry: { retries: 8 },
});

let _producer: Producer | null = null;
export async function getProducer(): Promise<Producer> {
  if (!_producer) {
    _producer = kafka.producer({ allowAutoTopicCreation: true });
    await _producer.connect();
  }
  return _producer;
}

// Create topics up front so first produce/consume is deterministic.
export async function ensureTopics(): Promise<void> {
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = await admin.listTopics();
    const toCreate = Object.values(TOPICS)
      .filter((t) => !existing.includes(t))
      .map((topic) => ({ topic, numPartitions: 3, replicationFactor: 1 }));
    if (toCreate.length) await admin.createTopics({ topics: toCreate });
  } finally {
    await admin.disconnect();
  }
}

export async function disconnectKafka(): Promise<void> {
  if (_producer) await _producer.disconnect();
}
