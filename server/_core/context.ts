import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";
import { LOCAL_SESSION_COOKIE, readCookie } from "../localAuth";
import { findUserBySessionToken } from "../authDb";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    // Authentication is optional for public procedures.
    user = null;
  }

  /**
   * Fall back to the local email/password + Google session.
   *
   * Order matters: Manus OAuth is tried first so the owner's existing session
   * keeps behaving exactly as before, and this branch only runs when that
   * yielded nobody. The two stacks use different cookie names, so a visitor can
   * hold either one without the other being disturbed.
   */
  if (!user) {
    const token = readCookie(opts.req, LOCAL_SESSION_COOKIE);
    if (token) {
      try {
        user = await findUserBySessionToken(token);
      } catch (error) {
        // A database hiccup must read as "signed out", not as a 500 on every
        // public procedure.
        console.error("[auth] local session lookup failed", error);
        user = null;
      }
    }
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
