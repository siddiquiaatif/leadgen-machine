/**
 * Resend event webhook — the only source of proven deliverability in this app.
 *
 * Resend reports what the receiving mail server actually did with each message.
 * A permanent bounce proves the address is wrong; an accepted delivery proves it
 * is real. No amount of DNS inspection can establish either, which is why this
 * endpoint exists and why its verdicts outrank every other signal.
 *
 * Security: Resend signs each request with Svix headers. The signature is
 * verified over the RAW body before anything is trusted, because an unverified
 * endpoint would let anyone mark a competitor's address as invalid — or worse,
 * un-suppress an address that genuinely bounced.
 */

import crypto from "crypto";
import type { Request, Response } from "express";
import { recordBounce, recordComplaint, recordDelivered } from "./deliverabilityStore";
import { getDb, logActivity } from "./db";
import { leads } from "../drizzle/schema";
import { eq } from "drizzle-orm";

/** Events we act on. Others are acknowledged and ignored. */
type ResendEventType =
  | "email.sent"
  | "email.delivered"
  | "email.delivery_delayed"
  | "email.bounced"
  | "email.complained"
  | "email.opened"
  | "email.clicked";

interface ResendEvent {
  type: ResendEventType;
  created_at?: string;
  data?: {
    email_id?: string;
    to?: string[] | string;
    from?: string;
    subject?: string;
    bounce?: { type?: string; subType?: string; message?: string };
    // Older/alternate shapes seen in Resend payloads
    bounce_type?: string;
    reason?: string;
  };
}

/**
 * Verify the Svix signature Resend sends.
 *
 * Returns `{ ok: false }` on any mismatch. When no signing secret is configured
 * we refuse rather than accept: an unauthenticated writer to this endpoint could
 * corrupt the suppression list, and silently trusting it would be worse than
 * having no webhook at all.
 */
export function verifyResendSignature(opts: {
  rawBody: string;
  svixId?: string;
  svixTimestamp?: string;
  svixSignature?: string;
  secret?: string;
  toleranceSeconds?: number;
  nowMs?: number;
}): { ok: boolean; reason?: string } {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = opts;
  if (!secret) return { ok: false, reason: "No RESEND_WEBHOOK_SECRET configured" };
  if (!svixId || !svixTimestamp || !svixSignature) {
    return { ok: false, reason: "Missing Svix signature headers" };
  }

  // Reject stale timestamps so a captured request cannot be replayed later.
  const tolerance = opts.toleranceSeconds ?? 300;
  const ts = Number(svixTimestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: "Malformed timestamp" };
  const nowSec = Math.floor((opts.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - ts) > tolerance) return { ok: false, reason: "Timestamp outside tolerance" };

  // Svix secrets are "whsec_<base64>"; the base64 part is the raw HMAC key.
  const keyPart = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let key: Buffer;
  try {
    key = Buffer.from(keyPart, "base64");
  } catch {
    return { ok: false, reason: "Malformed signing secret" };
  }

  const signedPayload = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expected = crypto.createHmac("sha256", key).update(signedPayload).digest("base64");

  // The header may carry several space-separated versioned signatures.
  const provided = svixSignature.split(" ");
  for (const entry of provided) {
    const [version, sig] = entry.split(",");
    if (version !== "v1" || !sig) continue;
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return { ok: true };
  }
  return { ok: false, reason: "Signature mismatch" };
}

function firstRecipient(data: ResendEvent["data"]): string | undefined {
  if (!data?.to) return undefined;
  if (Array.isArray(data.to)) return data.to[0];
  return data.to;
}

/**
 * Find the lead this address belongs to, so a bounce is visible on the record it
 * concerns rather than in a global log nobody reads. Returns undefined when the
 * address is not a lead (e.g. owner test mail), in which case no activity is
 * written — inventing a userId would corrupt another user's feed.
 */
async function findLeadByEmail(email: string): Promise<{ leadId: number; userId: number } | undefined> {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db
    .select({ id: leads.id, userId: leads.userId })
    .from(leads)
    .where(eq(leads.email, email))
    .limit(1);
  const row = rows[0];
  return row ? { leadId: row.id, userId: row.userId } : undefined;
}

/**
 * Apply one event to the deliverability store.
 * Exported separately from the HTTP handler so it can be tested directly.
 */
export async function applyResendEvent(event: ResendEvent): Promise<{ handled: boolean; note: string }> {
  const to = firstRecipient(event.data);
  if (!to) return { handled: false, note: "Event carried no recipient address" };
  const messageId = event.data?.email_id;

  switch (event.type) {
    case "email.delivered": {
      await recordDelivered(to, messageId);
      return { handled: true, note: `Confirmed deliverable by real delivery: ${to}` };
    }
    case "email.bounced": {
      // Resend nests bounce detail; fall back to flatter shapes defensively.
      const bounceType = event.data?.bounce?.type ?? event.data?.bounce_type;
      const bounceSubType = event.data?.bounce?.subType;
      const message = event.data?.bounce?.message ?? event.data?.reason;
      const { hard } = await recordBounce({
        email: to,
        bounceType,
        bounceSubType,
        message,
        providerMessageId: messageId,
      });
      return {
        handled: true,
        note: hard
          ? `Confirmed invalid by permanent bounce, suppressed: ${to}`
          : `Temporary bounce recorded (address not disproven): ${to}`,
      };
    }
    case "email.complained": {
      await recordComplaint(to, messageId);
      return { handled: true, note: `Spam complaint — suppressed: ${to}` };
    }
    case "email.delivery_delayed": {
      // A delay is not evidence about the mailbox; record it as a soft signal.
      await recordBounce({
        email: to,
        bounceType: "Transient",
        bounceSubType: "DeliveryDelayed",
        message: "The receiving server delayed delivery. This does not mean the address is wrong.",
        providerMessageId: messageId,
      });
      return { handled: true, note: `Delivery delay recorded: ${to}` };
    }
    default:
      // sent/opened/clicked carry no deliverability verdict we need here.
      return { handled: false, note: `Ignored event type: ${event.type}` };
  }
}

/** Express handler mounted at POST /api/webhooks/resend. */
export async function handleResendWebhook(req: Request, res: Response): Promise<void> {
  // `express.raw` gives a Buffer; the signature must be checked over these exact
  // bytes, since re-serializing parsed JSON would change them and fail.
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : JSON.stringify(req.body ?? {});

  const verdict = verifyResendSignature({
    rawBody,
    svixId: req.header("svix-id") ?? undefined,
    svixTimestamp: req.header("svix-timestamp") ?? undefined,
    svixSignature: req.header("svix-signature") ?? undefined,
    secret: process.env.RESEND_WEBHOOK_SECRET,
  });

  if (!verdict.ok) {
    console.warn("[ResendWebhook] Rejected unverified request:", verdict.reason);
    res.status(401).json({ ok: false, error: `Unverified webhook: ${verdict.reason}` });
    return;
  }

  let event: ResendEvent;
  try {
    event = JSON.parse(rawBody) as ResendEvent;
  } catch {
    res.status(400).json({ ok: false, error: "Body was not valid JSON" });
    return;
  }

  try {
    const result = await applyResendEvent(event);
    if (result.handled) {
      console.log(`[ResendWebhook] ${result.note}`);
      // Surface hard verdicts in the activity feed so they are visible in-app.
      if (event.type === "email.bounced" || event.type === "email.complained") {
        try {
          const to = firstRecipient(event.data);
          const owner = to ? await findLeadByEmail(to) : undefined;
          if (owner) {
            await logActivity({
              userId: owner.userId,
              leadId: owner.leadId,
              type: `email_${event.type.split(".")[1]}`,
              detail: result.note,
            });
          }
        } catch { /* activity logging is best-effort */ }
      }
    }
    // Always 200 on a verified event — a non-2xx makes Resend retry forever.
    res.status(200).json({ ok: true, note: result.note });
  } catch (err) {
    console.error("[ResendWebhook] Failed to apply event:", err);
    // Signal a retry: our store failed, the event itself was legitimate.
    res.status(500).json({ ok: false, error: "Failed to record event" });
  }
}
