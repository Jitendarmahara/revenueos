import { Router } from "express";
import { prisma } from "../db.js";
import { scoreLead, type LeadType } from "../services/scoring.js";
import { emit } from "../services/events.js";

export const webhooksRouter = Router();

// Real integration surface: a store (Shopify/Woo/etc.) posts an event here.
// Body shape kept simple + platform-neutral for the demo.
webhooksRouter.post("/shopify", async (req, res) => {
  const lead = await ingestEvent(req.body);
  res.json({ ok: true, leadId: lead.id });
});

// Demo convenience: generate a believable random event with one click.
webhooksRouter.post("/dev/fire-event", async (_req, res) => {
  const lead = await ingestEvent(randomEvent());
  const full = await prisma.lead.findUnique({
    where: { id: lead.id },
    include: { order: { include: { customer: true } } },
  });
  res.json({ ok: true, lead: full });
});

type EventInput = {
  type: LeadType;
  customer: { name: string; email: string; phone: string };
  items: { title: string; qty: number; price: number }[]; // price in cents
};

async function ingestEvent(input: EventInput) {
  const total = input.items.reduce((s, i) => s + i.price * i.qty, 0);
  const orderStatus =
    input.type === "recovery"
      ? Math.random() < 0.5
        ? "payment_failed"
        : "abandoned"
      : "completed";

  const customer = await prisma.customer.create({
    data: {
      name: input.customer.name,
      email: input.customer.email,
      phone: input.customer.phone,
      orders: {
        create: {
          items: JSON.stringify(input.items),
          total,
          status: orderStatus,
        },
      },
    },
    include: { orders: true },
  });

  const order = customer.orders[0];
  const score = scoreLead({ type: input.type, total, createdAt: order.createdAt });

  const lead = await prisma.lead.create({
    data: { orderId: order.id, type: input.type, score },
  });

  emit("lead.new", { leadId: lead.id, type: lead.type, score });
  return lead;
}

// --- demo data generators ---
const FIRST = ["Ava", "Liam", "Noah", "Mia", "Ethan", "Zoe", "Kai", "Nora", "Leo", "Ivy"];
const LAST = ["Carter", "Reyes", "Nguyen", "Patel", "Brooks", "Flores", "Hale", "Osei"];
const PRODUCTS = [
  { title: "Peptide Night Serum", price: 6800 },
  { title: "Collagen Starter Kit", price: 4200 },
  { title: "Marine Moisturizer", price: 3900 },
  { title: "Pro Bundle (90-day)", price: 24900 },
  { title: "Retinol Booster", price: 5400 },
];
const TYPES: LeadType[] = ["recovery", "upsell", "reorder", "high_ticket"];

function randomEvent(): EventInput {
  const type = TYPES[Math.floor(Math.random() * TYPES.length)];
  const name = `${pick(FIRST)} ${pick(LAST)}`;
  const n = type === "high_ticket" ? 1 : 1 + Math.floor(Math.random() * 2);
  const items = Array.from({ length: n }, () => {
    const p = type === "high_ticket" ? PRODUCTS[3] : pick(PRODUCTS);
    return { title: p.title, qty: 1 + Math.floor(Math.random() * 2), price: p.price };
  });
  return {
    type,
    customer: {
      name,
      email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
      phone: `+1-555-${String(Math.floor(1000 + Math.random() * 8999))}`,
    },
    items,
  };
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
