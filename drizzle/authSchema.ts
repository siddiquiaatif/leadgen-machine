/**
 * Local email/password + Google sign-in tables.
 *
 * These three tables ALREADY EXIST in the live database — they were applied in a
 * previous session whose sandbox files were then lost to a reset. The definitions
 * below were transcribed from `SHOW CREATE TABLE` output, so they describe
 * reality rather than an intention. Do not "generate and apply" a create-table
 * migration from this file; it would fail against the live schema.
 *
 * They live in their own file, imported and re-exported by `schema.ts`, purely to
 * keep the auth surface legible next to a 900-line product schema.
 */
import { int, mysqlEnum, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";

/**
 * One row per active browser session. Opaque random token, not a JWT — so a
 * logout or a password reset can actually revoke access by deleting rows,
 * which a self-contained signed token cannot offer.
 */
export const authSessions = mysqlTable("auth_sessions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  /** Recorded so a user could later be shown where they are signed in. */
  userAgent: text("userAgent"),
  ipAddress: varchar("ipAddress", { length: 64 }),
});
export type AuthSession = typeof authSessions.$inferSelect;
export type InsertAuthSession = typeof authSessions.$inferInsert;

/**
 * Single-use, expiring tokens for proving an email address and for resetting a
 * password. `consumedAt` is what makes them single-use: a reset link that still
 * worked after being used would leave a permanent backdoor in any mailbox or
 * archive that retained the message.
 */
export const authTokens = mysqlTable("auth_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  purpose: mysqlEnum("purpose", ["email_verify", "password_reset"]).notNull(),
  token: varchar("token", { length: 128 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type AuthToken = typeof authTokens.$inferSelect;
export type InsertAuthToken = typeof authTokens.$inferInsert;

/**
 * Links a user row to an external identity (currently only `google`). Its
 * existence is the record that an account is provider-backed, which is how the
 * email-verification gate knows to trust the address without a second proof.
 */
export const authAccounts = mysqlTable("auth_accounts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  provider: varchar("provider", { length: 32 }).notNull(),
  providerAccountId: varchar("providerAccountId", { length: 255 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export type AuthAccount = typeof authAccounts.$inferSelect;
export type InsertAuthAccount = typeof authAccounts.$inferInsert;

