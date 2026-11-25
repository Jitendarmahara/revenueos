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
import { attachCallSocket } from "./ws/callSocket.js";

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true }));
app.use("/leads", leadsRouter);
app.use("/leads", prepRouter);
app.use("/webhooks", webhooksRouter);
app.use("/calls", callsRouter);
app.use("/metrics", metricsRouter);
app.use("/stream", streamRouter);

const server = createServer(app);

attachCallSocket(server);

// Seed demo data when the database is empty (e.g. a host with an ephemeral disk).
async function ensureSeeded() {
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

const PORT = Number(process.env.PORT ?? 4000);
ensureSeeded().finally(() => {
  server.listen(PORT, () => {
    console.log(`RevenueOS server on http://localhost:${PORT}`);
  });
});
