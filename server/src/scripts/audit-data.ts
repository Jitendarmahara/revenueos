import { prisma } from "../db.js";

async function main() {
  const calls = await prisma.call.groupBy({ by: ["source"], _count: true });
  console.log("Calls by source:");
  for (const c of calls) console.log(`  ${c.source}: ${c._count}`);

  const orders = await prisma.order.groupBy({ by: ["source"], _count: true });
  console.log("\nOrders (leads) by source (should all be 'isfy'):");
  for (const o of orders) console.log(`  ${o.source ?? "null"}: ${o._count}`);

  // Any lead whose order is NOT from the sandbox = injected mock data.
  const nonIsfy = await prisma.order.count({ where: { source: { not: "isfy" } } });
  console.log(`\nNon-sandbox leads (mock-injected): ${nonIsfy}`);

  await prisma.$disconnect();
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
