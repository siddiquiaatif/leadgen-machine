import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { getSessionToken } from "./_core/googleAuth";
import { deleteAuthSession } from "./db";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { leadgenRouter } from "./leadgenRouter";
import { registryRouter } from "./registryRouter";
import { deliverabilityRouter } from "./deliverabilityRouter";

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      const token = getSessionToken(ctx.req);
      if (token) await deleteAuthSession(token);
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),
  leadgen: leadgenRouter,
  registry: registryRouter,
  deliverability: deliverabilityRouter,
});

export type AppRouter = typeof appRouter;
