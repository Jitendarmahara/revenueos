import { prisma } from "../db.js";
import type { AircallUser } from "./aircall/types.js";

export const LIVE_CLOSER_ID = "demo-closer";
export const LIVE_CLOSER_NAME = "Live Demo";

// Upsert a closer from the Aircall user (externalId = Aircall user id). Null for a missed call.
export async function upsertCloserFromAircall(
  user: AircallUser | null | undefined
): Promise<string | null> {
  if (!user?.id) return null;
  const externalId = String(user.id);
  const closer = await prisma.closer.upsert({
    where: { externalId },
    create: { externalId, name: user.name ?? `Agent ${externalId}`, email: user.email ?? null },
    update: { name: user.name ?? undefined, email: user.email ?? undefined },
  });
  return closer.id;
}

export async function ensureLiveCloser(): Promise<string> {
  await prisma.closer.upsert({
    where: { id: LIVE_CLOSER_ID },
    create: { id: LIVE_CLOSER_ID, name: LIVE_CLOSER_NAME },
    update: {},
  });
  return LIVE_CLOSER_ID;
}
