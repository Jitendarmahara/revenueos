import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import { feedUtterance, flushTurn, hasLiveSession } from "../services/aircall/liveCoach.js";

// Live transcription bridge. The Aircall widget runs the call inside a cross-origin iframe we
// can't read, so the page captures the two audio sides itself — the customer from the tab's
// output, the closer from the mic — and streams raw PCM16 here. Each side opens its own socket;
// we hold one Deepgram live stream per side and forward each finished phrase into the coach
// session already open for this call, so suggestions stream mid-call without Aircall realtime.
const DG_URL =
  "wss://api.deepgram.com/v1/listen?model=nova-2&encoding=linear16&sample_rate=16000&channels=1" +
  "&language=en&punctuate=true&smart_format=true&interim_results=true&endpointing=200" +
  "&vad_events=true&utterance_end_ms=1000";

export function attachLiveAudioSocket(server: Server) {
  // noServer + path-routed upgrade so this shares the HTTP server with the other socket
  // server without either aborting the other's handshakes.
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (new URL(req.url ?? "", "http://localhost").pathname !== "/ws/live-audio") return;
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", async (client, req) => {
    const url = new URL(req.url ?? "", "http://localhost");
    const callId = String(url.searchParams.get("callId") ?? "").trim();
    const role = url.searchParams.get("speaker") === "closer" ? "closer" : "customer";
    const key = process.env.DEEPGRAM_API_KEY;

    if (!key) {
      console.error("[liveAudio] DEEPGRAM_API_KEY not set — live transcription unavailable");
      return client.close(1011, "transcription not configured");
    }
    if (!callId) return client.close(1008, "missing callId");

    // The browser can open the audio socket a touch before the bind round-trip finishes, so
    // wait briefly for the coach session to exist rather than rejecting the race.
    for (let waited = 0; !hasLiveSession(callId) && waited < 4000; waited += 150) {
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!hasLiveSession(callId)) {
      console.log(`[liveAudio] ${role} rejected — no coach session for call ${callId}`);
      return client.close(1008, "no active coach for this call");
    }

    console.log(`[liveAudio] ${role} stream open for call ${callId}`);
    const dg = new WebSocket(DG_URL, { headers: { Authorization: `Token ${key}` } });
    const backlog: Buffer[] = [];

    dg.on("open", () => {
      for (const b of backlog) dg.send(b);
      backlog.length = 0;
    });
    dg.on("message", (raw) => {
      let m: any;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      // A ~1s gap after the last word: the speaker has really stopped — flush a held turn now.
      if (m.type === "UtteranceEnd") {
        flushTurn(callId, role);
        return;
      }
      if (m.type !== "Results") return;
      const text = String(m.channel?.alternatives?.[0]?.transcript ?? "").trim();
      // speech_final: Deepgram decided the speaker finished a phrase — coach on the full line.
      if (text && m.speech_final) {
        console.log(`[liveAudio] ${role}: ${text}`);
        feedUtterance(callId, role, text);
      }
    });
    dg.on("error", (e) => console.error(`[liveAudio] deepgram ${role} error:`, (e as any)?.message ?? e));
    dg.on("close", () => {
      try {
        client.close();
      } catch {
        /* already gone */
      }
    });

    // Keep the Deepgram stream alive through brief silences (it drops an idle socket at ~10s).
    const keepAlive = setInterval(() => {
      if (dg.readyState === WebSocket.OPEN) dg.send(JSON.stringify({ type: "KeepAlive" }));
    }, 7000);

    client.on("message", (data, isBinary) => {
      if (isBinary) {
        const buf = data as Buffer;
        if (dg.readyState === WebSocket.OPEN) dg.send(buf);
        else backlog.push(buf);
        return;
      }
      // Any text frame is a control message (e.g. {type:"end"}) — flush and close.
      try {
        if (JSON.parse(data.toString())?.type === "end") closeDeepgram();
      } catch {
        /* ignore */
      }
    });

    client.on("close", teardown);
    client.on("error", teardown);

    function closeDeepgram() {
      try {
        if (dg.readyState === WebSocket.OPEN) {
          dg.send(JSON.stringify({ type: "CloseStream" }));
          dg.close();
        }
      } catch {
        /* already gone */
      }
    }
    function teardown() {
      clearInterval(keepAlive);
      closeDeepgram();
    }
  });

  console.log("Live-audio transcription bridge attached at /ws/live-audio");
}
