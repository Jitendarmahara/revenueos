import { WS_BASE } from "./api";

// Live audio for the copilot. The Aircall call runs in a cross-origin iframe whose media we
// can't touch, so we capture the two sides at the browser: the customer from the tab's audio
// output (getDisplayMedia) and the closer from the mic (getUserMedia). Each side is downsampled
// to 16 kHz PCM16 and streamed to /ws/live-audio, which runs Deepgram and feeds the coach.
//
// Capture is grabbed ONCE per session (one share prompt at shift start, or on the first call)
// and kept alive; every later call just opens and closes its sockets against the shared stream,
// so the closer never sees the picker again until they reload. A reloadless, zero-prompt layer
// (a companion Chrome extension) can replace this without touching the call wiring.

// Inlined AudioWorklet: Float32 frames -> PCM16, posted back to the main thread.
const WORKLET = `
class PCM extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      const out = new Int16Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        const s = Math.max(-1, Math.min(1, ch[i]));
        out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.port.postMessage(out.buffer, [out.buffer]);
    }
    return true;
  }
}
registerProcessor('pcm', PCM);
`;

type Session = { ctx: AudioContext; customer: MediaStream; mic: MediaStream };
type Side = { ws: WebSocket; src: MediaStreamAudioSourceNode; node: AudioWorkletNode; sink: GainNode };

// One session capture, shared by every call; the per-call sockets live in `sides`.
let session: Session | null = null;
let sides: Side[] = [];
let streamingCallId: string | null = null; // the call `sides` are currently streaming
let onChange: (() => void) | null = null;

function notify() {
  onChange?.();
}

// Lets the UI reflect whether live coaching is armed.
export function onLiveAudioChange(cb: () => void) {
  onChange = cb;
}
export function liveAudioArmed(): boolean {
  return session !== null;
}

// Grab both audio sides once, keep them for the session. MUST run from a user gesture (the
// "Start live coach" click or a Call click) — the tab-share picker only opens from a gesture.
// A no-op if already armed, so calling it on every Call click is safe and silent.
export async function ensureLiveAudio(): Promise<void> {
  if (session) return;

  // Customer: the tab's own audio output. We ask for video too (some browsers won't show the
  // picker otherwise) and drop it, keeping only the audio.
  // preferCurrentTab: the customer's audio plays inside THIS tab (the embedded Aircall widget),
  // so offer this tab directly instead of a picker that hides the current tab.
  const disp = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: true,
    preferCurrentTab: true,
  } as MediaStreamConstraints & { preferCurrentTab: boolean });
  disp.getVideoTracks().forEach((t) => t.stop());
  if (disp.getAudioTracks().length === 0) {
    disp.getTracks().forEach((t) => t.stop());
    throw new Error('Pick the call tab and turn on "Share tab audio" so the coach can hear the customer.');
  }
  const customer = new MediaStream(disp.getAudioTracks());
  // Closer: the mic. The Aircall widget also uses it; a second reader is fine, and Chrome
  // remembers mic permission so this never prompts again after the first grant.
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true });

  const ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" })));

  session = { ctx, customer, mic };
  // If the closer ends the share from Chrome's bar, drop the session so the next call re-arms.
  customer.getAudioTracks()[0]?.addEventListener("ended", () => stopLiveAudioSession());
  notify();
}

// Open the sockets and start streaming for this call, using the shared capture. Idempotent per
// call id: calling it twice for the same call is a no-op, but a NEW call always re-attaches — even
// if the previous call never detached (a missed call_ended must not starve the next call of audio).
export function attachLiveAudio(callId: string): void {
  if (!session) return; // not armed
  if (sides.length) {
    if (streamingCallId === callId) return; // already streaming this exact call
    detachLiveAudio(); // stale streams from a call that never cleaned up — drop them and re-attach
  }
  streamingCallId = callId;
  const { ctx, customer, mic } = session;
  if (ctx.state === "suspended") ctx.resume().catch(() => {});

  for (const [stream, speaker] of [
    [customer, "customer"],
    [mic, "closer"],
  ] as const) {
    const ws = new WebSocket(`${WS_BASE}/ws/live-audio?callId=${encodeURIComponent(callId)}&speaker=${speaker}`);
    ws.binaryType = "arraybuffer";
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "pcm");
    node.port.onmessage = (e) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(e.data as ArrayBuffer);
    };
    // Pull the node through a muted sink so the graph runs without playing the audio back.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    src.connect(node).connect(sink).connect(ctx.destination);
    sides.push({ ws, src, node, sink });
  }
}

// End streaming for the call — but keep the shared capture alive for the next one.
export function detachLiveAudio(): void {
  for (const s of sides) {
    try {
      if (s.ws.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify({ type: "end" }));
      s.ws.close();
    } catch {
      /* gone */
    }
    try {
      s.node.port.onmessage = null;
      s.src.disconnect();
      s.node.disconnect();
      s.sink.disconnect();
    } catch {
      /* gone */
    }
  }
  sides = [];
  streamingCallId = null;
}

// Full teardown: stop the shared capture (e.g. the closer ended the share, or logout).
export function stopLiveAudioSession(): void {
  detachLiveAudio();
  if (session) {
    session.customer.getTracks().forEach((t) => t.stop());
    session.mic.getTracks().forEach((t) => t.stop());
    session.ctx.close().catch(() => {});
    session = null;
    notify();
  }
}
