export type LeadType = "recovery" | "upsell" | "reorder" | "high_ticket";

// Higher weight = called sooner. High-ticket and recovery are the hottest.
const TYPE_WEIGHT: Record<LeadType, number> = {
  high_ticket: 1.5,
  recovery: 1.3,
  upsell: 1.1,
  reorder: 1.0,
};

/**
 * score = order value ($) x type weight x recency factor
 * Recency decays over ~2h so fresh leads surface first (a just-abandoned
 * cart is far hotter than a 3-hour-old one).
 */
export function scoreLead(input: {
  type: LeadType;
  total: number; // cents
  createdAt: Date;
}): number {
  const ageMin = Math.max(0, (Date.now() - input.createdAt.getTime()) / 60000);
  const recency = Math.exp(-ageMin / 120); // 0..1
  const value = input.total / 100; // cents -> dollars
  const weight = TYPE_WEIGHT[input.type] ?? 1;
  const score = value * weight * (0.5 + 0.5 * recency);
  return Math.round(score * 100) / 100;
}
