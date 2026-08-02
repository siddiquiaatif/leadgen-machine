/**
 * READ-ONLY export of lead data before the wipe.
 *
 * Produces three files in /home/ubuntu/leadline-backup/:
 *   leads.csv                — all 131 leads, every field, with a VERIFICATION column
 *   leads-verified-only.csv  — only rows with real contact data (phone/email/contact name)
 *   leadline-backup.sql      — restorable INSERT statements for every business table
 */
import "dotenv/config";
import mysql from "mysql2/promise";
import { writeFileSync, mkdirSync } from "node:fs";

const OUT = "/home/ubuntu/leadline-backup";

/** RFC 4180 CSV cell. */
function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s: string;
  if (v instanceof Date) s = v.toISOString();
  else if (typeof v === "object") s = JSON.stringify(v);
  else s = String(v);
  // Strip control chars that break spreadsheet importers.
  s = s.replace(/\r\n|\r|\n/g, " ").replace(/\t/g, " ");
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const head = columns.map(cell).join(",");
  const body = rows.map((r) => columns.map((c) => cell(r[c])).join(",")).join("\n");
  return `${head}\n${body}\n`;
}

/** SQL literal for a restorable dump. */
function sqlLit(v: unknown): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "1" : "0";
  if (v instanceof Date) return `'${v.toISOString().slice(0, 19).replace("T", " ")}'`;
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n").replace(/\r/g, "\\r")}'`;
}

/** How trustworthy is this row's contact data? */
function verificationLabel(l: Record<string, any>): string {
  const tags: string[] = [];
  if (l.verifiedExtractStatus === "done") tags.push("EXTRACT-VERIFIED");
  if (l.source === "places") tags.push("GOOGLE-PLACES-VERIFIED");
  if (l.contactEnrichment) tags.push("ENRICHED");
  if (l.source === "web_search" && tags.length === 0) tags.push("AI-SUGGESTED-UNVERIFIED");
  if (l.source === "csv_import" && tags.length === 0) tags.push("CSV-IMPORTED");
  if (l.source === "manual" && tags.length === 0) tags.push("MANUAL-ENTRY");
  return tags.join(" + ") || "UNVERIFIED";
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const conn = await mysql.createConnection(process.env.DATABASE_URL!);

  // ---- leads CSV -------------------------------------------------------
  const [leadRows] = await conn.query<any[]>(`
    SELECT l.*, p.name AS productName
    FROM leads l LEFT JOIN products p ON p.id = l.productId
    ORDER BY l.id
  `);

  const leads = leadRows.map((l) => ({ ...l, VERIFICATION: verificationLabel(l) }));

  const leadCols = [
    "id", "VERIFICATION", "companyName", "contactName", "jobTitle", "email", "phone",
    "website", "linkedinUrl", "industry", "companySize", "location", "productName",
    "source", "sourceDetail", "stage", "scoreLabel", "scoreValue", "scoreReasoning",
    "companyBackground", "painPoints", "icpRelevance",
    "verifiedExtractStatus", "verifiedExtractAt", "verifiedExtract",
    "enrichmentStatus", "contactEnrichment",
    "researchStatus", "meetingStatus", "meetingDate",
    "userId", "productId", "importJobId", "createdAt", "updatedAt",
  ];

  writeFileSync(`${OUT}/leads.csv`, toCsv(leads, leadCols));
  console.log(`leads.csv               ${leads.length} rows`);

  // ---- verified-only CSV ----------------------------------------------
  const hasContact = (l: any) =>
    (l.phone && String(l.phone).trim()) ||
    (l.email && String(l.email).trim()) ||
    (l.contactName && String(l.contactName).trim());
  const verified = leads.filter(hasContact);
  writeFileSync(`${OUT}/leads-verified-only.csv`, toCsv(verified, leadCols));
  console.log(`leads-verified-only.csv ${verified.length} rows`);

  // ---- SQL dump --------------------------------------------------------
  const tables = [
    "users", "products", "leads", "activities", "bulk_jobs", "import_jobs",
    "outreach_messages", "sequence_steps", "replies", "email_templates",
    "company_entities", "company_officers", "email_deliverability", "app_settings",
  ];

  const parts: string[] = [
    "-- LeadLine database backup",
    `-- Generated: ${new Date().toISOString()}`,
    "-- Restore with: mysql -h HOST -u USER -p DBNAME < leadline-backup.sql",
    "",
    "SET FOREIGN_KEY_CHECKS=0;",
    "",
  ];

  for (const t of tables) {
    const [rows] = await conn.query<any[]>(`SELECT * FROM \`${t}\``);
    parts.push(`-- ${t}: ${rows.length} rows`);
    if (rows.length === 0) {
      parts.push("");
      continue;
    }
    const cols = Object.keys(rows[0]);
    const colList = cols.map((c) => `\`${c}\``).join(", ");
    // Chunk so no single statement gets unwieldy.
    for (let i = 0; i < rows.length; i += 50) {
      const chunk = rows.slice(i, i + 50);
      const values = chunk
        .map((r) => `(${cols.map((c) => sqlLit(r[c])).join(", ")})`)
        .join(",\n  ");
      parts.push(`INSERT INTO \`${t}\` (${colList}) VALUES\n  ${values};`);
    }
    parts.push("");
    console.log(`sql: ${t.padEnd(22)} ${rows.length} rows`);
  }

  parts.push("SET FOREIGN_KEY_CHECKS=1;", "");
  writeFileSync(`${OUT}/leadline-backup.sql`, parts.join("\n"));

  await conn.end();
  console.log(`\nWritten to ${OUT}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
