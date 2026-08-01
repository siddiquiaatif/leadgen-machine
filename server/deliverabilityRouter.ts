import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import {
  getOrAssess,
  getDeliverabilityRow,
  effectiveGrade,
  listSuppressed,
  deliverabilityStats,
} from "./deliverabilityStore";
import { GRADE_LABELS } from "./deliverability";

/**
 * Email deliverability assessment.
 *
 * Design constraint that shapes this whole namespace: mailbox-level SMTP
 * verification is impossible here (outbound port 25 is filtered in the sandbox
 * and blocked at the VPC level on Cloud Run). So the only grades that mean a
 * mailbox truly exists are the ones derived from real send outcomes, and every
 * response carries `evidenceBasis` + `provenStatement` so the UI states plainly
 * what was actually proven instead of implying a check that never happened.
 */
export const deliverabilityRouter = router({
  /**
   * Grade one address. Reads cached state when fresh, otherwise runs the free
   * DNS-level assessment. Never performs an SMTP probe, never returns a
   * `confirmed_*` grade unless a real send produced it.
   */
  check: protectedProcedure
    .input(z.object({ email: z.string().min(3).max(320), refresh: z.boolean().optional() }))
    .mutation(({ input }) => getOrAssess(input.email, { force: input.refresh })),

  /** Read the stored verdict without triggering any new DNS work. */
  peek: protectedProcedure
    .input(z.object({ email: z.string().min(3).max(320) }))
    .query(async ({ input }) => {
      const row = await getDeliverabilityRow(input.email);
      return row ? effectiveGrade(row) : null;
    }),

  /** Addresses that must never be emailed again (hard bounce or complaint). */
  suppressed: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional())
    .query(({ input }) => listSuppressed(input?.limit ?? 100)),

  /** Aggregate counts for the analytics view. */
  stats: protectedProcedure.query(() => deliverabilityStats()),

  /** Human-readable label for each grade, so the client never hardcodes wording. */
  gradeLabels: protectedProcedure.query(() => GRADE_LABELS),
});
