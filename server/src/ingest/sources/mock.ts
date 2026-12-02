import { randomUUID } from "crypto";
import type { OrderInput } from "../types.js";

const FIRST = ["Ava", "Liam", "Noah", "Mia", "Ethan", "Zoe", "Kai", "Nora", "Leo", "Ivy"];
const LAST = ["Carter", "Reyes", "Nguyen", "Patel", "Brooks", "Flores", "Hale", "Osei"];
const PRODUCTS = [
  { title: "Peptide Night Serum", price: 6800 },
  { title: "Collagen Starter Kit", price: 4200 },
  { title: "Marine Moisturizer", price: 3900 },
  { title: "Pro Bundle (90-day)", price: 24900 },
  { title: "Retinol Booster", price: 5400 },
];
const STATUSES = ["abandoned", "payment_failed", "completed"];

// A believable order in the NORMALIZED shape — the same shape ISFY's endpoint
// will map into. The worker derives the lead type from status + value.
export function randomOrder(): OrderInput {
  const name = `${pick(FIRST)} ${pick(LAST)}`;
  const big = Math.random() < 0.25;
  const n = big ? 1 : 1 + Math.floor(Math.random() * 2);
  const items = Array.from({ length: n }, () => {
    const p = big ? PRODUCTS[3] : pick(PRODUCTS);
    return { title: p.title, qty: 1 + Math.floor(Math.random() * 2), price: p.price };
  });
  return {
    externalId: `dev_${randomUUID()}`,
    source: "dev",
    customer: {
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
      phone: `+1555${String(Math.floor(1000000 + Math.random() * 8999999))}`,
    },
    items,
    status: pick(STATUSES),
  };
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
