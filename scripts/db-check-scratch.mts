/** Confirms no zz_rt_* scratch tables are left behind by the restore test. */
import "dotenv/config";
import mysql from "mysql2/promise";

async function main() {
  const c = await mysql.createConnection(process.env.DATABASE_URL!);
  const [r] = await c.query<any[]>(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME LIKE 'zz_rt_%'"
  );
  console.log("leftover scratch tables:", r.length);
  for (const t of r) console.log("  ", t.TABLE_NAME);
  await c.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
