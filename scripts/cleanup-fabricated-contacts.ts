/* One-time cleanup: strip fabricated/masked contact data from existing
   AI-suggested leads (source = "web_search") for ALL users.
   - Emails/phones failing the strict validators are blanked.
   - LinkedIn URLs and websites on AI-suggested leads are blanked entirely
     (they were AI guesses, frequently broken links).
   - Leads from "manual", "csv_import", or "places" sources are untouched.
   Usage: npx tsx scripts/cleanup-fabricated-contacts.ts [--dry-run] */
import mysql from "mysql2/promise";
import { isValidEmail, isValidPhone, isValidName } from "../server/contactEnrichment";

const DRY_RUN = process.argv.includes("--dry-run");

async function main() {
  const conn = await mysql.createConnection(process.env.DATABASE_URL!);
  const [rows] = await conn.execute(
    `SELECT id, userId, companyName, contactName, email, phone, linkedinUrl, website, sourceDetail FROM leads WHERE source = 'web_search'`
  );
  const leads = rows as Array<{
    id: number; userId: number; companyName: string; contactName: string | null;
    email: string | null; phone: string | null; linkedinUrl: string | null;
    website: string | null; sourceDetail: string | null;
  }>;
  console.log(`Found ${leads.length} AI-suggested (web_search) leads to inspect`);

  let changed = 0;
  for (const l of leads) {
    const updates: string[] = [];
    const params: unknown[] = [];
    if (l.email && !isValidEmail(l.email)) { updates.push("email = NULL"); }
    // AI-guessed emails that pass format checks are still unverified guesses — blank them all
    else if (l.email) { updates.push("email = NULL"); }
    if (l.phone) { updates.push("phone = NULL"); }
    if (l.linkedinUrl) { updates.push("linkedinUrl = NULL"); }
    if (l.website) { updates.push("website = NULL"); }
    if (l.contactName && !isValidName(l.contactName)) { updates.push("contactName = NULL"); }
    // Also blank AI-invented person names like "Rajesh Kumar" — they are guesses.
    else if (l.contactName) { updates.push("contactName = NULL"); }
    updates.push(`sourceDetail = ${DRY_RUN ? "sourceDetail" : "'AI suggestion (unverified — use Find Contact Info for real contacts)'"}`);

    const contactFieldsTouched = updates.length > 1;
    if (!contactFieldsTouched) continue;
    changed++;
    console.log(`Lead ${l.id} (${l.companyName}, user ${l.userId}): email=${l.email || "-"} phone=${l.phone || "-"} li=${l.linkedinUrl ? "yes" : "-"} web=${l.website ? "yes" : "-"} contact=${l.contactName || "-"}`);
    if (!DRY_RUN) {
      await conn.execute(`UPDATE leads SET ${updates.join(", ")} WHERE id = ?`, [...params, l.id]);
    }
  }
  console.log(`${DRY_RUN ? "[DRY RUN] Would clean" : "Cleaned"} ${changed} of ${leads.length} AI-suggested leads`);
  await conn.end();
}

main().catch(err => { console.error("FAILED:", err instanceof Error ? err.message : err); process.exit(1); });
