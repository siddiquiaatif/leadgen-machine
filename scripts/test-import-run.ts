/**
 * Feature 28/29 validation harness.
 *
 * Imports scripts/test-import-20.csv for a given user+product, then drains the
 * resulting job one batch at a time exactly the way the cron does, recording
 * how long each batch takes. Prints a table we can use to tune BATCH_SIZE and
 * the cron interval.
 *
 * Usage: npx tsx scripts/test-import-run.ts <userId> <productId> [maxBatches]
 */
import fs from "node:fs";
import path from "node:path";
import * as db from "../server/db";
import { companyKey, parseCompanyFile } from "../server/companyFileParser";
import { drainImportJob, BATCH_SIZE } from "../server/importQueue";

const userId = Number(process.argv[2]);
const productId = Number(process.argv[3]);
const maxBatches = Number(process.argv[4] ?? 3);

async function main() {
  const filename = "test-import-20.csv";
  const csv = fs.readFileSync(path.join(import.meta.dirname, filename), "utf8");
  const parsed = parseCompanyFile(csv, filename, { maxRows: 500 });
  console.log(`parsed: column="${parsed.companyColumn}" rows=${parsed.rows.length} skipped=${parsed.skipped} dupInFile=${parsed.duplicatesInFile}`);

  const existing = new Set((await db.listCompanyNamesForProduct(userId, productId)).map(companyKey));
  const fresh = parsed.rows.filter(r => !existing.has(companyKey(r.companyName)));
  console.log(`fresh after dedupe against DB: ${fresh.length} (${parsed.rows.length - fresh.length} already present)`);

  const jobId = Number(await db.createImportJob({
    userId, productId, filename,
    companyColumn: parsed.companyColumn,
    totalRows: parsed.rows.length,
    createdCount: fresh.length,
    duplicateCount: parsed.rows.length - fresh.length + parsed.duplicatesInFile,
    skippedCount: parsed.skipped,
    autoResearch: 1,
    status: fresh.length === 0 ? "done" : "queued",
  }));
  console.log(`created import job ${jobId}`);

  if (fresh.length > 0) {
    await db.createLeadsBulk(fresh.map(r => ({
      userId, productId,
      companyName: r.companyName,
      contactName: r.contactName, email: r.email, phone: r.phone,
      website: r.website, industry: r.industry, location: r.location,
      source: "csv_import" as const,
      sourceDetail: `Bulk import: ${filename}`,
      importJobId: jobId,
      researchStatus: "pending" as const,
    })));
  }

  console.log(`\nBATCH_SIZE=${BATCH_SIZE}; draining up to ${maxBatches} batches...\n`);
  const timings: number[] = [];
  for (let i = 1; i <= maxBatches; i++) {
    const t0 = Date.now();
    const r = await drainImportJob(jobId, userId);
    const ms = Date.now() - t0;
    timings.push(ms);
    console.log(
      `batch ${i}: researched=${r.researched} failed=${r.failed} remaining=${r.remaining} ` +
      `status=${r.status} took=${(ms / 1000).toFixed(1)}s (${(ms / Math.max(1, r.researched + r.failed) / 1000).toFixed(1)}s/lead)`,
    );
    if (r.remaining === 0) break;
  }

  const p = await db.getImportJobProgress(jobId);
  console.log(`\nfinal progress: ${JSON.stringify(p)}`);
  const avg = timings.reduce((a, b) => a + b, 0) / timings.length;
  console.log(`avg batch: ${(avg / 1000).toFixed(1)}s -> projected full drain of ${p.total} leads: ` +
    `${Math.ceil(p.total / BATCH_SIZE)} batches`);
  console.log(`JOB_ID=${jobId}`);
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
