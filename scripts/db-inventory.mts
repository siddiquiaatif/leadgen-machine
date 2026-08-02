/**
 * READ-ONLY inventory of the database before the wipe.
 * Reports per-table row counts and how many leads carry verified data.
 */
import "dotenv/config";
import mysql from "mysql2/promise";

async function main() {
  const conn = await mysql.createConnection(process.env.DATABASE_URL!);

  const tables = [
    "users", "products", "leads", "activities", "bulk_jobs", "import_jobs",
    "outreach_messages", "sequence_steps", "replies", "email_templates",
    "company_entities", "company_officers", "email_deliverability", "app_settings",
  ];

  console.log("=== ROW COUNTS ===");
  for (const t of tables) {
    const [rows] = await conn.query<any[]>(`SELECT COUNT(*) AS n FROM \`${t}\``);
    console.log(`${t.padEnd(22)} ${rows[0].n}`);
  }

  console.log("\n=== USERS ===");
  const [users] = await conn.query<any[]>(
    "SELECT id, name, email, role, openId FROM users ORDER BY id"
  );
  for (const u of users) {
    console.log(`id=${u.id} role=${u.role} ${u.name} <${u.email}> openId=${u.openId}`);
  }

  console.log("\n=== VERIFIED DATA VOLUME (leads) ===");
  const [v] = await conn.query<any[]>(`
    SELECT
      COUNT(*) AS total,
      SUM(verifiedExtract IS NOT NULL) AS has_verified_extract,
      SUM(contactEnrichment IS NOT NULL) AS has_enrichment,
      SUM(email IS NOT NULL AND email <> '') AS has_email,
      SUM(phone IS NOT NULL AND phone <> '') AS has_phone,
      SUM(contactName IS NOT NULL AND contactName <> '') AS has_contact_name,
      SUM(source = 'places') AS places_verified,
      SUM(companyBackground IS NOT NULL) AS has_research,
      SUM(verifiedExtractStatus = 'done') AS extract_done
    FROM leads
  `);
  console.log(JSON.stringify(v[0], null, 2));

  console.log("\n=== LEADS BY USER / PRODUCT ===");
  const [byUser] = await conn.query<any[]>(`
    SELECT l.userId AS userId, p.name AS product, COUNT(*) AS n
    FROM leads l LEFT JOIN products p ON p.id = l.productId
    GROUP BY l.userId, p.name ORDER BY l.userId
  `);
  for (const r of byUser) console.log(`user=${r.userId} product=${r.product ?? "(none)"} leads=${r.n}`);

  await conn.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
