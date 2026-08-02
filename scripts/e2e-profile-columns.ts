/* End-to-end proof that verified extraction fills the Industry / Location /
   Company size table columns on a REAL lead, through the exact production code
   path (runVerifiedExtraction in server/leadgenRouter.ts).

   Unit tests stub the LLM, so they prove the promotion logic but NOT that the
   live model actually returns profile values. This script closes that gap.

   Usage: npx tsx scripts/e2e-profile-columns.ts <leadId> [userId] */
import * as db from "../server/db";
import { runVerifiedExtraction } from "../server/leadgenRouter";

const LEAD_ID = Number(process.argv[2]);
const USER_ID = Number(process.argv[3] || 1);

function show(v: unknown) {
  const s = (v ?? "").toString();
  return s.trim() === "" ? "(blank)" : s;
}

async function main() {
  if (!LEAD_ID) throw new Error("Pass a leadId: npx tsx scripts/e2e-profile-columns.ts <leadId>");

  const before = await db.getLead(LEAD_ID, USER_ID);
  if (!before) throw new Error(`Lead ${LEAD_ID} not found for user ${USER_ID}`);

  console.log(`Lead ${LEAD_ID}: ${before.companyName}`);
  console.log(`  BEFORE → industry=${show(before.industry)} | location=${show(before.location)} | size=${show(before.companySize)}`);

  const started = Date.now();
  const stats = await runVerifiedExtraction(USER_ID, LEAD_ID);
  console.log(`  extraction finished in ${((Date.now() - started) / 1000).toFixed(1)}s`, stats);

  const after = await db.getLead(LEAD_ID, USER_ID);
  console.log(`  AFTER  → industry=${show(after?.industry)} | location=${show(after?.location)} | size=${show(after?.companySize)}`);

  // What did the model actually return, independent of the fill-blanks-only rule?
  let profile: Record<string, string> | null = null;
  try {
    const parsed = JSON.parse(after?.verifiedExtract || "{}");
    profile = parsed.profile ?? null;
  } catch {
    profile = null;
  }
  console.log(`  extract.profile = ${profile ? JSON.stringify(profile) : "MISSING (no profile key!)"}`);

  const filled = ["industry", "location", "companySize"].filter(k => {
    const b = (before as Record<string, unknown>)[k];
    const a = (after as Record<string, unknown>)[k];
    return !(b && String(b).trim()) && !!(a && String(a).trim());
  });
  console.log(filled.length ? `  RESULT: promoted ${filled.join(", ")}` : "  RESULT: nothing promoted");
  process.exit(0);
}

main().catch(err => {
  console.error("FAILED:", err);
  process.exit(1);
});
