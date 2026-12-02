import { prisma } from "../db.js";

// Remove everything that didn't come from the live sandbox: mock "dev" leads
// (Fire store event) and static "recording" reviews (espeak samples). Leaves only
// live sandbox data so the app reflects exactly what Tano's endpoints return.
async function main() {
  // 1) Static recording calls -> gone (keep their sandbox lead, just un-review it).
  const rec = await prisma.call.deleteMany({ where: { source: "recording" } });

  // 2) Mock "dev" leads and their whole graph.
  const devOrders = await prisma.order.findMany({
    where: { source: "dev" },
    select: { id: true, customerId: true, lead: { select: { id: true } } },
  });
  const leadIds = devOrders.map((o) => o.lead?.id).filter(Boolean) as string[];
  const orderIds = devOrders.map((o) => o.id);
  const customerIds = [...new Set(devOrders.map((o) => o.customerId))];

  await prisma.call.deleteMany({ where: { leadId: { in: leadIds } } });
  await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
  await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  let delCustomers = 0;
  for (const cid of customerIds) {
    const cnt = await prisma.order.count({ where: { customerId: cid } });
    if (cnt === 0) {
      await prisma.customer.delete({ where: { id: cid } }).catch(() => {});
      delCustomers++;
    }
  }

  // 3) Reconcile every lead's status to its actual call outcomes (kills stale
  //    "won"/"lost" left over from deleted test calls, e.g. Dan).
  const leads = await prisma.lead.findMany({
    where: { status: { not: "in_call" } },
    include: { calls: { select: { outcome: true } } },
  });
  let reconciled = 0;
  for (const l of leads) {
    const os = l.calls.map((c) => c.outcome);
    const derived = os.includes("won")
      ? "won"
      : os.includes("callback")
        ? "callback"
        : os.includes("lost")
          ? "lost"
          : "queued";
    if (derived !== l.status) {
      await prisma.lead.update({ where: { id: l.id }, data: { status: derived } });
      reconciled++;
    }
  }

  // 4) Remove orphan closers (no calls reference them) + zero stale aggregates
  //    (leaderboard is computed on read now, so stored aggregates must not linger).
  const closers = await prisma.closer.findMany({ select: { id: true } });
  let orphans = 0;
  for (const cl of closers) {
    const n = await prisma.call.count({ where: { closerId: cl.id } });
    if (n === 0) {
      await prisma.closer.delete({ where: { id: cl.id } }).catch(() => {});
      orphans++;
    }
  }
  await prisma.closer.updateMany({ data: { revenueRecovered: 0, callsHandled: 0 } });

  console.log(
    `purged: ${rec.count} recording calls, ${leadIds.length} dev leads, ${orderIds.length} dev orders, ${delCustomers} dev customers; reconciled ${reconciled} lead statuses; removed ${orphans} orphan closers`
  );
  await prisma.$disconnect();
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
