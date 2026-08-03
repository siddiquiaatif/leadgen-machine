/* List leads straight through the app's own Drizzle connection.
   Exists because the sandbox SQL tool started returning `connection: Error`
   while the app itself is querying the same database fine — so the fault is the
   tool's connection, not the DB, and this script proves which.
   Usage: npx tsx scripts/list-leads.ts [userId] */
import { leads } from "../drizzle/schema";
import { desc } from "drizzle-orm";

async function main() {
  const { getDb } = await import("../server/db");
  const db = await getDb();
  if (!db) throw new Error("no DATABASE_URL / could not connect");
  const rows = await db
    .select({
      id: leads.id,
      companyName: leads.companyName,
      status: leads.verifiedExtractStatus,
      userId: leads.userId,
      email: leads.email,
      phone: leads.phone,
    })
    .from(leads)
    .orderBy(desc(leads.id))
    .limit(10);
  console.log(`rows: ${rows.length}`);
  for (const r of rows) {
    console.log(
      `${r.id} | user=${r.userId} | ${r.companyName} | status=${r.status ?? "-"} | ` +
        `email=${r.email ?? "-"} phone=${r.phone ?? "-"}`
    );
  }
  process.exit(0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
