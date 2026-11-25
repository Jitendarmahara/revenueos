import { prisma } from "./db.js";
import { scoreLead, type LeadType } from "./services/scoring.js";

type Seed = {
  name: string;
  email: string;
  phone: string;
  type: LeadType;
  status: string; // order status
  ageMin: number; // how long ago the event happened
  items: { title: string; qty: number; price: number }[];
};

const SEEDS: Seed[] = [
  { name: "Ava Carter", email: "ava.carter@example.com", phone: "+1-555-2048", type: "recovery", status: "payment_failed", ageMin: 8, items: [{ title: "Peptide Night Serum", qty: 1, price: 6800 }, { title: "Retinol Booster", qty: 1, price: 5400 }] },
  { name: "Liam Reyes", email: "liam.reyes@example.com", phone: "+1-555-7731", type: "high_ticket", status: "completed", ageMin: 22, items: [{ title: "Pro Bundle (90-day)", qty: 1, price: 24900 }] },
  { name: "Mia Nguyen", email: "mia.nguyen@example.com", phone: "+1-555-3390", type: "recovery", status: "abandoned", ageMin: 15, items: [{ title: "Collagen Starter Kit", qty: 1, price: 4200 }] },
  { name: "Noah Patel", email: "noah.patel@example.com", phone: "+1-555-5567", type: "upsell", status: "completed", ageMin: 40, items: [{ title: "Marine Moisturizer", qty: 1, price: 3900 }] },
  { name: "Zoe Brooks", email: "zoe.brooks@example.com", phone: "+1-555-8821", type: "reorder", status: "completed", ageMin: 120, items: [{ title: "Peptide Night Serum", qty: 2, price: 6800 }] },
  { name: "Ethan Flores", email: "ethan.flores@example.com", phone: "+1-555-1180", type: "recovery", status: "payment_failed", ageMin: 3, items: [{ title: "Pro Bundle (90-day)", qty: 1, price: 24900 }] },
  { name: "Nora Hale", email: "nora.hale@example.com", phone: "+1-555-6642", type: "upsell", status: "completed", ageMin: 65, items: [{ title: "Collagen Starter Kit", qty: 1, price: 4200 }, { title: "Retinol Booster", qty: 1, price: 5400 }] },
  { name: "Kai Osei", email: "kai.osei@example.com", phone: "+1-555-9014", type: "reorder", status: "completed", ageMin: 200, items: [{ title: "Marine Moisturizer", qty: 1, price: 3900 }] },
];

const CLOSERS = ["Jordan Blake", "Sam Rivera", "Priya Shah"];

export async function seed() {
  console.log("Clearing old data...");
  await prisma.call.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.order.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.closer.deleteMany();

  for (const name of CLOSERS) {
    await prisma.closer.create({ data: { name } });
  }

  for (const s of SEEDS) {
    const createdAt = new Date(Date.now() - s.ageMin * 60000);
    const total = s.items.reduce((sum, i) => sum + i.price * i.qty, 0);

    const customer = await prisma.customer.create({
      data: {
        name: s.name,
        email: s.email,
        phone: s.phone,
        orders: {
          create: { items: JSON.stringify(s.items), total, status: s.status, createdAt },
        },
      },
      include: { orders: true },
    });

    const order = customer.orders[0];
    const score = scoreLead({ type: s.type, total, createdAt });
    await prisma.lead.create({
      data: { orderId: order.id, type: s.type, score, createdAt },
    });
  }

  const count = await prisma.lead.count();
  console.log(`Seeded ${count} leads, ${CLOSERS.length} closers.`);
  return count;
}

// Run as a CLI; no-op on import.
import { fileURLToPath } from "url";
const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  seed()
    .then(() => prisma.$disconnect())
    .catch(async (e) => {
      console.error(e);
      await prisma.$disconnect();
      process.exit(1);
    });
}
