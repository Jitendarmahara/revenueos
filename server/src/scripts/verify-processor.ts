import { processAircallCall } from "../services/aircall/processor.js";
import { prisma } from "../db.js";

async function main() {
  const id = process.argv[2] ?? "900000001";
  console.log(`processing Aircall call ${id} ...\n`);
  const r = await processAircallCall(id);
  console.log("result:", JSON.stringify(r, null, 2));

  const call = await prisma.call.findUnique({ where: { aircallCallId: id } });
  if (call?.reviewJson) {
    const rev = JSON.parse(call.reviewJson);
    console.log(`\noverall ${rev.overallScore} | ${rev.outcome}`);
    console.log("summary:", rev.summary);
    console.log("\ncriteria:");
    for (const c of rev.criteria) console.log(`  ${c.name}: ${c.score} — "${c.evidence}"`);
    console.log("\ncoaching:", rev.coachingRecommendations);
  }
  await prisma.$disconnect();
}

main().then(() => process.exit(0)).catch((e) => { console.error("FAILED:", e); process.exit(1); });
