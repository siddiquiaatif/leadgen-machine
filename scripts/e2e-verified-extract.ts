/* End-to-end: run the real verified-extraction flow through the exact exported
   function the tRPC procedure calls (runVerifiedExtraction). Nothing is stubbed,
   so this exercises the live routing layer, the live providers and the live DB.

   Written to close the todo item that could not be verified while the Manus LLM
   proxy was returning 412 "usage exhausted". With Groq keyed and leading the
   chains, this should now pass while that proxy is still exhausted — which is
   precisely the behaviour the routing layer exists to provide.

   Usage: npx tsx scripts/e2e-verified-extract.ts [leadId] [userId] */
import { runVerifiedExtraction } from "../server/leadgenRouter";
import * as db from "../server/db";

const LEAD_ID = Number(process.argv[2] || 480001);
const USER_ID = Number(process.argv[3] || 1);

async function main() {
  const before = await db.getLead(LEAD_ID, USER_ID);
  if (!before) throw new Error(`Lead ${LEAD_ID} not found for user ${USER_ID}`);
  console.log(
    `BEFORE → ${before.companyName} | status=${before.verifiedExtractStatus} ` +
      `email=${before.email ?? "-"} phone=${before.phone ?? "-"} ` +
      `contact=${before.contactName ?? "-"} industry=${before.industry ?? "-"} ` +
      `location=${before.location ?? "-"}`
  );

  const started = Date.now();
  const stats = await runVerifiedExtraction(USER_ID, LEAD_ID);
  const secs = ((Date.now() - started) / 1000).toFixed(1);

  const after = await db.getLead(LEAD_ID, USER_ID);
  console.log(
    `AFTER  → status=${after?.verifiedExtractStatus} ` +
      `email=${after?.email ?? "-"} phone=${after?.phone ?? "-"} ` +
      `contact=${after?.contactName ?? "-"} industry=${after?.industry ?? "-"} ` +
      `location=${after?.location ?? "-"} website=${after?.website ?? "-"}`
  );
  console.log(`STATS  → ${JSON.stringify(stats)} in ${secs}s`);
  console.log(`EXTRACT LEN → ${after?.verifiedExtract?.length ?? 0}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("FAILED:", err instanceof Error ? err.message : err);
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exit(1);
});
