/**
 * Real email delivery via Resend (https://resend.com).
 * Uses plain fetch — no SDK dependency. Gracefully reports when not configured.
 */

export type SendEmailResult =
  | { ok: true; id: string }
  | { ok: false; reason: string };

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
}): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    return { ok: false, reason: "Email sending not configured (missing RESEND_API_KEY or EMAIL_FROM)" };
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
      text: opts.text,
      html: textToHtml(opts.text),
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
  return { ok: true, id: data.id };
}
