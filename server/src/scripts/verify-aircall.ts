import { listCalls, getTranscription } from "../services/aircall/client.js";
import { mapTranscription, classifyTranscript } from "../services/aircall/mapper.js";
import { matchLeadForCall } from "../services/correlation.js";
import { prisma } from "../db.js";

async function main() {
  const calls = await listCalls();
  console.log(`\n${calls.length} calls — classification + lead correlation:\n`);
  for (const c of calls) {
    const tr = await getTranscription(c.id).catch(() => null);
    const kind = classifyTranscript(mapTranscription(tr));
    const match = await matchLeadForCall(c);
    let m: string = match.status;
    if (match.status === "matched") {
      const lead = await prisma.lead.findUnique({ where: { id: match.leadId }, include: { order: { include: { customer: true } } } });
      m = `matched -> ${lead?.order.customer.name} (${lead?.type})`;
    } else if (match.status === "ambiguous") {
      m = `ambiguous (${match.candidateLeadIds.length} leads)`;
    }
    console.log(`  #${c.id} ${(c.contact?.first_name ?? "—").padEnd(7)} ${kind.padEnd(11)} ${m}`);
  }
  await prisma.$disconnect();
}

main().then(() => process.exit(0)).catch((e) => { console.error("FAILED:", e); process.exit(1); });
