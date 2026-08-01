/** Print the leads of an import job with their research outcome. Usage: npx tsx scripts/inspect-import-job.ts <jobId> */
import * as db from "../server/db";

const jobId = Number(process.argv[2] ?? 1);

async function main() {
  const rows = await db.listImportJobLeads(jobId);
  for (const r of rows as any[]) {
    console.log(
      `${String(r.id).padStart(6)} | ${String(r.companyName).slice(0, 32).padEnd(32)} | ${String(r.researchStatus).padEnd(9)} | ${String(r.scoreValue ?? "-").padStart(3)} ${String(r.scoreLabel ?? "-").padEnd(5)} | ${r.email ?? "-"} | ${r.phone ?? "-"}`,
    );
  }
  console.log(`\n${rows.length} rows`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
