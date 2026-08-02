/**
 * Proves leadline-backup.sql is actually restorable.
 *
 * The DB user cannot create databases, so instead this creates scratch tables
 * named `zz_rt_<table>` inside the existing schema, rewrites the dump to target
 * them, replays it, compares row counts against the live tables, then drops the
 * scratch tables. Live tables are only ever read with SELECT.
 */
import "dotenv/config";
import mysql from "mysql2/promise";
import { readFileSync } from "node:fs";

const DUMP = "/home/ubuntu/leadline-backup/leadline-backup.sql";
const PREFIX = "zz_rt_";

const TABLES = [
  "users", "products", "leads", "activities", "bulk_jobs", "import_jobs",
  "outreach_messages", "sequence_steps", "replies", "email_templates",
  "company_entities", "company_officers", "email_deliverability", "app_settings",
];

async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  const liveDb = url.pathname.replace(/^\//, "");

  const admin = await mysql.createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: liveDb,
    ssl: { rejectUnauthorized: false },
    multipleStatements: true,
  });

  // Live counts first.
  const live: Record<string, number> = {};
  for (const t of TABLES) {
    const [r] = await admin.query<any[]>(`SELECT COUNT(*) n FROM \`${liveDb}\`.\`${t}\``);
    live[t] = Number(r[0].n);
  }

  console.log(`Creating ${TABLES.length} scratch tables (${PREFIX}*) ...`);
  for (const t of TABLES) {
    await admin.query(`DROP TABLE IF EXISTS \`${PREFIX}${t}\``);
    await admin.query(`CREATE TABLE \`${PREFIX}${t}\` LIKE \`${t}\``);
  }

  // Rewrite the dump's INSERT targets to the scratch tables. Only the
  // `INSERT INTO \`name\`` prefix at line start is rewritten, so string data
  // inside VALUES is untouched.
  let sql = readFileSync(DUMP, "utf8");
  sql = sql.replace(
    /^INSERT INTO `([a-z_]+)`/gm,
    (_m, t) => `INSERT INTO \`${PREFIX}${t}\``
  );
  console.log("Replaying dump ...");
  await admin.query(sql);

  // Compare.
  console.log("\ntable                  live  restored  match");
  let allMatch = true;
  for (const t of TABLES) {
    const [r] = await admin.query<any[]>(`SELECT COUNT(*) n FROM \`${PREFIX}${t}\``);
    const got = Number(r[0].n);
    const ok = got === live[t];
    if (!ok) allMatch = false;
    console.log(`${t.padEnd(22)} ${String(live[t]).padStart(4)}  ${String(got).padStart(8)}  ${ok ? "OK" : "MISMATCH"}`);
  }

  // Deep check: the biggest text field must survive byte-identical.
  const [liveBig] = await admin.query<any[]>(
    `SELECT id, verifiedExtract FROM \`${liveDb}\`.leads WHERE verifiedExtract IS NOT NULL ORDER BY CHAR_LENGTH(verifiedExtract) DESC LIMIT 1`
  );
  const [restBig] = await admin.query<any[]>(
    `SELECT verifiedExtract FROM \`${PREFIX}leads\` WHERE id = ?`, [liveBig[0].id]
  );
  const identical = liveBig[0].verifiedExtract === restBig[0]?.verifiedExtract;
  console.log(`\nlargest verifiedExtract (lead ${liveBig[0].id}, ${liveBig[0].verifiedExtract.length} chars) byte-identical: ${identical ? "YES" : "NO"}`);
  if (!identical) allMatch = false;

  console.log(`\nDropping scratch tables ...`);
  for (const t of TABLES) {
    await admin.query(`DROP TABLE IF EXISTS \`${PREFIX}${t}\``);
  }
  await admin.end();

  console.log(allMatch ? "\nRESTORE TEST PASSED" : "\nRESTORE TEST FAILED");
  process.exit(allMatch ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
