import type { Express, Request, Response } from "express";
import { recordUnsubscribe } from "./deliverabilityStore";
import { verifyUnsubscribeToken } from "./unsubscribeToken";

/**
 * Public opt-out endpoint.
 *
 * Deliberately unauthenticated and server-rendered: the person clicking has no
 * account here, and asking a stranger to log in to stop receiving mail is both
 * hostile and non-compliant. It also stays outside the React app on purpose, so
 * an opt-out never depends on client-side JS loading or a bundle deploying
 * correctly.
 *
 * Two verbs, per RFC 8058:
 *  - GET  — a human clicked the footer link; suppress and show confirmation.
 *  - POST — a mail client (Gmail/Yahoo) performed a one-click unsubscribe on the
 *           recipient's behalf; suppress and answer 200 with no body to render.
 */

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Self-contained page: no CSS or JS from the app, so it renders under any failure. */
function page(opts: { title: string; heading: string; body: string; accent: string }): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(opts.title)}</title>
</head>
<body style="margin:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#111;">
  <div style="max-width:560px;margin:0 auto;padding:64px 20px;">
    <div style="background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:32px;">
      <div style="width:44px;height:44px;border-radius:22px;background:${opts.accent};margin-bottom:20px;"></div>
      <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;">${escapeHtml(opts.heading)}</h1>
      <div style="font-size:15px;line-height:1.6;color:#444;">${opts.body}</div>
    </div>
    <p style="text-align:center;font-size:12px;color:#9ca3af;margin-top:20px;">
      This page confirms your email preferences. You do not need an account.
    </p>
  </div>
</body>
</html>`;
}

function successPage(email: string, alreadySuppressed: boolean): string {
  return page({
    title: "Unsubscribed",
    heading: alreadySuppressed ? "You were already unsubscribed" : "You have been unsubscribed",
    accent: "#16a34a",
    body:
      `<p style="margin:0 0 12px;"><strong>${escapeHtml(email)}</strong> ${
        alreadySuppressed
          ? "was already on our do-not-contact list, and remains on it."
          : "has been added to our do-not-contact list."
      }</p>` +
      `<p style="margin:0;">No further emails will be sent to this address. ` +
      `Any follow-ups that were already scheduled will not go out.</p>`,
  });
}

function errorPage(reason: string): string {
  return page({
    title: "Unsubscribe link problem",
    heading: "We could not process this link",
    accent: "#dc2626",
    body:
      `<p style="margin:0 0 12px;">${escapeHtml(reason)}</p>` +
      `<p style="margin:0;">If you keep receiving unwanted email, reply to any message with ` +
      `the word "unsubscribe" and the address will be removed manually.</p>`,
  });
}

/** Shared by both verbs: verify, then suppress. */
async function applyOptOut(token: unknown) {
  const verdict = verifyUnsubscribeToken(typeof token === "string" ? token : undefined);
  if (!verdict.ok) return { ok: false as const, reason: verdict.reason };
  const { alreadySuppressed } = await recordUnsubscribe(verdict.email);
  return { ok: true as const, email: verdict.email, alreadySuppressed };
}

export async function handleUnsubscribeGet(req: Request, res: Response) {
  try {
    const result = await applyOptOut(req.query.t);
    if (!result.ok) {
      res.status(400).type("html").send(errorPage(result.reason));
      return;
    }
    res.status(200).type("html").send(successPage(result.email, result.alreadySuppressed));
  } catch (err) {
    console.error("[Unsubscribe] Failed to process opt-out:", err);
    // 500 rather than a fake success: the address was NOT suppressed, and
    // telling the recipient otherwise would be a lie they cannot act on.
    res.status(500).type("html").send(
      errorPage("Something went wrong on our side and your request was not saved. Please try again in a few minutes."),
    );
  }
}

/**
 * One-click unsubscribe. Mail providers expect 2xx and ignore the body; they
 * treat a non-2xx as a broken sender, so failures answer 500 honestly rather
 * than pretending.
 */
export async function handleUnsubscribePost(req: Request, res: Response) {
  const token =
    (typeof req.query.t === "string" ? req.query.t : undefined) ??
    (req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>).t : undefined);
  try {
    const result = await applyOptOut(token);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.reason });
      return;
    }
    res.status(200).json({ ok: true, alreadySuppressed: result.alreadySuppressed });
  } catch (err) {
    console.error("[Unsubscribe] Failed to process one-click opt-out:", err);
    res.status(500).json({ ok: false, error: "Could not process the unsubscribe request" });
  }
}

/** Registered before the Vite/static fallthrough so the SPA cannot swallow it. */
export function registerUnsubscribeRoutes(app: Express) {
  app.get("/unsubscribe", handleUnsubscribeGet);
  app.post("/unsubscribe", handleUnsubscribePost);
}
