// The normalized shape every lead source (ISFY endpoint, a store webhook, the
// mock generator) must produce. Adapters map their raw payload into this; the
// rest of the pipeline only ever sees this shape.
export type OrderInput = {
  externalId?: string; // the source system's own id — used for idempotent ingest
  source?: string; // isfy | shopify | dev
  customer: { name: string; email: string; phone: string };
  items: { title: string; qty: number; price: number }[]; // price in cents
  status?: string; // abandoned | payment_failed | completed
  pastOrders?: number; // prior purchases this customer already made (from the source)
};
