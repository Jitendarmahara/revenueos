import { aircallConfig } from "./config.js";
import type { AircallCall, AircallTranscription } from "./types.js";

export class AircallError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryable: boolean
  ) {
    super(message);
    this.name = "AircallError";
  }
}

const TIMEOUT_MS = 15000;
const MAX_RETRIES = 2; // on retryable errors (5xx / 429 / network)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function once<T>(path: string): Promise<{ status: number; data: T | null }> {
  const { baseUrl, authHeader } = aircallConfig();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: authHeader ? { Authorization: authHeader } : {},
      signal: ctrl.signal,
    });
    if (res.status === 404) return { status: 404, data: null };
    if (!res.ok) {
      const retryable = res.status >= 500 || res.status === 429;
      throw new AircallError(res.status, `Aircall ${path} -> ${res.status}`, retryable);
    }
    return { status: res.status, data: (await res.json()) as T };
  } catch (e: any) {
    if (e instanceof AircallError) throw e;
    // network error / timeout / abort -> retryable
    throw new AircallError(0, `Aircall ${path} failed: ${e?.message ?? e}`, true);
  } finally {
    clearTimeout(timer);
  }
}

// Retries retryable failures with backoff before giving up.
async function get<T>(path: string): Promise<{ status: number; data: T | null }> {
  let last: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await once<T>(path);
    } catch (e) {
      last = e;
      if (e instanceof AircallError && e.retryable && attempt < MAX_RETRIES) {
        await sleep(300 * (attempt + 1));
        continue;
      }
      throw e;
    }
  }
  throw last;
}

// Most recent calls only — never page through the whole account.
export async function listCalls(): Promise<AircallCall[]> {
  const { data } = await get<{ meta?: unknown; calls?: AircallCall[] }>("/calls?order=desc&per_page=50");
  return data?.calls ?? [];
}

export async function getCall(id: number | string): Promise<AircallCall> {
  const { status, data } = await get<{ call?: AircallCall }>(`/calls/${id}`);
  const call = data?.call;
  if (!call) throw new AircallError(status, `call ${id} not found`, false);
  return call;
}

// null = no transcript (404); throws on 5xx/network.
export async function getTranscription(id: number | string): Promise<AircallTranscription | null> {
  const { data } = await get<{ transcription?: AircallTranscription }>(`/calls/${id}/transcription`);
  return data?.transcription ?? null;
}

// Start an outbound call from a user's Aircall Workspace (must be open + available
// + associated to the number). Aircall returns 204 with no body; the call then
// surfaces via /calls or the call.created webhook.
export async function startOutboundCall(userId: string, numberId: number, to: string): Promise<void> {
  const { baseUrl, authHeader } = aircallConfig();
  const res = await fetch(`${baseUrl}/users/${userId}/calls`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(authHeader ? { Authorization: authHeader } : {}) },
    body: JSON.stringify({ number_id: numberId, to }),
  });
  if (res.status === 204) return;
  const body = await res.text().catch(() => "");
  if (res.status === 405)
    throw new AircallError(405, "agent not available — open Aircall Workspace (desktop) and set yourself Available", false);
  if (res.status === 400)
    throw new AircallError(400, `Aircall rejected the number (needs E.164, and the agent must be tied to this line): ${body}`, false);
  throw new AircallError(res.status, `dial failed ${res.status}: ${body}`, res.status >= 500);
}
