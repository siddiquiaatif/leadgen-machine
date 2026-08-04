/**
 * Cryptographic primitives for local email/password auth.
 *
 * Deliberately built on Node's own `crypto` rather than bcrypt/argon2: those are
 * native addons, and this app deploys into a Node-only build image where a
 * compiled dependency is a deployment risk for no security gain. `scrypt` is
 * memory-hard, ships in the standard library, and is a sanctioned password KDF.
 */
import {
  randomBytes,
  randomUUID,
  scrypt as scryptCb,
  timingSafeEqual,
  type ScryptOptions,
} from "crypto";
import type { Request } from "express";
import * as cookie from "cookie";

/**
 * `promisify` picks the callback-only overload of `scrypt`, which leaves no way
 * to pass cost parameters. Wrapping it by hand keeps `ScryptOptions` typed.
 */
function scrypt(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

/** Cost parameters. N=16384 keeps a hash around 50-100ms on shared vCPU. */
const SCRYPT_N = 16384;
const SCRYPT_KEYLEN = 32;
const SALT_BYTES = 16;

/**
 * Session cookie name. Intentionally NOT the Manus OAuth cookie
 * (`app_session_id`) — the two stacks coexist, and sharing a name would let a
 * local sign-in silently evict a Manus session or vice versa.
 */
export const LOCAL_SESSION_COOKIE = "leadline_session";

/** One-time nonce binding a Google sign-in to the browser that started it. */
export const GOOGLE_STATE_COOKIE = "leadline_oauth_state";

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
export const EMAIL_VERIFY_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours
/** Deliberately short: a reset link is a live key to the account. */
export const PASSWORD_RESET_TTL_MS = 1000 * 60 * 60; // 1 hour

/**
 * Hash a password as `scrypt$N$salt$hash`. The parameters travel with the hash
 * so cost can be raised later without invalidating existing passwords.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N });
  return `scrypt$${SCRYPT_N}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

/**
 * Verify a password against a stored hash.
 *
 * Returns false rather than throwing on a malformed or unrecognised hash: a
 * corrupt row should read as "wrong password", never as a 500 that reveals the
 * shape of the stored credential.
 */
export async function verifyPassword(
  password: string,
  stored: string | null | undefined
): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  if (!Number.isFinite(N) || N <= 0) return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[2], "hex");
    expected = Buffer.from(parts[3], "hex");
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;
  let derived: Buffer;
  try {
    derived = await scrypt(password, salt, expected.length, { N });
  } catch {
    return false;
  }
  // Constant-time compare so response timing cannot be used as an oracle.
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

/** 32 bytes of entropy, hex-encoded to 64 chars — fits varchar(128). */
export function mintToken(): string {
  return randomBytes(32).toString("hex");
}

/**
 * `openId` on the users table is NOT NULL and UNIQUE because it exists for Manus
 * OAuth. A local registrant has no Manus identity, so one is synthesised. The
 * `local:` prefix makes the account's origin legible in the database, and
 * matters because `sdk.authenticateRequest` treats certain openId prefixes
 * specially — a local account must never collide with that namespace.
 */
export function synthesizeLocalOpenId(): string {
  return `local:${randomUUID()}`;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Password policy. Length is the only requirement that reliably correlates with
 * strength, so complexity rules that push users toward `Password1!` are omitted
 * on purpose.
 */
export function validatePassword(password: string): string | null {
  if (password.length < 8) return "Password must be at least 8 characters";
  if (password.length > 200) return "Password must be under 200 characters";
  return null;
}

function isSecureRequest(req: Request): boolean {
  if (req.protocol === "https") return true;
  const proto = req.headers["x-forwarded-proto"];
  if (!proto) return false;
  const list = Array.isArray(proto) ? proto : String(proto).split(",");
  return list.some(p => p.trim().toLowerCase() === "https");
}

/**
 * `SameSite=None` is required because the app is previewed inside an iframe on
 * Manus, where a Lax cookie would never be sent. None demands Secure, so plain
 * HTTP (local dev) falls back to Lax rather than emitting a cookie the browser
 * would silently reject.
 */
export function sessionCookieHeader(token: string, req: Request): string {
  const secure = isSecureRequest(req);
  return cookie.serialize(LOCAL_SESSION_COOKIE, token, {
    httpOnly: true,
    path: "/",
    sameSite: secure ? "none" : "lax",
    secure,
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookieHeader(req: Request): string {
  const secure = isSecureRequest(req);
  return cookie.serialize(LOCAL_SESSION_COOKIE, "", {
    httpOnly: true,
    path: "/",
    sameSite: secure ? "none" : "lax",
    secure,
    maxAge: 0,
  });
}

export function stateCookieHeader(nonce: string, req: Request): string {
  const secure = isSecureRequest(req);
  return cookie.serialize(GOOGLE_STATE_COOKIE, nonce, {
    httpOnly: true,
    path: "/",
    sameSite: secure ? "none" : "lax",
    secure,
    maxAge: 600, // 10 minutes: long enough to sign in, short enough to not linger
  });
}

export function clearStateCookieHeader(req: Request): string {
  const secure = isSecureRequest(req);
  return cookie.serialize(GOOGLE_STATE_COOKIE, "", {
    httpOnly: true,
    path: "/",
    sameSite: secure ? "none" : "lax",
    secure,
    maxAge: 0,
  });
}

/**
 * Read a cookie from the raw header.
 *
 * `cookie-parser` is not installed, so `req.cookies` is always undefined. Using
 * it would make every request silently read as signed-out — a bug that looks
 * like "auth is broken" while the code appears correct.
 */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  try {
    const jar = cookie.parse(header);
    const value = jar[name];
    return value === undefined ? undefined : value;
  } catch {
    return undefined;
  }
}

/**
 * Absolute base URL of the incoming request, honouring the proxy headers the
 * platform sets.
 *
 * Google compares `redirect_uri` byte-for-byte between the authorize call and
 * the token exchange, and the app is served from two production domains. Both
 * requirements are met by deriving the origin from the request rather than
 * hardcoding one.
 */
export function requestBaseUrl(req: Request): string {
  const forwardedHost = req.headers["x-forwarded-host"];
  const host =
    (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ||
    req.headers.host ||
    "localhost:3000";
  const proto = isSecureRequest(req) ? "https" : "http";
  return `${proto}://${host}`;
}

export function googleRedirectUri(req: Request): string {
  return `${requestBaseUrl(req)}/api/auth/callback/google`;
}
