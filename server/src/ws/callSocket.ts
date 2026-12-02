import { WebSocketServer } from "ws";
import type { Server } from "http";
import { prisma } from "../db.js";
import { getLLM, MODELS } from "../services/llm/index.js";
import { nudgeMessages } from "../services/prompts.js";
import { matchPlaybook, type Objection } from "../services/nudge.js";
import { emit } from "../services/events.js";
import { ensureLiveCloser } from "../services/closers.js";
import type { LeadType } from "../services/scoring.js";

type Line = { role: "customer" | "closer"; text: string; ts: number };
type NudgeLog = { source: "playbook" | "llm"; trigger?: string; text: string; ts: number };

export function attachCallSocket(server: Server) {
  const wss = new WebSocketServer({ server, path: "/ws/call" });

  wss.on("connection", async (ws, req) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const leadId = url.searchParams.get("leadId");
    if (!leadId) return ws.close();

    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      include: {
        order: { include: { customer: true } },
        calls: { orderBy: { startedAt: "desc" }, take: 1 },
      },
    });
    if (!lead) return ws.close();

    const playbook: Objection[] = JSON.parse(lead.playbook ?? "[]");
    const prep = lead.prep ? JSON.parse(lead.prep) : {};
    const upsell: string = prep.upsell ?? "";
    const customerName = lead.order.customer.name;
    const type = lead.type as LeadType;

    // Ensure a Call record and mark the lead in-call.
    await ensureLiveCloser();
    const call =
      lead.calls[0] ??
      (await prisma.call.create({ data: { leadId, closerId: "demo-closer", source: "live" } }));
    await prisma.lead.update({ where: { id: leadId }, data: { status: "in_call" } });
    emit("call.update", { leadId, status: "in_call" });

    const transcript: Line[] = [];
    const nudges: NudgeLog[] = [];

    ws.send(JSON.stringify({ type: "ready", playbookSize: playbook.length }));

    ws.on("message", async (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (msg.type === "transcript") {
        const line: Line = { role: msg.role, text: String(msg.text ?? ""), ts: Date.now() };
        transcript.push(line);

        // Only react to a finished customer utterance.
        if (msg.final && msg.role === "customer" && line.text.trim().split(/\s+/).length >= 2) {
          // 1) INSTANT: local playbook match
          const hit = matchPlaybook(line.text, playbook);
          if (hit) {
            const n: NudgeLog = { source: "playbook", trigger: hit.trigger, text: hit.rebuttal, ts: Date.now() };
            nudges.push(n);
            ws.send(JSON.stringify({ type: "nudge", ...n }));
          }

          // 2) REFINE: streamed LLM nudge that answers THIS customer line.
          const recent = transcript.slice(-6).map((t) => `${t.role}: ${t.text}`).join("\n");
          const { system, user } = nudgeMessages({
            customerName,
            type,
            playbook,
            upsell,
            recentTranscript: recent,
            lastCustomer: line.text,
          });
          const id = Math.random().toString(36).slice(2);
          ws.send(JSON.stringify({ type: "nudge_start", id }));
          let full = "";
          try {
            for await (const d of getLLM().stream({
              system,
              messages: [{ role: "user", content: user }],
              model: MODELS.fast,
              temperature: 0.6,
              maxTokens: 60,
            })) {
              full += d;
              ws.send(JSON.stringify({ type: "nudge_delta", id, text: d }));
            }
          } catch {
            /* ignore stream errors in demo */
          }
          ws.send(JSON.stringify({ type: "nudge_done", id, text: full }));
          if (full.trim()) nudges.push({ source: "llm", text: full.trim(), ts: Date.now() });
        }
      } else if (msg.type === "end") {
        await persist();
        ws.send(JSON.stringify({ type: "ended" }));
        ws.close();
      }
    });

    ws.on("close", persist);

    let saved = false;
    async function persist() {
      if (saved) return;
      saved = true;
      await prisma.call
        .update({
          where: { id: call.id },
          data: { transcript: JSON.stringify(transcript), nudges: JSON.stringify(nudges) },
        })
        .catch(() => {});
    }
  });

  console.log("WebSocket copilot attached at /ws/call");
}
