import { prisma } from "../db.js";

// Remove stale test calls: live-source rows that were never actually reviewed
// (old mark-paid demo artifacts with no rubric). Aircall rows and real reviews stay.
async function main() {
  const stale = await prisma.call.findMany({
    where: { source: "live", reviewJson: null },
    select: { id: true, leadId: true },
  });
  await prisma.call.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });

  // Any lead left with no calls at all goes back to the queue so it's demoable.
  const reset = await prisma.lead.updateMany({
    where: { calls: { none: {} }, status: { not: "queued" } },
    data: { status: "queued" },
  });

  console.log(`removed ${stale.length} stale live calls; reset ${reset.count} orphaned leads to queued`);
  await prisma.$disconnect();
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
