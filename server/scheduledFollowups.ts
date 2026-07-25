import type { Request, Response } from "express";
import * as db from "./db";
import { notifyOwner } from "./_core/notification";
import { sdk } from "./_core/sdk";
import { isEmailConfigured, sendEmail } from "./emailSender";
import { getTemplateForUser, renderTemplate, varsFromLead, type TemplateKey } from "./templateEngine";

function templateKeyForStep(dayLabel: string): TemplateKey | null {
  if (/day\s*3/i.test(dayLabel)) return "followup_day3";
  if (/day\s*7/i.test(dayLabel)) return "followup_day7";
  return null;
}

/**
 * Cron callback — POST /api/scheduled/followups
 * Automatically sends due follow-up steps (Day 3, Day 7) across all users.
 * Idempotent: only touches steps still `pending` whose scheduledFor <= now.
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
  let processed = 0;
  const errors: string[] = [];

  try {
    const due = await db.listDueSequenceSteps(now);
    for (const step of due) {
      try {
        const lead = await db.getLead(step.leadId, step.userId);
        // Really deliver the follow-up by email when configured and the lead has an address.
        let deliveredVia = "";
        if (lead?.email && isEmailConfigured() && step.body) {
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
          const result = await sendEmail({
            to: lead.email,
            subject,
            text: body,
          });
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

    res.json({ ok: true, processed, errors });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}
