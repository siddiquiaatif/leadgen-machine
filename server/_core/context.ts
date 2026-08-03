import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";
import { resolveLocalDevUser } from "./localDevAuth";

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

  // Local development only: stand in for OAuth, which cannot complete on
  // http://localhost. Returns null unless all three gates in localDevAuth pass,
  // and never overrides a genuinely authenticated session.
  if (!user) {
    user = await resolveLocalDevUser();
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
