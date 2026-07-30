/* End-to-end: run the real enrichment flow for the user's lead through the
   exact same code path as trpc leadgen.enrichment.run (runContactEnrichment).
   Usage: npx tsx scripts/e2e-enrich-lead.ts [leadId] [userId] */
import * as db from "../server/db";
import { enrichLeadContacts, type EnrichedContact } from "../server/contactEnrichment";

const LEAD_ID = Number(process.argv[2] || 180001);
const USER_ID = Number(process.argv[3] || 1);

/* Mirrors runContactEnrichment in server/leadgenRouter.ts */
async function runContactEnrichment(userId: number, leadId: number) {
  const lead = await db.getLead(leadId, userId);
  if (!lead) throw new Error(`Lead ${leadId} not found for user ${userId}`);
  console.log(`Lead: ${lead.companyName} — email=${lead.email || "-"} phone=${lead.phone || "-"} contact=${lead.contactName || "-"}`);
  await db.updateLead(leadId, userId, { enrichmentStatus: "enriching" });
  try {
    const result: EnrichedContact = await enrichLeadContacts(lead);
    const updates: Record<string, unknown> = {
      enrichmentStatus: "done",
      contactEnrichment: JSON.stringify(result),
    };
    if (!lead.email && result.emails[0]) updates.email = result.emails[0].value;
    if (!lead.phone && result.phones[0]) updates.phone = result.phones[0].value;
    if (!lead.contactName && result.management[0]) {
      updates.contactName = result.management[0].name;
      if (!lead.jobTitle && result.management[0].title) updates.jobTitle = result.management[0].title;
    }
    await db.updateLead(leadId, userId, updates);
    const counts = `${result.emails.length} email(s), ${result.phones.length} phone(s), ${result.management.length} people`;
    await db.logActivity({ userId, leadId, type: "contact_enriched", detail: `Contact info researched for ${lead.companyName}: ${counts}` });
    return result;
  } catch (err) {
    await db.updateLead(leadId, userId, { enrichmentStatus: "failed" });
    throw err;
  }
}

async function main() {
  const started = Date.now();
  const result = await runContactEnrichment(USER_ID, LEAD_ID);
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s — ${result.emails.length} emails, ${result.phones.length} phones, ${result.management.length} management`);
  const after = await db.getLead(LEAD_ID, USER_ID);
  console.log(`DB verify → email=${after?.email} phone=${after?.phone} contact=${after?.contactName} (${after?.jobTitle}) status=${after?.enrichmentStatus}`);
  console.log(`Findings stored: ${after?.contactEnrichment ? "yes" : "no"}`);
  process.exit(0);
}

main().catch(err => { console.error("FAILED:", err instanceof Error ? err.message : err); process.exit(1); });
