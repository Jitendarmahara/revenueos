import type { LLM, CompleteOpts } from "./index.js";

const BASE = process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com";
const DEFAULT_MODEL = "deepseek-chat";

// Retry transient network throws (not HTTP errors) — cloud calls can blip under a burst.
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

// DeepSeek speaks the OpenAI chat-completions dialect.
export class DeepSeekLLM implements LLM {
  private get key(): string {
    const k = process.env.DEEPSEEK_API_KEY;
    if (!k) throw new Error("DEEPSEEK_API_KEY not set");
    return k;
  }

  private body(opts: CompleteOpts, stream: boolean) {
    const messages = opts.system
      ? [{ role: "system", content: opts.system }, ...opts.messages]
      : opts.messages;
    return {
      model: opts.model ?? DEFAULT_MODEL,
      messages,
      temperature: opts.temperature ?? 0.4,
      max_tokens: opts.maxTokens ?? 800,
      stream,
      ...(opts.json ? { response_format: { type: "json_object" } } : {}),
    };
  }

  private headers() {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.key}`,
    };
  }

  async complete(opts: CompleteOpts): Promise<string> {
    const r = await postJson(`${BASE}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(this.body(opts, false)),
    });
    if (!r.ok) throw new Error(`DeepSeek ${r.status}: ${await r.text()}`);
    const data = (await r.json()) as any;
    return data.choices?.[0]?.message?.content ?? "";
  }

  async *stream(opts: CompleteOpts): AsyncIterable<string> {
    const r = await postJson(`${BASE}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(this.body(opts, true)),
    });
    if (!r.ok || !r.body) throw new Error(`DeepSeek ${r.status}: ${await r.text()}`);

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
          const j = JSON.parse(payload);
          const delta = j.choices?.[0]?.delta?.content;
          if (delta) yield delta as string;
        } catch {
          // ignore keep-alive / partial
        }
      }
    }
  }
}
