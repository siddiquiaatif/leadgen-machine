/**
 * Database helpers for local auth. Thin wrappers returning raw Drizzle rows,
 * matching the convention in `server/db.ts`.
 */
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import {
  authAccounts,
  authSessions,
  authTokens,
  users,
  type InsertUser,
} from "../drizzle/schema";
import { getDb } from "./db";
import {
  SESSION_TTL_MS,
  mintToken,
  normalizeEmail,
  synthesizeLocalOpenId,
} from "./localAuth";

/** Every helper needs a live connection; `getDb()` returns null without one. */
async function db() {
  const conn = await getDb();
  if (!conn) throw new Error("Database not configured");
  return conn;
}

export async function findUserByEmail(email: string) {
  const conn = await db();
  const rows = await conn
    .select()
    .from(users)
    .where(eq(users.email, normalizeEmail(email)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findUserById(id: number) {
  const conn = await db();
  const rows = await conn.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * Create an email/password account. `openId` is synthesised because the column
 * is NOT NULL and UNIQUE for Manus OAuth's benefit.
 */
export async function createLocalUser(input: {
  email: string;
  name: string | null;
  passwordHash: string;
  phone?: string | null;
}) {
  const conn = await db();
  const row: InsertUser = {
    openId: synthesizeLocalOpenId(),
    email: normalizeEmail(input.email),
    name: input.name,
    passwordHash: input.passwordHash,
    phone: input.phone ?? null,
    loginMethod: "password",
    emailVerified: 0,
  };
  await conn.insert(users).values(row);
  const created = await findUserByEmail(input.email);
  if (!created) throw new Error("User creation failed");
  return created;
}

/**
 * Create a user for a Google sign-in with no pre-existing row. `emailVerified`
 * is 1 because Google asserted the address — requiring a second proof of an
 * address the provider already verified is friction with no security value.
 */
export async function createOAuthUser(input: {
  email: string;
  name: string | null;
}) {
  const conn = await db();
  const row: InsertUser = {
    openId: synthesizeLocalOpenId(),
    email: normalizeEmail(input.email),
    name: input.name,
    loginMethod: "google",
    emailVerified: 1,
  };
  await conn.insert(users).values(row);
  const created = await findUserByEmail(input.email);
  if (!created) throw new Error("User creation failed");
  return created;
}

export async function setPasswordHash(userId: number, passwordHash: string) {
  const conn = await db();
  await conn.update(users).set({ passwordHash }).where(eq(users.id, userId));
}

export async function markEmailVerified(userId: number) {
  const conn = await db();
  await conn.update(users).set({ emailVerified: 1 }).where(eq(users.id, userId));
}

export async function touchLastSignedIn(userId: number) {
  const conn = await db();
  await conn
    .update(users)
    .set({ lastSignedIn: new Date() })
    .where(eq(users.id, userId));
}

export async function updateProfile(
  userId: number,
  fields: { name?: string | null; phone?: string | null }
) {
  const conn = await db();
  await conn.update(users).set(fields).where(eq(users.id, userId));
}

// ---------------------------------------------------------------- sessions

export async function createSession(input: {
  userId: number;
  userAgent?: string | null;
  ipAddress?: string | null;
}) {
  const conn = await db();
  const token = mintToken();
  await conn.insert(authSessions).values({
    userId: input.userId,
    token,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    userAgent: input.userAgent ?? null,
    ipAddress: input.ipAddress ?? null,
  });
  return token;
}

/**
 * Resolve a session token to its user, or null.
 *
 * The expiry is enforced in the query rather than checked afterwards, so an
 * expired row can never be read as valid by a caller that forgets to look.
 */
export async function findUserBySessionToken(token: string) {
  if (!token) return null;
  const conn = await db();
  const rows = await conn
    .select({ user: users })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(
      and(eq(authSessions.token, token), gt(authSessions.expiresAt, new Date()))
    )
    .limit(1);
  return rows[0]?.user ?? null;
}

export async function deleteSession(token: string) {
  const conn = await db();
  await conn.delete(authSessions).where(eq(authSessions.token, token));
}

/**
 * Revoke every session for a user. Called on password reset: whoever forced the
 * reset should not keep a session that predates it.
 */
export async function deleteAllSessionsForUser(userId: number) {
  const conn = await db();
  await conn.delete(authSessions).where(eq(authSessions.userId, userId));
}

// ------------------------------------------------------------------ tokens

export async function createAuthToken(input: {
  userId: number;
  purpose: "email_verify" | "password_reset";
  ttlMs: number;
}) {
  const conn = await db();
  const token = mintToken();
  await conn.insert(authTokens).values({
    userId: input.userId,
    purpose: input.purpose,
    token,
    expiresAt: new Date(Date.now() + input.ttlMs),
  });
  return token;
}

/**
 * Find an unconsumed, unexpired token for a purpose. Both conditions live in the
 * query so a used or stale link cannot be mistaken for a valid one.
 */
export async function findValidAuthToken(
  token: string,
  purpose: "email_verify" | "password_reset"
) {
  if (!token) return null;
  const conn = await db();
  const rows = await conn
    .select()
    .from(authTokens)
    .where(
      and(
        eq(authTokens.token, token),
        eq(authTokens.purpose, purpose),
        isNull(authTokens.consumedAt),
        gt(authTokens.expiresAt, new Date())
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function consumeAuthToken(id: number) {
  const conn = await db();
  await conn
    .update(authTokens)
    .set({ consumedAt: new Date() })
    .where(eq(authTokens.id, id));
}

/**
 * Invalidate a user's outstanding tokens of one purpose before issuing a new
 * one, so requesting a second reset link retires the first.
 */
export async function consumeOutstandingTokens(
  userId: number,
  purpose: "email_verify" | "password_reset"
) {
  const conn = await db();
  await conn
    .update(authTokens)
    .set({ consumedAt: new Date() })
    .where(
      and(
        eq(authTokens.userId, userId),
        eq(authTokens.purpose, purpose),
        isNull(authTokens.consumedAt)
      )
    );
}

/** Housekeeping: drop expired sessions and long-dead tokens. */
export async function pruneExpired() {
  const conn = await db();
  const now = new Date();
  await conn.delete(authSessions).where(lt(authSessions.expiresAt, now));
  await conn
    .delete(authTokens)
    .where(
      or(
        lt(authTokens.expiresAt, new Date(now.getTime() - 86_400_000)),
        lt(authTokens.consumedAt, new Date(now.getTime() - 86_400_000))
      )
    );
}

// ------------------------------------------------------- provider accounts

export async function findAccountByProvider(
  provider: string,
  providerAccountId: string
) {
  const conn = await db();
  const rows = await conn
    .select()
    .from(authAccounts)
    .where(
      and(
        eq(authAccounts.provider, provider),
        eq(authAccounts.providerAccountId, providerAccountId)
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function findAccountsForUser(userId: number) {
  const conn = await db();
  return conn.select().from(authAccounts).where(eq(authAccounts.userId, userId));
}

/**
 * Link a provider identity to a user, idempotently — a repeat Google sign-in
 * must not accumulate duplicate link rows.
 */
export async function linkProviderAccount(input: {
  userId: number;
  provider: string;
  providerAccountId: string;
}) {
  const existing = await findAccountByProvider(
    input.provider,
    input.providerAccountId
  );
  if (existing) return existing;
  const conn = await db();
  await conn.insert(authAccounts).values({
    userId: input.userId,
    provider: input.provider,
    providerAccountId: input.providerAccountId,
  });
  return findAccountByProvider(input.provider, input.providerAccountId);
}

/**
 * Whether an account is provider-backed.
 *
 * This is the email-verification gate's exemption. The two live accounts predate
 * the `auth_accounts` table and so have no link row, but their `loginMethod` is
 * already `google` — hence the second condition. Without it, shipping the gate
 * would lock the owner out of their own deployment.
 */
export async function isOAuthBacked(user: {
  id: number;
  loginMethod: string | null;
  passwordHash?: string | null;
}): Promise<boolean> {
  if (user.loginMethod && user.loginMethod !== "password") return true;
  const accounts = await findAccountsForUser(user.id);
  return accounts.length > 0;
}

