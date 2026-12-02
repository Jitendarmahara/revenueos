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
type Item = { title: string; qty: number; price: number };

export function attachCallSocket(server: Server) {
  const wss = new WebSocketServer({ server, path: "/ws/call" });

  wss.on("connection", async (ws, req) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const leadId = url.searchParams.get("leadId");
    if (!leadId) return ws.close();
    const direction = url.searchParams.get("direction") === "inbound" ? "inbound" : "outbound";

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
    const items: Item[] = safeItems(lead.order.items);
    const orderStatus = lead.order.status;
    const orderTotal = lead.order.total;

    await ensureLiveCloser();
    // A live call keeps its own record — never reuse an Aircall call on the same lead,
    // or the demo would overwrite that review and misattribute the closer.
    const call =
      (await prisma.call.findFirst({ where: { leadId, source: "live" }, orderBy: { startedAt: "desc" } })) ??
      (await prisma.call.create({ data: { leadId, closerId: "demo-closer", source: "live", direction } }));
    await prisma.lead.update({ where: { id: leadId }, data: { status: "in_call" } });
    emit("call.update", { leadId, status: "in_call" });

    const transcript: Line[] = [];
    const nudges: NudgeLog[] = [];

    safeSend({ type: "ready", playbookSize: playbook.length, direction });

    // Outbound/inbound both get a suggested opening line the moment the call connects.
    void streamNudge("opening");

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

        // React to a finished customer utterance (any real content, not just long ones).
        if (msg.final && msg.role === "customer" && /[a-z0-9]/i.test(line.text) && line.text.trim().length >= 2) {
          const hit = matchPlaybook(line.text, playbook);
          if (hit) {
            const n: NudgeLog = { source: "playbook", trigger: hit.trigger, text: hit.rebuttal, ts: Date.now() };
            nudges.push(n);
            safeSend({ type: "nudge", ...n });
          }
          await streamNudge("reply", line.text);
        }
      } else if (msg.type === "end") {
        await persist();
        safeSend({ type: "ended" });
        ws.close();
      }
    });

    ws.on("close", persist);

    // Produces one copilot line. The model decides; it may answer NONE to stay silent
    // (call wrapping up / nothing useful to add) — then we show no nudge at all. We
    // buffer the reply before showing it, so the previous line stays until a real new
    // one is ready and a NONE never flashes on screen.
    async function streamNudge(mode: "opening" | "reply", lastCustomer?: string) {
      const recent = transcript.slice(-6).map((t) => `${t.role}: ${t.text}`).join("\n");
      const { system, user } = nudgeMessages({
        mode,
        direction,
        customerName,
        type,
        orderStatus,
        orderTotal,
        items,
        playbook,
        upsell,
        recentTranscript: recent,
        lastCustomer,
      });

      let full = "";
      let settled = false;
      const consume = (async () => {
        for await (const d of getLLM().stream({
          system,
          messages: [{ role: "user", content: user }],
          model: MODELS.fast,
          temperature: 0.7,
          maxTokens: 70,
        })) {
          if (settled) break;
          full += d;
        }
      })();
      try {
        await Promise.race([
          consume,
          new Promise((_, rej) => setTimeout(() => rej(new Error("nudge timeout")), 9000)),
        ]);
      } catch {
        /* timeout or stream error -> handled below */
      }
      settled = true;

      // Drop any stray bracketed placeholder a model may emit (e.g. "[your name]").
      full = full.replace(/\s*\[[^\]]*\]\s*/g, " ").replace(/\s{2,}/g, " ").replace(/\s+([,.!?;:—-])/g, "$1").trim();

      // The model chose silence — show nothing (opening always needs a line, so fall back).
      const isNone = full.toUpperCase().replace(/[^A-Z]/g, "") === "NONE" || !full;
      if (isNone) {
        if (mode === "opening") full = fallbackLine("opening");
        else return safeSend({ type: "nudge_none" });
      }

      const id = Math.random().toString(36).slice(2);
      safeSend({ type: "nudge_start", id });
      safeSend({ type: "nudge_done", id, text: full });
      nudges.push({ source: "llm", text: full, ts: Date.now() });
    }

    function fallbackLine(mode: "opening" | "reply"): string {
      if (mode === "opening") {
        const first = Array.isArray(prep.talkingTrack) ? prep.talkingTrack[0] : null;
        if (first) return String(first);
        return direction === "outbound"
          ? `Hi ${customerName}, it's about your recent ${orderStatus.replace("_", " ")} order — is now an okay moment?`
          : `Thanks for calling, ${customerName} — how can I help today?`;
      }
      return "Tell me a bit more about that — what's the main thing on your mind?";
    }

    function safeSend(obj: unknown) {
      try {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
      } catch {
        /* socket gone */
      }
    }

    let saved = false;
    async function persist() {
      if (saved) return;
      saved = true;
      await prisma.call
        .update({
          where: { id: call.id },
          data: { transcript: JSON.stringify(transcript), nudges: JSON.stringify(nudges), direction },
        })
        .catch(() => {});
    }
  });

  console.log("WebSocket copilot attached at /ws/call");
}

function safeItems(s: string | null): Item[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
