import type { LeadType } from "./scoring.js";

// Big order wins regardless of status.
const HIGH_TICKET_CENTS = 20000; // $200+

// Diagram rule:
//   completed            -> upsell / reorder (reorder if the customer has bought before)
//   abandoned / failed   -> recovery
//   big order            -> high_ticket
export function classifyOrder(input: {
  status: string; // abandoned | payment_failed | completed
  total: number; // cents
  priorOrders: number; // how many orders this customer already had
}): LeadType {
  if (input.total >= HIGH_TICKET_CENTS) return "high_ticket";
  if (input.status === "abandoned" || input.status === "payment_failed") return "recovery";
  return input.priorOrders > 1 ? "reorder" : "upsell";
}
