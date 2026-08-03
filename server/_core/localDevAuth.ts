/**
 * Local development sign-in bypass.
 *
 * Manus OAuth cannot complete against `http://localhost`: `startLogin` writes its
 * CSRF nonce cookie with `Secure; SameSite=None`, which browsers refuse to store on
 * a plaintext origin, and `localhost` is not a registered redirect URI for the
 * hosted OAuth app. Without a bypass the app runs but no one can sign in, which
 * makes local development of any authenticated page impossible.
 *
 * This module resolves a real `users` row from an env-provided openId so that
 * `createContext` can hand it to tRPC exactly as the OAuth path would. Nothing
 * downstream can tell the difference — the seam is `authenticateRequest`.
 *
 * SAFETY — this bypasses authentication entirely, so it is gated three ways and
 * every gate must pass:
 *   1. `NODE_ENV` must be exactly "development" (production sets "production")
 *   2. `LOCAL_DEV_OPEN_ID` must be set and non-empty (absent in deployed envs)
 *   3. `OAUTH_SERVER_URL` must be empty — if real OAuth is reachable, the bypass
 *      steps aside rather than shadowing a working login path
 *
 * Gate 3 is what keeps this inert in the Manus sandbox preview, where NODE_ENV is
 * "development" but OAuth genuinely works.
 */
import type { User } from "../../drizzle/schema";
import { getUserByOpenId } from "../db";

/** True only when all three gates pass. Evaluated per call — never cached. */
export function isLocalDevAuthEnabled(): boolean {
  if (process.env.NODE_ENV !== "development") return false;

  const openId = process.env.LOCAL_DEV_OPEN_ID;
  if (typeof openId !== "string" || openId.trim().length === 0) return false;

  // Refuse to shadow a working OAuth configuration.
  const oauthUrl = process.env.OAUTH_SERVER_URL;
  if (typeof oauthUrl === "string" && oauthUrl.trim().length > 0) return false;

  return true;
}

let warned = false;

/**
 * Resolve the configured local dev user, or null when the bypass is disabled or
 * the row does not exist. Returning null (rather than throwing) keeps the app in
 * its normal signed-out state, which is the correct fallback.
 */
export async function resolveLocalDevUser(): Promise<User | null> {
  if (!isLocalDevAuthEnabled()) return null;

  const openId = process.env.LOCAL_DEV_OPEN_ID!.trim();
  const user = await getUserByOpenId(openId);

  if (!user) {
    if (!warned) {
      warned = true;
      console.warn(
        `[LocalDevAuth] LOCAL_DEV_OPEN_ID="${openId}" is set but no users row matches it. ` +
          `Run "pnpm seed:dev-user" to create it.`
      );
    }
    return null;
  }

  if (!warned) {
    warned = true;
    console.warn(
      `[LocalDevAuth] ⚠  Authentication bypassed for local development as "${user.name ?? openId}" ` +
        `(role=${user.role}). This is only possible because NODE_ENV=development and OAUTH_SERVER_URL is unset.`
    );
  }

  return user;
}
