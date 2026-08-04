import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

/**
 * Opt-out mechanism.
 *
 * Three separate contracts are covered, because a break in any one of them
 * silently reintroduces the original compliance gap:
 *
 *  1. Tokens identify a recipient and cannot be forged.
 *  2. Every outreach send carries the footer AND the List-Unsubscribe headers,
 *     while transactional mail to the owner carries neither.
 *  3. The public route suppresses the address and answers honestly on failure.
 */

// A stable signing key: token signatures depend on it, so it must be set before
// the modules under test read ENV at import time.
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unsubscribe";

const recordUnsubscribe = vi.fn(async (_email: string) => ({ alreadySuppressed: false }));
const isSuppressed = vi.fn(async () => ({ suppressed: false, reason: "" }));
const recordSent = vi.fn(async () => {});

vi.mock("./deliverabilityStore", () => ({
  recordUnsubscribe: (email: string) => recordUnsubscribe(email),
  isSuppressed: () => isSuppressed(),
  recordSent: () => recordSent(),
}));

// The base URL comes from app settings, which needs no DB in these tests.
vi.mock("./outreachSettings", async importOriginal => {
  const actual = await importOriginal<typeof import("./outreachSettings")>();
  return { ...actual, getPublicBaseUrl: vi.fn(async () => "https://leadline.example.com") };
});

import { makeUnsubscribeToken, verifyUnsubscribeToken, normalizeEmail } from "./unsubscribeToken";
import { buildOptOutBlock, unsubscribeUrl } from "./outreachSettings";
import { handleUnsubscribeGet, handleUnsubscribePost } from "./unsubscribeRoute";
import { sendEmail } from "./emailSender";

/** Minimal express double capturing what the handler produced. */
function makeRes() {
  const captured: { status: number; body: unknown; type?: string } = { status: 200, body: undefined };
  const res = {
    status(code: number) { captured.status = code; return res; },
    type(t: string) { captured.type = t; return res; },
    send(body: unknown) { captured.body = body; return res; },
    json(body: unknown) { captured.body = body; return res; },
  };
  return { res: res as never, captured };
}

describe("unsubscribe tokens", () => {
  it("round-trips an address", () => {
    const token = makeUnsubscribeToken("Person@Example.COM");
    const verdict = verifyUnsubscribeToken(token);
    expect(verdict.ok).toBe(true);
    // Normalised, so the suppression key matches how addresses are stored.
    if (verdict.ok) expect(verdict.email).toBe("person@example.com");
  });

  it("rejects a token whose signature was tampered with", () => {
    const token = makeUnsubscribeToken("victim@example.com");
    const [payload, sig] = token.split(".");
    // Flip one hex char of the tag.
    const flipped = `${payload}.${sig[0] === "a" ? "b" : "a"}${sig.slice(1)}`;
    expect(verifyUnsubscribeToken(flipped).ok).toBe(false);
  });

  it("rejects a payload swapped for a different address", () => {
    // The attack this prevents: reusing a valid tag with someone else's address
    // to suppress a competitor's leads.
    const mine = makeUnsubscribeToken("mine@example.com");
    const tag = mine.split(".")[1];
    const otherPayload = Buffer.from("target@example.com", "utf8").toString("base64url");
    expect(verifyUnsubscribeToken(`${otherPayload}.${tag}`).ok).toBe(false);
  });

  it("rejects malformed and empty tokens without throwing", () => {
    for (const bad of ["", "   ", "nodot", "a.b.c", ".", "notbase64!!.abc"]) {
      expect(verifyUnsubscribeToken(bad).ok).toBe(false);
    }
    expect(verifyUnsubscribeToken(undefined).ok).toBe(false);
    expect(verifyUnsubscribeToken(null).ok).toBe(false);
  });

  it("has no expiry, so an old link still works", () => {
    // CAN-SPAM requires the mechanism to keep working well after the send; a
    // dead link leaves the recipient only the spam button. The token carries no
    // timestamp at all, so this is structural rather than time-dependent.
    const token = makeUnsubscribeToken("old@example.com");
    expect(token.split(".")).toHaveLength(2);
    expect(verifyUnsubscribeToken(token).ok).toBe(true);
  });

  it("normalizes addresses consistently", () => {
    expect(normalizeEmail("  MiXeD@Case.Com ")).toBe("mixed@case.com");
  });
});

describe("opt-out block", () => {
  it("builds a link the route can verify", () => {
    const url = unsubscribeUrl("https://leadline.example.com/", "lead@acme.com");
    expect(url.startsWith("https://leadline.example.com/unsubscribe?t=")).toBe(true);
    const token = decodeURIComponent(url.split("t=")[1]);
    const verdict = verifyUnsubscribeToken(token);
    expect(verdict.ok && verdict.email).toBe("lead@acme.com");
  });

  it("supplies both RFC 8058 headers", () => {
    const block = buildOptOutBlock("https://leadline.example.com", "lead@acme.com");
    expect(block.headers["List-Unsubscribe"]).toMatch(/^<https:\/\/leadline\.example\.com\/unsubscribe\?t=.+>$/);
    expect(block.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(block.text).toContain("unsubscribe");
    expect(block.html).toContain("unsubscribe here");
  });
});

describe("sendEmail opt-out wiring", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    process.env.RESEND_API_KEY = "test-key";
    process.env.EMAIL_FROM = "outreach@leadline.example.com";
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ id: "msg_1" }) });
    vi.stubGlobal("fetch", fetchMock);
    isSuppressed.mockResolvedValue({ suppressed: false, reason: "" });
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  function sentPayload() {
    return JSON.parse(fetchMock.mock.calls[0][1].body as string);
  }

  it("adds footer and headers to outreach mail", async () => {
    const result = await sendEmail({ to: "lead@acme.com", subject: "Hi", text: "Body copy", outreach: true });
    expect(result.ok).toBe(true);
    const payload = sentPayload();
    expect(payload.text).toContain("Body copy");
    expect(payload.text).toContain("/unsubscribe?t=");
    expect(payload.html).toContain("/unsubscribe?t=");
    expect(payload.headers["List-Unsubscribe"]).toBeTruthy();
    expect(payload.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("leaves transactional owner mail untouched", async () => {
    // An unsubscribe link in an internal alert would let the owner suppress
    // their own address and silence the product.
    await sendEmail({ to: "owner@leadline.example.com", subject: "Alert", text: "Hot lead" });
    const payload = sentPayload();
    expect(payload.text).not.toContain("/unsubscribe");
    expect(payload.headers).toBeUndefined();
  });

  it("still refuses suppressed addresses", async () => {
    isSuppressed.mockResolvedValue({ suppressed: true, reason: "Recipient unsubscribed" });
    const result = await sendEmail({ to: "gone@acme.com", subject: "Hi", text: "Body", outreach: true });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.suppressed).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("public opt-out route", () => {
  beforeEach(() => {
    recordUnsubscribe.mockReset();
    recordUnsubscribe.mockResolvedValue({ alreadySuppressed: false });
  });

  it("suppresses the address and confirms on GET", async () => {
    const token = makeUnsubscribeToken("lead@acme.com");
    const { res, captured } = makeRes();
    await handleUnsubscribeGet({ query: { t: token } } as never, res);
    expect(recordUnsubscribe).toHaveBeenCalledWith("lead@acme.com");
    expect(captured.status).toBe(200);
    expect(String(captured.body)).toContain("unsubscribed");
    expect(String(captured.body)).toContain("lead@acme.com");
  });

  it("says so when the address was already suppressed", async () => {
    recordUnsubscribe.mockResolvedValue({ alreadySuppressed: true });
    const { res, captured } = makeRes();
    await handleUnsubscribeGet({ query: { t: makeUnsubscribeToken("dup@acme.com") } } as never, res);
    expect(String(captured.body)).toContain("already");
  });

  it("rejects a forged token with 400 and suppresses nothing", async () => {
    const { res, captured } = makeRes();
    await handleUnsubscribeGet({ query: { t: "forged.deadbeef" } } as never, res);
    expect(captured.status).toBe(400);
    expect(recordUnsubscribe).not.toHaveBeenCalled();
  });

  it("reports failure rather than claiming a false success", async () => {
    // Telling someone they are unsubscribed when the write failed is the one
    // outcome worse than an error page: they stop reporting and keep receiving.
    recordUnsubscribe.mockRejectedValue(new Error("db down"));
    const { res, captured } = makeRes();
    await handleUnsubscribeGet({ query: { t: makeUnsubscribeToken("x@acme.com") } } as never, res);
    expect(captured.status).toBe(500);
    expect(String(captured.body)).not.toContain("have been unsubscribed");
  });

  it("handles one-click POST from a mail client", async () => {
    const token = makeUnsubscribeToken("oneclick@acme.com");
    const { res, captured } = makeRes();
    await handleUnsubscribePost({ query: { t: token }, body: {} } as never, res);
    expect(captured.status).toBe(200);
    expect(captured.body).toMatchObject({ ok: true });
    expect(recordUnsubscribe).toHaveBeenCalledWith("oneclick@acme.com");
  });

  it("accepts the token from a POST body too", async () => {
    const token = makeUnsubscribeToken("body@acme.com");
    const { res, captured } = makeRes();
    await handleUnsubscribePost({ query: {}, body: { t: token } } as never, res);
    expect(captured.status).toBe(200);
    expect(recordUnsubscribe).toHaveBeenCalledWith("body@acme.com");
  });
});
