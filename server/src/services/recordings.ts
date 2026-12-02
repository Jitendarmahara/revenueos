import { readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Transcription } from "./transcription/index.js";

export function recordingsDir(): string {
  return process.env.RECORDINGS_DIR ?? path.resolve(process.cwd(), "recordings");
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

export async function sampleOrderTotal(manifestPath: string): Promise<number> {
  if (!manifestPath || !existsSync(manifestPath)) return 0;
  try {
    return Number(JSON.parse(await readFile(manifestPath, "utf8")).order_total_cents ?? 0);
  } catch {
    return 0;
  }
}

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

export function pickSlugForLead(lead: { type: string; order: { status: string } }): string {
  if (lead.type === "high_ticket") return "high_ticket";
  if (lead.order.status === "payment_failed") return "recovery_payment_failed";
  if (lead.order.status === "abandoned") return "recovery_abandoned";
  return "recovery_abandoned";
}
