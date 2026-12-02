import { DeepSeekLLM } from "./deepseek.js";

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompleteOpts {
  system?: string;
  messages: LLMMessage[];
  model?: string; // provider model id; omit to use the adapter default
  temperature?: number;
  maxTokens?: number;
  json?: boolean; // ask for a JSON object response
}

// Provider-agnostic interface. Swap DeepSeek for another provider here, one line.
export interface LLM {
  complete(opts: CompleteOpts): Promise<string>;
  stream(opts: CompleteOpts): AsyncIterable<string>;
}

let _llm: LLM | null = null;
export function getLLM(): LLM {
  if (!_llm) _llm = new DeepSeekLLM();
  return _llm;
}

// DeepSeek model ids, named by latency budget.
export const MODELS = {
  fast: "deepseek-chat", // live nudges, prep
  reasoning: "deepseek-reasoner", // post-call QA (slow, thorough)
} as const;
