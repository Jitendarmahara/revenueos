import { readFile } from "node:fs/promises";
import type { Transcriber, Transcription, Utterance } from "./index.js";

// Deepgram backend (production). Sends the recording to Deepgram with diarization
// on; speakers are labeled from the audio itself, so no manifest is needed. The
// first speaker to talk on an outbound call is the closer.
export class DeepgramTranscriber implements Transcriber {
  name = "deepgram";

  async transcribe(audioPath: string): Promise<Transcription> {
    const key = process.env.DEEPGRAM_API_KEY!;
    const audio = await readFile(audioPath);
    const url =
      "https://api.deepgram.com/v1/listen?model=nova-2&diarize=true&punctuate=true&utterances=true&smart_format=true";

    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "audio/mpeg" },
      body: audio,
    });
    if (!res.ok) throw new Error(`deepgram ${res.status}: ${await res.text()}`);
    const data: any = await res.json();

    const raw: any[] = data?.results?.utterances ?? [];
    const roleFor = new Map<number, string>(); // deepgram speaker index -> role, by first appearance
    const utterances: Utterance[] = raw.map((u) => {
      if (!roleFor.has(u.speaker)) roleFor.set(u.speaker, roleFor.size === 0 ? "closer" : "customer");
      return {
        speaker: roleFor.get(u.speaker)!,
        text: String(u.transcript ?? "").trim(),
        start: Number(u.start ?? 0),
        end: Number(u.end ?? 0),
      };
    });

    const language =
      data?.results?.channels?.[0]?.detected_language ?? data?.metadata?.language ?? "en";
    return { language, utterances };
  }
}
