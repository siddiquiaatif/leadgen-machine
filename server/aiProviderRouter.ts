/**
 * AI provider administration.
 *
 * Read access is deliberately owner-scoped: the health payload names the
 * environment variables that hold API keys and reports remaining quota, which is
 * operational detail rather than end-user information.
 */

import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { PROVIDERS, type AiTask, type ProviderId, type Route } from "./aiProviders";
import { invokeAI, providerHealth } from "./aiRouter";
import {
  AI_TASKS,
  loadRoutePreferences,
  resolvePreferredRoutes,
  saveRoutePreferences,
  selectableRoutes,
} from "./aiRoutePreferences";
import {
  estimateCacheSavings,
  recentGroundingUsage,
  summariseGroundingUsage,
} from "./groundingUsage";
import { researchCacheStats } from "./researchCache";

const PROVIDER_IDS = PROVIDERS.map(p => p.id) as [ProviderId, ...ProviderId[]];

const routeSchema: z.ZodType<Route> = z.object({
  provider: z.enum(PROVIDER_IDS),
  model: z.string().min(1),
});

const taskSchema = z.enum(AI_TASKS as [AiTask, ...AiTask[]]);

export const aiProviderRouter = router({
  /** Registry + key presence + live throttle state, for the settings page. */
  status: adminProcedure.query(async () => {
    const preferences = await loadRoutePreferences();
    return {
      providers: providerHealth(),
      options: selectableRoutes(),
      preferences,
      effectiveRoutes: resolvePreferredRoutes(preferences),
      tasks: AI_TASKS,
    };
  }),

  /** Persist per-task priority routes. Defaults stay appended as failover. */
  setPreferences: adminProcedure
    .input(
      z.object({
        preferences: z.record(taskSchema, z.array(routeSchema)),
      })
    )
    .mutation(async ({ input }) => {
      const saved = await saveRoutePreferences(input.preferences);
      return { preferences: saved, effectiveRoutes: resolvePreferredRoutes(saved) };
    })
  ,

  /**
   * Smoke-test one provider/model with a trivial prompt.
   *
   * Pinned to the single supplied route with no failover: the point is to learn
   * whether *this* credential works, and silently succeeding via a different
   * provider would report a false positive.
   */
  testRoute: adminProcedure
    .input(z.object({ route: routeSchema, task: taskSchema.default("extraction") }))
    .mutation(async ({ input }) => {
      const started = Date.now();
      try {
        const result = await invokeAI({
          task: input.task,
          routes: [input.route],
          max_tokens: 32,
          messages: [
            {
              role: "user",
              content: "Reply with the single word: ready",
            },
          ],
        });
        const content = result.choices[0]?.message?.content;
        const text =
          typeof content === "string"
            ? content
            : Array.isArray(content)
              ? content.map(p => (typeof p === "string" ? p : ((p as { text?: string }).text ?? ""))).join("")
              : "";
        return {
          ok: true as const,
          latencyMs: Date.now() - started,
          reply: text.trim().slice(0, 120),
          servedBy: result.servedBy,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Surfaced as data, not an error: a failing credential is an expected
        // outcome of a test button and the UI needs the detail to show inline.
        return {
          ok: false as const,
          latencyMs: Date.now() - started,
          error: message.slice(0, 500),
        };
      }
    }),

  /**
   * Measured grounding cost per rung.
   *
   * Reports tokens alongside searches because the two budgets deplete at very
   * different rates: provider-side search averaged 353,097 tokens per call over
   * real traffic against a 200k daily allowance — so a single call can exhaust
   * the day — while the same question costs one credit against a monthly
   * thousand. A searches-only view would show ample headroom on the very day
   * the pipeline stopped working.
   */
  groundingUsage: adminProcedure
    .input(z.object({ days: z.number().int().min(1).max(90).default(7) }).optional())
    .query(async ({ input }) => {
      const days = input?.days ?? 7;
      const [rungs, cache, cacheTable, recent] = await Promise.all([
        summariseGroundingUsage(days),
        estimateCacheSavings(days),
        researchCacheStats(),
        recentGroundingUsage(20),
      ]);
      return { days, rungs, cache, cacheTable, recent };
    }),
});
