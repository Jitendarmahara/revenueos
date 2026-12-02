import { WhisperTranscriber } from "./whisper.js";
import { DeepgramTranscriber } from "./deepgram.js";

// One diarized utterance from a call recording.
export interface Utterance {
  speaker: string; // "closer" | "customer"
  text: string;
  start: number; // seconds
  end: number;
}

export interface Transcription {
  language: string;
  utterances: Utterance[];
}

// Provider-agnostic, exactly like the LLM adapter. Deepgram when a key is set
// (production: real diarization from the audio), local faster-whisper otherwise
// (offline, zero-key — the demo runs with nothing to configure).
export interface Transcriber {
  name: string;
  transcribe(audioPath: string, manifestPath?: string): Promise<Transcription>;
}

let _t: Transcriber | null = null;
export function getTranscriber(): Transcriber {
  if (!_t) _t = process.env.DEEPGRAM_API_KEY ? new DeepgramTranscriber() : new WhisperTranscriber();
  return _t;
}
