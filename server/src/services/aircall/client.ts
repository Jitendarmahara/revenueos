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
