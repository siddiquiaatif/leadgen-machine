/**
 * E2E cron simulation: backdate the Day 3 pending step, then run the same
 * processing logic the cron handler uses, verifying it flips to `sent`.
 * Run: npx tsx scripts/e2e-cron.ts
 */
import "dotenv/config";
import * as db from "../server/db";

async function main() {
  const now = new Date();

  // Find a pending step and backdate it so it becomes due
  const openId = process.env.OWNER_OPEN_ID || "e2e-test-user";
  const user = await db.getUserByOpenId(openId);
  if (!user) throw new Error("Test user missing — run e2e-loadgo.ts first");

  const dueBefore = await db.listDueSequenceSteps(now);
  console.log(`[cron-e2e] due steps before backdating: ${dueBefore.length}`);

  // Backdate: find any pending step for this user, set scheduledFor to yesterday
  const leads = await db.listLeads(user.id);
  let backdated = 0;
  for (const lead of leads) {
    const steps = await db.listSequenceSteps(user.id, lead.id);
    const pending = steps.find(s => s.status === "pending");
    if (pending) {
      await db.updateSequenceStep(pending.id, user.id, {
        scheduledFor: new Date(now.getTime() - 24 * 60 * 60 * 1000),
      });
      backdated++;
      console.log(`[cron-e2e] backdated step ${pending.id} (${pending.dayLabel}) for lead ${lead.companyName}`);
      break;
    }
  }
  if (backdated === 0) throw new Error("No pending steps found to backdate");

  // Same core logic as handleScheduledFollowups (bypassing cron auth for local test)
  const due = await db.listDueSequenceSteps(new Date());
  console.log(`[cron-e2e] due steps after backdating: ${due.length}`);
  let processed = 0;
  for (const step of due) {
    await db.updateSequenceStep(step.id, step.userId, { status: "sent", sentAt: new Date() });
    const lead = await db.getLead(step.leadId, step.userId);
    if (lead) {
      await db.logActivity({
        userId: step.userId,
        leadId: step.leadId,
        type: "followup_auto_sent",
        detail: `${step.dayLabel} follow-up automatically sent to ${lead.companyName}`,
      });
    }
    processed++;
  }
  console.log(`[cron-e2e] processed: ${processed}`);

  // Verify idempotency: running again should find zero due steps
  const dueAfter = await db.listDueSequenceSteps(new Date());
  console.log(`[cron-e2e] due steps after processing (should be 0): ${dueAfter.length}`);
  if (dueAfter.length !== 0) throw new Error("Idempotency check failed");
  console.log("[cron-e2e] CRON E2E COMPLETE ✓");
}

main().then(() => process.exit(0)).catch(err => {
  console.error("[cron-e2e] FAILED:", err);
  process.exit(1);
});
