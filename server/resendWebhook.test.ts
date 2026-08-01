import { describe, expect, it } from "vitest";
import crypto from "crypto";
import { verifyResendSignature } from "./resendWebhook";

/**
 * These tests exercise the signature gate with the REAL configured
 * RESEND_WEBHOOK_SECRET, because the whole security value of the endpoint is
 * that a forged request cannot change an address's deliverability verdict.
 */

const SECRET = process.env.RESEND_WEBHOOK_SECRET;

/** Produce a valid Svix signature the way Resend does. */
function sign(secret: string, id: string, ts: string, body: string): string {
  const keyPart = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  const key = Buffer.from(keyPart, "base64");
  const digest = crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
  return `v1,${digest}`;
}

describe("Resend webhook signature verification", () => {
  it("has a signing secret configured in this environment", () => {
    expect(SECRET, "RESEND_WEBHOOK_SECRET must be set").toBeTruthy();
    // Resend/Svix secrets are base64 after the whsec_ prefix.
    expect(SECRET!.length).toBeGreaterThan(8);
  });

  it("accepts a correctly signed payload using the real configured secret", () => {
    const body = JSON.stringify({ type: "email.delivered", data: { to: ["a@b.com"], email_id: "m1" } });
    const id = "msg_test_1";
    const ts = String(Math.floor(Date.now() / 1000));
    const result = verifyResendSignature({
      rawBody: body,
      svixId: id,
      svixTimestamp: ts,
      svixSignature: sign(SECRET!, id, ts, body),
      secret: SECRET,
    });
    expect(result.ok, result.reason).toBe(true);
  });

  it("rejects a payload whose body was tampered with after signing", () => {
    const original = JSON.stringify({ type: "email.bounced", data: { to: ["real@corp.com"] } });
    const id = "msg_test_2";
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = sign(SECRET!, id, ts, original);
    // Attacker swaps in a different victim address, keeping the old signature.
    const tampered = JSON.stringify({ type: "email.bounced", data: { to: ["victim@corp.com"] } });
    const result = verifyResendSignature({
      rawBody: tampered,
      svixId: id,
      svixTimestamp: ts,
      svixSignature: signature,
      secret: SECRET,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a signature made with the wrong secret", () => {
    const body = JSON.stringify({ type: "email.delivered", data: { to: ["a@b.com"] } });
    const id = "msg_test_3";
    const ts = String(Math.floor(Date.now() / 1000));
    const wrong = "whsec_" + Buffer.from("not-the-real-secret").toString("base64");
    const result = verifyResendSignature({
      rawBody: body,
      svixId: id,
      svixTimestamp: ts,
      svixSignature: sign(wrong, id, ts, body),
      secret: SECRET,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects replayed requests with a stale timestamp", () => {
    const body = JSON.stringify({ type: "email.bounced", data: { to: ["a@b.com"] } });
    const id = "msg_test_4";
    const staleTs = String(Math.floor(Date.now() / 1000) - 3600); // an hour old
    const result = verifyResendSignature({
      rawBody: body,
      svixId: id,
      svixTimestamp: staleTs,
      svixSignature: sign(SECRET!, id, staleTs, body),
      secret: SECRET,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/tolerance/i);
  });

  it("refuses everything when no secret is configured rather than trusting the caller", () => {
    const body = JSON.stringify({ type: "email.bounced", data: { to: ["a@b.com"] } });
    const result = verifyResendSignature({
      rawBody: body,
      svixId: "id",
      svixTimestamp: String(Math.floor(Date.now() / 1000)),
      svixSignature: "v1,anything",
      secret: undefined,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no resend_webhook_secret/i);
  });

  it("rejects requests missing the Svix headers entirely", () => {
    const result = verifyResendSignature({ rawBody: "{}", secret: SECRET });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/missing/i);
  });
});
