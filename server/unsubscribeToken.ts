import { createHmac, timingSafeEqual } from "crypto";
import { ENV } from "./_core/env";

/**
 * Stateless opt-out tokens.
 *
 * Every outreach email needs a link that identifies the recipient without
 * anyone having to be logged in. Two properties matter more than elegance:
 *
 * 1. The link must not be forgeable. A bare `?email=` parameter would let
 *    anyone suppress a competitor's leads by guessing addresses, so the
 *    address is accompanied by an HMAC keyed with the app's own secret.
 * 2. The link must never expire. CAN-SPAM requires the opt-out mechanism to
 *    keep working for at least 30 days after a send, and recipients routinely
 *    unsubscribe from mail that has sat unread for months. A link that returns
 *    an error is worse than no link at all — the recipient's only remaining
 *    action is the spam button, which is exactly the outcome to avoid. So
 *    there is deliberately no timestamp and no expiry in this scheme.
 *
 * The token carries the address itself, so verifying it needs no database
 * lookup: the opt-out route works even if the lead row was deleted.
 */

/** Signing key. Reuses JWT_SECRET — no additional secret to provision. */
function signingKey(): string {
  return ENV.cookieSecret;
}

function b64urlEncode(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function b64urlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

/** Addresses are compared and stored lower-cased everywhere in the app. */
export function normalizeEmail(email: string): string {
  return (email || "").trim().toLowerCase();
}

/**
 * Truncated to 32 hex chars. That is 128 bits of tag — far beyond what an
 * online guessing attack against a single address could reach — and it keeps
 * the URL short enough that mail clients do not wrap or mangle it.
 */
function signature(email: string): string {
  return createHmac("sha256", signingKey()).update(email, "utf8").digest("hex").slice(0, 32);
}

/** Build the opaque token for one address. */
export function makeUnsubscribeToken(email: string): string {
  const normalized = normalizeEmail(email);
  return `${b64urlEncode(normalized)}.${signature(normalized)}`;
}

export type TokenVerdict =
  | { ok: true; email: string }
  | { ok: false; reason: string };

/**
 * Recover the address from a token, refusing anything tampered with.
 *
 * Returns a reason rather than throwing, because the caller renders it to a
 * stranger on a public page and must not leak a stack trace.
 */
export function verifyUnsubscribeToken(token: string | undefined | null): TokenVerdict {
  if (!signingKey()) {
    // Without a key every signature would validate against an empty secret,
    // which would make the endpoint an open suppression tool. Fail closed.
    return { ok: false, reason: "Unsubscribe links are not configured on this server" };
  }
  const raw = (token || "").trim();
  if (!raw) return { ok: false, reason: "This unsubscribe link is missing its token" };

  const parts = raw.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, reason: "This unsubscribe link is malformed" };
  }
  const [encoded, provided] = parts;

  let email: string;
  try {
    email = normalizeEmail(b64urlDecode(encoded));
  } catch {
    return { ok: false, reason: "This unsubscribe link is malformed" };
  }
  if (!email || !email.includes("@")) {
    return { ok: false, reason: "This unsubscribe link does not contain a valid address" };
  }

  const expected = signature(email);
  // Compare in constant time. Lengths must match first: timingSafeEqual throws
  // on a length mismatch, which would itself be an observable difference.
  if (provided.length !== expected.length) {
    return { ok: false, reason: "This unsubscribe link is not valid" };
  }
  if (!timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"))) {
    return { ok: false, reason: "This unsubscribe link is not valid" };
  }
  return { ok: true, email };
}
