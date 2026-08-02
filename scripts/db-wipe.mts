/**
 * DESTRUCTIVE — permanently deletes all business data.
 *
 * Confirmed scope (user approved 2026-08-02):
 *   - all rows from every business table
 *   - the two non-admin users (both hold zero data)
 *   - KEEPS users.id = 1 (admin) so login still works
 *
 * A verified backup exists at /home/ubuntu/leadline-backup/.
 * Requires --yes to run.
 */
import "dotenv/config";
import mysql from "mysql2/promise";

/** Child-before-parent so foreign keys never block a delete. */
const DELETE_ORDER = [
  "replies",
  "outreach_messages",
  "sequence_steps",
  "activities",
  "email_deliverability",
  "company_officers",
  "company_entities",
  "bulk_jobs",
  "leads",
  "import_jobs",
  "email_templates",
  "products",
  "app_settings",
];

const KEEP_USER_ID = 1;

async function main() {
  if (!process.argv.includes("--yes")) {
    console.error("Refusing to run without --yes");
    process.exit(1);
  }

  const conn = await mysql.createConnection(process.env.DATABASE_URL!);

  console.log("=== BEFORE ===");
  const before: Record<string, number> = {};
  for (const t of [...DELETE_ORDER, "users"]) {
    const [r] = await conn.query<any[]>(`SELECT COUNT(*) n FROM \`${t}\``);
    before[t] = Number(r[0].n);
    console.log(`${t.padEnd(22)} ${before[t]}`);
  }

  console.log("\n=== DELETING ===");
  for (const t of DELETE_ORDER) {
    const [res] = await conn.query<any>(`DELETE FROM \`${t}\``);
    console.log(`${t.padEnd(22)} deleted ${res.affectedRows}`);
  }

  const [uRes] = await conn.query<any>("DELETE FROM `users` WHERE id <> ?", [KEEP_USER_ID]);
  console.log(`users                  deleted ${uRes.affectedRows} (kept id=${KEEP_USER_ID})`);

  console.log("\n=== AFTER ===");
  let clean = true;
  for (const t of DELETE_ORDER) {
    const [r] = await conn.query<any[]>(`SELECT COUNT(*) n FROM \`${t}\``);
    const n = Number(r[0].n);
    if (n !== 0) clean = false;
    console.log(`${t.padEnd(22)} ${n}${n === 0 ? "" : "  <-- NOT EMPTY"}`);
  }

  const [users] = await conn.query<any[]>("SELECT id, name, email, role FROM users ORDER BY id");
  console.log(`users                  ${users.length}`);
  for (const u of users) console.log(`  id=${u.id} role=${u.role} ${u.name} <${u.email}>`);

  const adminOk = users.length === 1 && users[0].id === KEEP_USER_ID && users[0].role === "admin";
  console.log(`\nall business tables empty: ${clean ? "YES" : "NO"}`);
  console.log(`admin login preserved:     ${adminOk ? "YES" : "NO"}`);

  await conn.end();
  process.exit(clean && adminOk ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
