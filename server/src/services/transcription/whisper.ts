import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { Transcriber, Transcription } from "./index.js";

const run = promisify(execFile);

// Offline faster-whisper backend. Shells out to the Python helper (its own venv),
// which decodes with ffmpeg and returns diarized utterances as JSON. Zero keys,
// nothing to configure — the local demo path.
export class WhisperTranscriber implements Transcriber {
  name = "whisper-local";

  async transcribe(audioPath: string, manifestPath?: string): Promise<Transcription> {
    const py = process.env.WHISPER_PYTHON ?? path.resolve(process.cwd(), "../tools/stt/venv/bin/python");
    const script = process.env.WHISPER_SCRIPT ?? path.resolve(process.cwd(), "../tools/stt/transcribe.py");
    const args = [script, audioPath];
    if (manifestPath) args.push(manifestPath);

    const { stdout } = await run(py, args, { maxBuffer: 16 * 1024 * 1024 });
    return JSON.parse(stdout) as Transcription;
  }
}
