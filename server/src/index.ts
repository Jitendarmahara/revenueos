import express from "express";
import cors from "cors";
import { createServer } from "http";
import { prisma } from "./db.js";
import { seed } from "./seed.js";
import { leadsRouter } from "./routes/leads.js";
import { prepRouter } from "./routes/prep.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { callsRouter } from "./routes/calls.js";
import { metricsRouter } from "./routes/metrics.js";
import { streamRouter } from "./routes/stream.js";
import { aircallRouter } from "./routes/aircall.js";
import { attachCallSocket } from "./ws/callSocket.js";
import { attachLiveAudioSocket } from "./ws/liveAudioSocket.js";
import { ensureTopics } from "./services/kafka.js";
import { startOutboxRelay } from "./services/outbox.js";
import { startLeadWorker } from "./consumers/leadWorker.js";
import { startLeadSource } from "./ingest/source.js";

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true }));
// Sandbox mode => the UI hides dev tools that would inject non-sandbox data.
app.get("/config", (_req, res) => res.json({ sandbox: process.env.LEADS_SOURCE === "isfy" }));
app.use("/leads", leadsRouter);
app.use("/leads", prepRouter);
app.use("/webhooks", webhooksRouter);
app.use("/calls", callsRouter);
app.use("/metrics", metricsRouter);
app.use("/stream", streamRouter);
app.use("/aircall", aircallRouter);

const server = createServer(app);

attachCallSocket(server);
attachLiveAudioSocket(server);

// Seed demo data when the database is empty (e.g. a host with an ephemeral disk).
// In ISFY mode we pull real leads from their sandbox, so we never seed over them.
async function ensureSeeded() {
  if (process.env.LEADS_SOURCE === "isfy") return;
  try {
    const n = await prisma.lead.count();
    if (n === 0) {
      console.log("Empty database — seeding demo data…");
      await seed();
    }
  } catch (e) {
    console.error("seed-on-boot skipped:", e);
  }
}

// Bring the ingest pipeline online: topics -> outbox relay -> worker -> lead source.
async function startPipeline() {
  try {
    await ensureTopics();
    startOutboxRelay();
    await startLeadWorker();
    startLeadSource();
  } catch (e) {
    console.error("pipeline failed to start:", e);
  }
}

const PORT = Number(process.env.PORT ?? 4000);
ensureSeeded()
  .then(startPipeline)
  .finally(() => {
    server.listen(PORT, () => {
      console.log(`RevenueOS server on http://localhost:${PORT}`);
      const liveProvider =
        (process.env.LIVE_LLM ?? "groq").toLowerCase() !== "deepseek" && process.env.GROQ_API_KEY
          ? `Groq (${process.env.GROQ_MODEL ?? "qwen/qwen3.8-27b"})`
          : "DeepSeek (deepseek-chat)";
      console.log(`live copilot: ${liveProvider}`);
    });
  });
