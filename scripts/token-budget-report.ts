/**
 * Where does the Groq daily token allowance actually go?
 *
 * Written because the daily quota kept ending exhausted and each incident was
 * being treated as bad luck. `grounding_usage` records tokens for every metered
 * grounding call, so the answer is already in the database — this just reads it
 * back grouped by day, rung and model.
 *
 *   npx tsx scripts/token-budget-report.ts
 */
import "dotenv/config";
import { getDb } from "../server/db";
import { groundingUsage } from "../drizzle/schema";

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function main() {
  const db = await getDb();
  const rows = await db.select().from(groundingUsage);

  if (rows.length === 0) {
    console.log("grounding_usage is empty — nothing was metered.");
    return;
  }

  type Bucket = { calls: number; tokens: number; credits: number; ms: number; errors: number };
  const byDayRung = new Map<string, Bucket>();
  const byModel = new Map<string, Bucket>();

  const add = (m: Map<string, Bucket>, key: string, r: (typeof rows)[number]) => {
    const b = m.get(key) ?? { calls: 0, tokens: 0, credits: 0, ms: 0, errors: 0 };
    b.calls += 1;
    b.tokens += r.tokens ?? 0;
    b.credits += r.credits ?? 0;
    b.ms += r.ms ?? 0;
    if (r.error) b.errors += 1;
    m.set(key, b);
  };

  for (const r of rows) {
    const created = Number(r.createdAt instanceof Date ? r.createdAt.getTime() : r.createdAt);
    add(byDayRung, `${day(created)}  ${r.rung}`, r);
    add(byModel, `${r.provider ?? "-"}/${r.model ?? "-"}`, r);
  }

  const fmt = (n: number) => n.toLocaleString("en-US");

  console.log("=== tokens by day and rung ===");
  for (const [key, b] of [...byDayRung.entries()].sort()) {
    console.log(
      `${key.padEnd(46)} calls=${String(b.calls).padStart(4)} ` +
        `tokens=${fmt(b.tokens).padStart(9)} avg=${fmt(Math.round(b.tokens / b.calls)).padStart(7)} ` +
        `credits=${b.credits} errors=${b.errors}`
    );
  }

  console.log("\n=== tokens by provider/model (all time) ===");
  for (const [key, b] of [...byModel.entries()].sort((a, b2) => b2[1].tokens - a[1].tokens)) {
    console.log(
      `${key.padEnd(46)} calls=${String(b.calls).padStart(4)} tokens=${fmt(b.tokens).padStart(9)}`
    );
  }

  const total = rows.reduce((s, r) => s + (r.tokens ?? 0), 0);
  const todays = rows.filter(r => {
    const created = Number(r.createdAt instanceof Date ? r.createdAt.getTime() : r.createdAt);
    return day(created) === day(Date.now());
  });
  const todayTokens = todays.reduce((s, r) => s + (r.tokens ?? 0), 0);

  console.log(
    `\ntotal metered tokens all time: ${fmt(total)} across ${rows.length} calls`
  );
  console.log(
    `metered today (UTC): ${fmt(todayTokens)} across ${todays.length} calls`
  );
  console.log(
    "\nGroq free-tier daily allowances: gpt-oss-120b 200k, gpt-oss-20b 200k,\n" +
      "llama-3.3-70b 100k, llama-3.1-8b 500k (per model, per day, org-wide)."
  );
  console.log(
    "If metered-today is far below the allowance yet Groq reports exhaustion,\n" +
      "the spend is happening OUTSIDE the metered grounding path."
  );
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
