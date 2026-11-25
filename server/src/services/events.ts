import { EventEmitter } from "events";

// Simple in-process event bus. SSE clients subscribe to this.
// Production swap: Redis Pub/Sub so multiple server instances fan out.
export const bus = new EventEmitter();
bus.setMaxListeners(200);

export type AppEvent = { type: string; data: unknown; ts: number };

export function emit(type: string, data: unknown): void {
  const evt: AppEvent = { type, data, ts: Date.now() };
  bus.emit("event", evt);
}
