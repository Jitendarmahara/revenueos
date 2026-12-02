import { DeepgramTranscriber } from "./deepgram.js";

export interface Utterance {
  speaker: string;
  text: string;
  start: number;
  end: number;
}

export interface Transcription {
  language: string;
  utterances: Utterance[];
}

export interface Transcriber {
  name: string;
  transcribe(audioPath: string, manifestPath?: string): Promise<Transcription>;
}

let _t: Transcriber | null = null;
export function getTranscriber(): Transcriber {
  if (!_t) _t = new DeepgramTranscriber();
  return _t;
}
