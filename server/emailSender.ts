/**
 * Real email delivery via Resend (https://resend.com).
 * Uses plain fetch — no SDK dependency. Gracefully reports when not configured.
 *
 * Every send passes through the deliverability store, for two reasons:
 *  1. Addresses proven bad by a previous permanent bounce are refused here, so a
 *     known-dead address can never be retried and erode sender reputation.
 *  2. Each accepted send is recorded, giving the Resend webhook a row to attach
 *     its delivered/bounced verdict to. That verdict is the only real proof of
 *     deliverability this system has.
 */

import { isSuppressed, recordSent } from "./deliverabilityStore";
import { buildOptOutBlock, getPublicBaseUrl } from "./outreachSettings";

export type SendEmailResult =
  | { ok: true; id: string }
  | { ok: false; reason: string; suppressed?: boolean };

export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

function textToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#111;white-space:pre-wrap;">${escaped}</div>`;
}

/** Extract "Subject: ..." first line if present; returns [subject, body]. */
export function splitSubject(message: string, fallbackSubject: string): [string, string] {
  const lines = message.split(/\r?\n/);
  const first = lines[0]?.trim() ?? "";
  const m = first.match(/^subject\s*:\s*(.+)$/i);
  if (m) {
    return [m[1].trim(), lines.slice(1).join("\n").trim()];
  }
  return [fallbackSubject, message];
}

export async function sendEmail(opts: {
  to: string;
  subject: string;
  text: string;
  /** Skip the suppression check. Only for transactional mail to the app owner. */
  bypassSuppression?: boolean;
  /**
   * Cold outreach to a lead, as opposed to transactional mail to the owner.
   *
   * When true, the message gets a visible unsubscribe footer and the
   * `List-Unsubscribe` headers. Defaults to false so alert and test mail sent to
   * the owner never carries a link that would suppress their own address.
   */
  outreach?: boolean;
}): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    return { ok: false, reason: "Email sending not configured (missing RESEND_API_KEY or EMAIL_FROM)" };
  }

  // Refuse addresses a real bounce or complaint already disqualified. Sending
  // again to a permanently-bounced address is what gets domains blocklisted.
  if (!opts.bypassSuppression) {
    try {
      const s = await isSuppressed(opts.to);
      if (s.suppressed) {
        return {
          ok: false,
          suppressed: true,
          reason: `Not sent — this address is suppressed: ${s.reason}`,
        };
      }
    } catch (err) {
      // A suppression-store outage must not silently disable the guard, but it
      // also must not block legitimate sending. Log loudly and continue.
      console.warn("[Email] Suppression check failed, proceeding with send:", err);
    }
  }

  // Cold outreach must always carry a way out. Assembled here rather than at the
  // call sites so that a future send path cannot forget it.
  let text = opts.text;
  let html = textToHtml(opts.text);
  let listHeaders: Record<string, string> | undefined;
  if (opts.outreach) {
    try {
      const baseUrl = await getPublicBaseUrl();
      const optOut = buildOptOutBlock(baseUrl, opts.to);
      text = `${opts.text}${optOut.text}`;
      html = `${textToHtml(opts.text)}${optOut.html}`;
      listHeaders = optOut.headers;
    } catch (err) {
      // Never send outreach without an opt-out: that is the exact compliance
      // failure this exists to prevent. Refuse instead of degrading silently.
      console.error("[Email] Could not build unsubscribe link, refusing to send outreach:", err);
      return { ok: false, reason: "Not sent — could not build an unsubscribe link for this message" };
    }
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [opts.to],
      subject: opts.subject,
      text,
      html,
      ...(listHeaders ? { headers: listHeaders } : {}),
    }),
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const j = (await res.json()) as { message?: string };
      if (j.message) detail = j.message;
    } catch { /* ignore */ }
    return { ok: false, reason: `Resend error: ${detail}` };
  }
  const data = (await res.json()) as { id: string };

  // Record the attempt so the webhook's verdict has somewhere to land.
  try {
    await recordSent(opts.to, data.id);
  } catch (err) {
    console.warn("[Email] Failed to record send attempt:", err);
  }

  return { ok: true, id: data.id };
}
