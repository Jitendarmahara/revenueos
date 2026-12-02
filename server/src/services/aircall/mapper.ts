import type { AircallTranscription } from "./types.js";

export interface NormalizedTurn {
  role: "closer" | "customer";
  text: string;
  ts: number;
}

export interface NormalizedTranscript {
  language: string;
  turns: NormalizedTurn[];
  closerTurns: number;
  customerTurns: number;
}

// Aircall participant_type: internal = our closer, external = the customer.
export function mapTranscription(tr: AircallTranscription | null): NormalizedTranscript {
  const content = tr?.content;
  const utts = content?.utterances ?? [];
  const turns: NormalizedTurn[] = [];
  for (const u of utts) {
    const text = (u.text ?? "").trim();
    if (!text) continue;
    const role: NormalizedTurn["role"] = u.participant_type === "internal" ? "closer" : "customer";
    turns.push({ role, text, ts: Math.round((u.start_time ?? 0) * 1000) });
  }
  return {
    language: content?.language ?? "en",
    turns,
    closerTurns: turns.filter((t) => t.role === "closer").length,
    customerTurns: turns.filter((t) => t.role === "customer").length,
  };
}

// "role: text" lines for the LLM prompt.
export function transcriptToText(t: NormalizedTranscript): string {
  return t.turns.map((u) => `${u.role}: ${u.text}`).join("\n");
}

export type TranscriptKind = "reviewable" | "empty" | "voicemail" | "one_sided";

export function classifyTranscript(t: NormalizedTranscript): TranscriptKind {
  if (t.turns.length === 0) return "empty";
  if (t.closerTurns === 0 && t.customerTurns > 0) return "voicemail"; // customer left a message, no closer
  if (t.closerTurns === 0 || t.customerTurns === 0) return "one_sided";
  return "reviewable";
}
