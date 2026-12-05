import type { LLM, CompleteOpts } from "./index.js";

// A chat client for any OpenAI-dialect endpoint (DeepSeek, Groq, …). One place for the request
// shape and SSE streaming; each provider is just a base URL, key and default model.
export type ProviderConfig = {
  label: string;
  base: string; // e.g. https://api.groq.com/openai/v1
  keyEnv: string; // name of the env var holding the API key
  defaultModel: string;
  extraBody?: Record<string, unknown>; // provider-specific params (e.g. reasoning_effort)
};

async function postJson(url: string, init: RequestInit, tries = 3): Promise<Response> {
  let err: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      err = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw err;
}

export class OpenAICompatLLM implements LLM {
  constructor(private cfg: ProviderConfig) {}

  private get key(): string {
    const k = process.env[this.cfg.keyEnv];
    if (!k) throw new Error(`${this.cfg.keyEnv} not set`);
    return k;
  }

  private body(opts: CompleteOpts, stream: boolean) {
    const messages = opts.system
      ? [{ role: "system", content: opts.system }, ...opts.messages]
      : opts.messages;
    return {
      model: opts.model ?? this.cfg.defaultModel,
      messages,
      temperature: opts.temperature ?? 0.4,
      max_tokens: opts.maxTokens ?? 800,
      stream,
      ...(opts.json ? { response_format: { type: "json_object" } } : {}),
      ...(this.cfg.extraBody ?? {}),
    };
  }

  private headers() {
    return { "Content-Type": "application/json", Authorization: `Bearer ${this.key}` };
  }

  async complete(opts: CompleteOpts): Promise<string> {
    const r = await postJson(`${this.cfg.base}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(this.body(opts, false)),
    });
    if (!r.ok) throw new Error(`${this.cfg.label} ${r.status}: ${await r.text()}`);
    const data = (await r.json()) as any;
    return data.choices?.[0]?.message?.content ?? "";
  }

  async *stream(opts: CompleteOpts): AsyncIterable<string> {
    const r = await postJson(`${this.cfg.base}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(this.body(opts, true)),
    });
    if (!r.ok || !r.body) throw new Error(`${this.cfg.label} ${r.status}: ${await r.text()}`);

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith("data:")) continue;
        const payload = t.slice(5).trim();
        if (payload === "[DONE]") return;
        try {
          const delta = JSON.parse(payload).choices?.[0]?.delta?.content;
          if (delta) yield delta as string;
        } catch {
          // keep-alive / partial line
        }
      }
    }
  }
}
