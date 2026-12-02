import { readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Transcription } from "./transcription/index.js";

// Where the bundled sample call recordings live (mp3 + manifest per call). These
// stand in for Aircall recordings until ISFY provisions real audio/keys.
export function recordingsDir(): string {
  return process.env.RECORDINGS_DIR ?? path.resolve(process.cwd(), "../tools/stt/recordings");
}

export interface SampleInfo {
  slug: string;
  scenario: string;
  duration: number;
}

export async function listSamples(): Promise<SampleInfo[]> {
  const dir = recordingsDir();
  if (!existsSync(dir)) return [];
  const files = await readdir(dir);
  const out: SampleInfo[] = [];
  for (const f of files) {
    const m = f.match(/^call_(.+)\.manifest\.json$/);
    if (!m) continue;
    try {
      const data = JSON.parse(await readFile(path.join(dir, f), "utf8"));
      out.push({ slug: m[1], scenario: data.scenario ?? "", duration: data.duration ?? 0 });
    } catch {
      /* skip unreadable manifest */
    }
  }
  return out;
}

export function resolveSample(slug: string): { audio: string; manifest: string } {
  const dir = recordingsDir();
  const audio = path.join(dir, `call_${slug}.mp3`);
  const manifest = path.join(dir, `call_${slug}.manifest.json`);
  if (!existsSync(audio)) throw new Error(`sample recording not found: ${slug}`);
  return { audio, manifest: existsSync(manifest) ? manifest : "" };
}

// The order amount a sample call is actually about — so QA grades the call on its
// own numbers, not the (possibly different) lead it was auto-matched to. 0 = unknown.
export async function sampleOrderTotal(manifestPath: string): Promise<number> {
  if (!manifestPath || !existsSync(manifestPath)) return 0;
  try {
    return Number(JSON.parse(await readFile(manifestPath, "utf8")).order_total_cents ?? 0);
  } catch {
    return 0;
  }
}

// First transcription of a sample is real STT; we cache it next to the audio so
// repeat demos are instant (and survive a read-only deploy FS, which just re-runs STT).
export async function readCachedTranscription(slug: string): Promise<Transcription | null> {
  const p = path.join(recordingsDir(), `call_${slug}.transcript.json`);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(await readFile(p, "utf8")) as Transcription;
  } catch {
    return null;
  }
}

export async function writeCachedTranscription(slug: string, tr: Transcription): Promise<void> {
  try {
    await writeFile(
      path.join(recordingsDir(), `call_${slug}.transcript.json`),
      JSON.stringify(tr, null, 2)
    );
  } catch {
    /* read-only FS — fine, we just re-transcribe next time */
  }
}

// Auto-pick the sample that best fits a lead, so the demo flows from the queue
// straight into a relevant recording. An explicit slug from the client wins.
export function pickSlugForLead(lead: { type: string; order: { status: string } }): string {
  if (lead.type === "high_ticket") return "high_ticket";
  if (lead.order.status === "payment_failed") return "recovery_payment_failed";
  if (lead.order.status === "abandoned") return "recovery_abandoned";
  return "recovery_abandoned";
}
