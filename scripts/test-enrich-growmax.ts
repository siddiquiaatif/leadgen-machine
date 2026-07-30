/* Live test: run the real contact enrichment engine against the user's
   name-only lead "growmaxindia" (lead id 180001) without touching the DB. */
import { enrichLeadContacts } from "../server/contactEnrichment";
import type { Lead } from "../drizzle/schema";

const lead = {
  id: 180001,
  companyName: "growmaxindia",
  contactName: null,
  jobTitle: "Operations Manager",
  email: null,
  phone: null,
  linkedinUrl: null,
  website: null,
  location: null,
  industry: null,
  companySize: null,
} as unknown as Lead;

async function main() {
  console.log("Running live enrichment for growmaxindia (name-only lead)...");
  const started = Date.now();
  const result = await enrichLeadContacts(lead);
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log("foundOnWeb:", result.foundOnWeb);
  console.log("emails:", JSON.stringify(result.emails, null, 2));
  console.log("phones:", JSON.stringify(result.phones, null, 2));
  console.log("management:", JSON.stringify(result.management, null, 2));
  console.log("summary:", result.summary);
}

main().catch(err => {
  console.error("ENRICHMENT FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
