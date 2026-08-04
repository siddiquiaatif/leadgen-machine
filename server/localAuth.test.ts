/**
 * Tests for the auth primitives. These are pure functions — no database, no
 * network — so they are fast and deterministic, and they cover the parts where a
 * quiet mistake would be a security hole rather than a visible bug.
 */
import { describe, expect, it } from "vitest";
import type { Request } from "express";
import {
  GOOGLE_STATE_COOKIE,
  LOCAL_SESSION_COOKIE,
  clearSessionCookieHeader,
  googleRedirectUri,
  hashPassword,
  mintToken,
  normalizeEmail,
  readCookie,
  requestBaseUrl,
  sessionCookieHeader,
  stateCookieHeader,
  synthesizeLocalOpenId,
  validatePassword,
  verifyPassword,
} from "./localAuth";

/** Minimal Request stand-in; only the fields the helpers read. */
function fakeReq(opts: {
  cookie?: string;
  host?: string;
  forwardedHost?: string;
  proto?: string;
  forwardedProto?: string;
}): Request {
  return {
    protocol: opts.proto ?? "http",
    headers: {
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      ...(opts.host ? { host: opts.host } : {}),
      ...(opts.forwardedHost ? { "x-forwarded-host": opts.forwardedHost } : {}),
      ...(opts.forwardedProto ? { "x-forwarded-proto": opts.forwardedProto } : {}),
    },
  } as unknown as Request;
}

describe("password hashing", () => {
  it("accepts the correct password", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
  });

  it("rejects a wrong password", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword("Correct horse battery", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("salts each hash, so identical passwords do not collide", async () => {
    const a = await hashPassword("same-password");
    const b = await hashPassword("same-password");
    expect(a).not.toBe(b);
    // Both must still verify — the salt travels inside the encoded hash.
    expect(await verifyPassword("same-password", a)).toBe(true);
    expect(await verifyPassword("same-password", b)).toBe(true);
  });

  it("stores parameters with the hash so cost can be raised later", async () => {
    const hash = await hashPassword("whatever");
    const [scheme, n, salt, digest] = hash.split("$");
    expect(scheme).toBe("scrypt");
    expect(Number(n)).toBeGreaterThan(0);
    expect(salt.length).toBeGreaterThan(0);
    expect(digest.length).toBeGreaterThan(0);
  });

  /**
   * A null hash is the marker of a Google-only account. It must read as "wrong
   * password", never as a match, or such an account could be entered with any
   * password at all.
   */
  it("never matches when no hash is stored", async () => {
    expect(await verifyPassword("anything", null)).toBe(false);
    expect(await verifyPassword("anything", undefined)).toBe(false);
    expect(await verifyPassword("", null)).toBe(false);
  });

  /** A corrupt row must fail closed rather than throw a 500 that leaks shape. */
  it("returns false for malformed stored hashes instead of throwing", async () => {
    for (const bad of [
      "",
      "not-a-hash",
      "scrypt$16384$onlythreeparts",
      "bcrypt$16384$aabb$ccdd",
      "scrypt$0$aabb$ccdd",
      "scrypt$abc$aabb$ccdd",
      "scrypt$16384$$",
    ]) {
      expect(await verifyPassword("anything", bad), `for ${JSON.stringify(bad)}`).toBe(false);
    }
  });
});

describe("password policy", () => {
  it("requires at least 8 characters", () => {
    expect(validatePassword("short")).toMatch(/8 characters/);
    expect(validatePassword("12345678")).toBeNull();
  });

  it("rejects absurdly long input", () => {
    expect(validatePassword("x".repeat(201))).toMatch(/under 200/);
  });
});

describe("tokens and identifiers", () => {
  it("mints unguessable, non-repeating tokens that fit the column", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const t = mintToken();
      expect(t).toMatch(/^[0-9a-f]{64}$/);
      expect(t.length).toBeLessThanOrEqual(128);
      expect(seen.has(t)).toBe(false);
      seen.add(t);
    }
  });

  /**
   * `openId` is NOT NULL and UNIQUE for Manus OAuth's sake. Local accounts get a
   * synthetic one, and the `local:` prefix keeps them out of the namespace the
   * platform SDK treats specially.
   */
  it("synthesises unique, clearly-labelled local openIds", () => {
    const a = synthesizeLocalOpenId();
    const b = synthesizeLocalOpenId();
    expect(a.startsWith("local:")).toBe(true);
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(64);
  });
});

describe("email normalisation", () => {
  it("lowercases and trims so one address cannot register twice", () => {
    expect(normalizeEmail("  Sam@Example.COM ")).toBe("sam@example.com");
  });
});

describe("cookie handling", () => {
  /**
   * `cookie-parser` is not installed, so `req.cookies` is always undefined and
   * the raw header must be parsed. Getting this wrong makes every request read
   * as signed-out while the code looks correct.
   */
  it("reads a cookie from the raw header", () => {
    const req = fakeReq({ cookie: `a=1; ${LOCAL_SESSION_COOKIE}=tok123; b=2` });
    expect(readCookie(req, LOCAL_SESSION_COOKIE)).toBe("tok123");
  });

  it("returns undefined when the header or cookie is absent", () => {
    expect(readCookie(fakeReq({}), LOCAL_SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(fakeReq({ cookie: "other=1" }), LOCAL_SESSION_COOKIE)).toBeUndefined();
  });

  it("marks the session cookie httpOnly so scripts cannot read it", () => {
    const header = sessionCookieHeader("tok", fakeReq({ proto: "https" }));
    expect(header).toContain("HttpOnly");
    expect(header).toContain(`${LOCAL_SESSION_COOKIE}=tok`);
  });

  /**
   * The app is previewed inside an iframe, where a Lax cookie is never sent —
   * hence SameSite=None. None requires Secure, so plain HTTP must fall back to
   * Lax rather than emit a cookie the browser silently drops.
   */
  it("uses SameSite=None with Secure over https, and Lax over http", () => {
    const secure = sessionCookieHeader("tok", fakeReq({ proto: "https" }));
    expect(secure).toContain("SameSite=None");
    expect(secure).toContain("Secure");

    const plain = sessionCookieHeader("tok", fakeReq({ proto: "http" }));
    expect(plain).toContain("SameSite=Lax");
    expect(plain).not.toContain("Secure");
  });

  it("honours x-forwarded-proto, since the app runs behind a proxy", () => {
    const header = sessionCookieHeader(
      "tok",
      fakeReq({ proto: "http", forwardedProto: "https,http" })
    );
    expect(header).toContain("Secure");
    expect(header).toContain("SameSite=None");
  });

  it("expires the cookie when clearing it", () => {
    const header = clearSessionCookieHeader(fakeReq({ proto: "https" }));
    expect(header).toContain("Max-Age=0");
  });

  it("keeps the oauth state cookie short-lived and httpOnly", () => {
    const header = stateCookieHeader("nonce", fakeReq({ proto: "https" }));
    expect(header).toContain(`${GOOGLE_STATE_COOKIE}=nonce`);
    expect(header).toContain("HttpOnly");
    const maxAge = Number(header.match(/Max-Age=(\d+)/)?.[1] ?? 0);
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(900);
  });

  it("uses a different cookie name than the Manus OAuth session", () => {
    // Sharing a name would let one stack silently evict the other's session.
    expect(LOCAL_SESSION_COOKIE).not.toBe("app_session_id");
  });
});

describe("redirect uri derivation", () => {
  /**
   * Google compares redirect_uri byte-for-byte between the authorize call and the
   * token exchange, and this app is served from two production domains. Deriving
   * it from the request is what allows both to work from one code path.
   */
  it("derives the base url from the forwarded host and proto", () => {
    const req = fakeReq({
      host: "internal:3000",
      forwardedHost: "leadg.manus.space",
      forwardedProto: "https",
    });
    expect(requestBaseUrl(req)).toBe("https://leadg.manus.space");
  });

  it("falls back to the Host header when there is no proxy header", () => {
    expect(requestBaseUrl(fakeReq({ host: "localhost:3000" }))).toBe("http://localhost:3000");
  });

  it("builds the exact callback path registered in the Google console", () => {
    const req = fakeReq({ forwardedHost: "leadg.manus.space", forwardedProto: "https" });
    expect(googleRedirectUri(req)).toBe("https://leadg.manus.space/api/auth/callback/google");
  });
});
