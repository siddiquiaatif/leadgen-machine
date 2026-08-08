/**
 * Temporary validation harness. Runs the REAL extraction path on a lead and
 * prints the fields the call-reduction change could plausibly have degraded,
 * plus which LLM labels were actually invoked.
 *
 * Deleted after use — this is a measurement, not a feature.
 */
import "./server/_core/env";
import * as db from "./server/db";
import { extractVerifiedInfo } from "./server/verifiedExtraction";

const leadId = Number(process.argv[2]);
if (!Number.isFinite(leadId)) throw new Error("usage: validate-reduction.mts <leadId>");

const lead = await db.getLead(leadId, 1);
if (!lead) throw new Error(`lead ${leadId} not found`);

console.log(`=== ${lead.companyName} (lead ${leadId}) ===`);
const t0 = Date.now();
const res = await extractVerifiedInfo(lead, null);
console.log(`elapsed=${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(`legalName      : ${res.legalName || "(none)"}`);
console.log(`companyDomain  : ${res.companyDomain || "(none)"}`);
console.log(`industry       : ${res.profile.industry || "(none)"}`);
console.log(`location       : ${res.profile.location || "(none)"}`);
console.log(`companySize    : ${res.profile.companySize || "(none)"}`);
console.log(`registry       : ${res.registry ? `${res.registry.source} LEI=${res.registry.lei} reg=${res.registry.registeredAs || "-"} form=${res.registry.legalForm || "-"}` : "(none)"}`);
console.log(`people         : ${res.people.length}`);
for (const p of res.people.slice(0, 12)) {
  console.log(`   - ${p.name} | ${p.title || "-"} | ${p.evidence}${p.din ? ` | DIN ${p.din}` : ""}`);
}
console.log(`companyEmails  : ${res.companyEmails.map(e => `${e.value}(${e.status})`).join(", ") || "(none)"}`);
console.log(`companyPhones  : ${res.companyPhones.map(p => p.value).join(", ") || "(none)"}`);
console.log(`degraded       : ${res.degraded || "(no)"}`);
console.log(`summary        : ${res.summary.slice(0, 300)}`);
process.exit(0);
