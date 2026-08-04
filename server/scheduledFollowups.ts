import type { Request, Response } from "express";
import * as db from "./db";
import { notifyOwner } from "./_core/notification";
import { sdk } from "./_core/sdk";
import { isEmailConfigured, sendEmail } from "./emailSender";
import { getTemplateForUser, renderTemplate, varsFromLead, type TemplateKey } from "./templateEngine";
import { getFollowupDailyCap } from "./outreachSettings";

function templateKeyForStep(dayLabel: string): TemplateKey | null {
  if (/day\s*3/i.test(dayLabel)) return "followup_day3";
  if (/day\s*7/i.test(dayLabel)) return "followup_day7";
  return null;
}

/* ------------------------------------------------------------------ *
 * Send pacing.
 *
 * The burst risk in this app lives here and nowhere else. Bulk "start
 * sequence" writes Day 1 as sent and schedules Day 3/7 without sending, so no
 * user action can produce a flood. But once a few hundred leads have live
 * sequences, a single cron tick finds every step due at once and, before this
 * change, pushed them all to Resend back-to-back from one domain. Hundreds of
 * near-simultaneous cold emails from a single sending domain is the classic
 * spam-filter trigger, and it is invisible: nobody is watching at 3am.
 *
 * Two independent brakes:
 *  - a per-user daily ceiling, so one busy account cannot burn the domain
 *  - a randomised gap between sends, so traffic looks human rather than scripted
 * ------------------------------------------------------------------ */

/** Randomised delay between two sends. Range chosen to spread ~200 sends over hours. */
const JITTER_MIN_MS = 4_000;
const JITTER_MAX_MS = 20_000;

/**
 * Wall-clock budget for one tick.
 *
 * Production runs on Autoscale with a 180s request timeout. If the handler
 * exceeds that, the runtime kills it mid-loop — after some steps were already
 * marked `sent`. Stopping voluntarily at 120s leaves headroom and keeps
 * remaining steps `pending` so the next tick picks them up cleanly.
 */
const TICK_BUDGET_MS = 120_000;

/** Vitest sets this; sleeping in tests would make the suite take minutes. */
function jitterEnabled(): boolean {
  return process.env.NODE_ENV !== "test" && process.env.VITEST !== "true";
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function pauseBetweenSends(): Promise<void> {
  if (!jitterEnabled()) return;
  const ms = JITTER_MIN_MS + Math.floor(Math.random() * (JITTER_MAX_MS - JITTER_MIN_MS + 1));
  await sleep(ms);
}

/**
 * Cron callback — POST /api/scheduled/followups
 * Automatically sends due follow-up steps (Day 3, Day 7) across all users.
 * Idempotent: only touches steps still `pending` whose scheduledFor <= now.
 *
 * Steps deferred by the daily cap or the tick budget are left `pending`, so they
 * are sent by a later tick rather than lost.
 */
export async function handleScheduledFollowups(req: Request, res: Response) {
  try {
    const user = await sdk.authenticateRequest(req);
    if (!user.isCron) {
      res.status(403).json({ error: "This endpoint can only be called by scheduled tasks" });
      return;
    }
  } catch {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const now = new Date();
  const startedAt = Date.now();
  let processed = 0;
  let emailsSent = 0;
  let deferredByCap = 0;
  let deferredByBudget = 0;
  const errors: string[] = [];

  try {
    const dailyCap = await getFollowupDailyCap();
    // Sends already made today, per user, counted once up front and then
    // tracked in memory. Reading it per step would be a query per send.
    const sentTodayByUser = new Map<number, number>();
    const cappedUsers = new Set<number>();

    const due = await db.listDueSequenceSteps(now);
    for (const step of due) {
      try {
        // Stop cleanly before the platform's request timeout can kill us
        // mid-step. Remaining steps stay pending for the next tick.
        if (Date.now() - startedAt > TICK_BUDGET_MS) {
          deferredByBudget = due.length - processed - deferredByCap;
          break;
        }

        const lead = await db.getLead(step.leadId, step.userId);
        // Really deliver the follow-up by email when configured and the lead has an address.
        let deliveredVia = "";
        const wantsEmail = Boolean(lead?.email && isEmailConfigured() && step.body);

        // Enforce the ceiling before generating or sending anything. Only real
        // email sends count against it — steps with no address consume no quota.
        if (wantsEmail && dailyCap > 0) {
          if (!sentTodayByUser.has(step.userId)) {
            sentTodayByUser.set(step.userId, await db.countFollowupEmailsSentToday(step.userId, now));
          }
          const alreadySent = sentTodayByUser.get(step.userId) ?? 0;
          if (alreadySent >= dailyCap) {
            // Leave the step pending: it is deferred, not skipped.
            cappedUsers.add(step.userId);
            deferredByCap++;
            continue;
          }
        }

        if (lead?.email && wantsEmail) {
          let subject = step.subject || `Following up — ${lead.companyName}`;
          let body = step.body;
          // Feature 20/21: use the customized follow-up template (product-specific first, then account-level).
          try {
            const key = templateKeyForStep(step.dayLabel);
            if (key) {
              const tpl = await getTemplateForUser(step.userId, key, lead.productId);
              if (tpl.isCustomized) {
                const product = await db.getProduct(lead.productId, step.userId);
                const rendered = renderTemplate({ subject: tpl.subject, body: tpl.body }, varsFromLead(lead, product ?? undefined, null));
                if (rendered.subject) subject = rendered.subject;
                body = rendered.body;
              }
            }
          } catch { /* fall back to AI copy */ }
          // Space this send out from the previous one.
          if (emailsSent > 0) await pauseBetweenSends();
          const result = await sendEmail({
            to: lead.email,
            subject,
            text: body!,
            // Cold outreach: adds the unsubscribe footer and List-Unsubscribe headers.
            outreach: true,
          });
          emailsSent++;
          sentTodayByUser.set(step.userId, (sentTodayByUser.get(step.userId) ?? 0) + 1);
          if (result.ok) deliveredVia = ` (delivered by email to ${lead.email})`;
          else deliveredVia = ` (email delivery failed: ${result.reason}; marked sent)`;
        }
        await db.updateSequenceStep(step.id, step.userId, { status: "sent", sentAt: now });
        if (lead) {
          await db.logActivity({
            userId: step.userId,
            leadId: step.leadId,
            type: "followup_auto_sent",
            detail: `${step.dayLabel} follow-up automatically sent to ${lead.companyName}${deliveredVia}`,
          });
        }
        processed++;
      } catch (err) {
        errors.push(`step ${step.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (processed > 0) {
      notifyOwner({
        title: `Follow-up engine: ${processed} follow-up${processed === 1 ? "" : "s"} sent`,
        content: `The automatic follow-up cron sent ${processed} scheduled follow-up message${processed === 1 ? "" : "s"} (Day 3 / Day 7 steps) at ${now.toUTCString()}.`,
      }).catch(() => {});
    }

    if (deferredByCap > 0) {
      notifyOwner({
        title: `Follow-up engine: ${deferredByCap} follow-up${deferredByCap === 1 ? "" : "s"} held back by the daily send cap`,
        content: `${deferredByCap} due follow-up${deferredByCap === 1 ? "" : "s"} across ${cappedUsers.size} account${cappedUsers.size === 1 ? "" : "s"} were not sent because the ${dailyCap}/day per-account send cap was reached. They remain scheduled and will go out on the next run. Raise the cap in Settings if this is expected volume.`,
      }).catch(() => {});
    }

    res.json({
      ok: true,
      processed,
      emailsSent,
      dailyCap,
      deferredByCap,
      deferredByBudget,
      errors,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}
