import { listCalls } from "../services/aircall/client.js";
import { processAircallCall } from "../services/aircall/processor.js";
import { prisma } from "../db.js";

async function main() {
  const calls = await listCalls();
  console.log(`processing ${calls.length} calls...\n`);
  for (const c of calls) {
    try {
      const r = await processAircallCall(c.id);
      console.log(
        `  #${r.aircallCallId} ${r.direction.padEnd(8)} closer=${(r.closer ?? "—").padEnd(13)} match=${r.matchStatus.padEnd(9)} kind=${r.transcriptKind.padEnd(11)} review=${r.reviewStatus.padEnd(8)} ${r.outcome ?? "—"}${r.qaScore != null ? "/" + r.qaScore : ""}`
      );
    } catch (e: any) {
      console.log(`  #${c.id} FAILED: ${e?.message ?? e}`);
    }
  }

  // Idempotency check: re-process one and confirm no duplicate row.
  await processAircallCall("900000001");
  const dupes = await prisma.call.count({ where: { aircallCallId: "900000001" } });
  console.log(`\nidempotency: rows for #900000001 after re-process = ${dupes} (expect 1)`);

  const total = await prisma.call.count({ where: { source: "aircall" } });
  console.log(`total aircall Call rows = ${total} (expect ${calls.length})`);
  await prisma.$disconnect();
}

main().then(() => process.exit(0)).catch((e) => { console.error("FAILED:", e); process.exit(1); });
