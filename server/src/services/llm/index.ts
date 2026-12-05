import { OpenAICompatLLM } from "./openaiCompat.js";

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

// Provider-agnostic interface. Swap or add a provider in one place below.
export interface LLM {
  complete(opts: CompleteOpts): Promise<string>;
  stream(opts: CompleteOpts): AsyncIterable<string>;
}

// DeepSeek: default for prep and post-call analysis.
let _llm: LLM | null = null;
export function getLLM(): LLM {
  if (!_llm)
    _llm = new OpenAICompatLLM({
      label: "DeepSeek",
      base: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
      keyEnv: "DEEPSEEK_API_KEY",
      defaultModel: "deepseek-chat",
    });
  return _llm;
}

// The live copilot needs the lowest possible first-token time. Groq (if configured) serves the
// short whisper lines in a fraction of DeepSeek's latency; fall back to DeepSeek with no key.
let _fast: LLM | null = null;
export function fastLLM(): { llm: LLM; model: string } {
  // LIVE_LLM=deepseek forces the reliable DeepSeek path (slower first token, no dropped streams);
  // otherwise use Groq when its key is set (lowest latency).
  const useGroq = (process.env.LIVE_LLM ?? "groq").toLowerCase() !== "deepseek" && !!process.env.GROQ_API_KEY;
  if (useGroq) {
    if (!_fast)
      _fast = new OpenAICompatLLM({
        label: "Groq",
        base: "https://api.groq.com/openai/v1",
        keyEnv: "GROQ_API_KEY",
        defaultModel: "qwen/qwen3.8-27b",
        extraBody: { reasoning_effort: "none" }, // skip the thinking phase -> ~200ms first token
      });
    return { llm: _fast, model: process.env.GROQ_MODEL ?? "qwen/qwen3.8-27b" };
  }
  return { llm: getLLM(), model: MODELS.fast };
}

// Model ids by latency budget (DeepSeek).
export const MODELS = {
  fast: "deepseek-chat", // prep, and the live fallback when Groq isn't configured
  reasoning: "deepseek-reasoner", // post-call QA (slow, thorough)
} as const;
