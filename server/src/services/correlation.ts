import { prisma } from "../db.js";
import type { AircallCall } from "./aircall/types.js";

export function normalizePhone(p?: string | null): string {
  return (p ?? "").replace(/\D/g, "");
}
const last10 = (p: string) => p.slice(-10);

export function phoneMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.length >= 10 && b.length >= 10 && last10(a) === last10(b);
}

export type MatchResult =
  | { status: "matched"; leadId: string }
  | { status: "ambiguous"; candidateLeadIds: string[] }
  | { status: "unmatched" };

export async function matchLeadForCall(call: AircallCall): Promise<MatchResult> {
  const phones = new Set<string>();
  for (const pn of call.contact?.phone_numbers ?? []) {
    const n = normalizePhone(pn.value);
    if (n) phones.add(n);
  }
  const rd = normalizePhone(call.raw_digits);
  if (rd) phones.add(rd);
  const emails = new Set(
    (call.contact?.emails ?? []).map((e) => (e.value ?? "").toLowerCase()).filter(Boolean)
  );

  const customers = await prisma.customer.findMany({ select: { id: true, phone: true, email: true } });
  const matchedCustomerIds = customers
    .filter((c) => {
      if (c.email && emails.has(c.email.toLowerCase())) return true;
      const cn = normalizePhone(c.phone);
      return [...phones].some((p) => phoneMatch(cn, p));
    })
    .map((c) => c.id);

  if (matchedCustomerIds.length === 0) return { status: "unmatched" };

  const leads = await prisma.lead.findMany({
    where: { order: { customerId: { in: matchedCustomerIds } } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  const leadIds = [...new Set(leads.map((l) => l.id))];

  if (leadIds.length === 0) return { status: "unmatched" };
  if (leadIds.length === 1) return { status: "matched", leadId: leadIds[0] };
  return { status: "ambiguous", candidateLeadIds: leadIds };
}
