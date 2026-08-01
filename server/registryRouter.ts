import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { registryAvailability } from "./registry";
import { lookupCompany, lookupByRegistryNumber } from "./registry/lookup";

const jurisdictionEnum = z.enum(["IN", "GB", "FR"]);

/**
 * Official-register lookups.
 *
 * Every procedure here returns provenance with the data. Nothing is inferred:
 * when a register does not publish a field, the response says so explicitly so
 * the UI can never present a guess as a verified fact.
 */
export const registryRouter = router({
  /** Which registers can be queried right now, and why not if they cannot. */
  availability: protectedProcedure.query(() => registryAvailability()),

  /** Look up one company by name (+ optional location) in its national register. */
  lookup: protectedProcedure
    .input(
      z.object({
        companyName: z.string().min(1).max(300),
        region: z.string().max(120).optional(),
        jurisdiction: jurisdictionEnum.optional(),
        refresh: z.boolean().optional(),
      }),
    )
    .mutation(({ input }) => lookupCompany(input)),

  /** Confirm a specific candidate the user picked from a needs-review list. */
  getByNumber: protectedProcedure
    .input(z.object({ jurisdiction: jurisdictionEnum, registryNumber: z.string().min(1).max(64) }))
    .query(async ({ input }) => {
      const profile = await lookupByRegistryNumber(input.jurisdiction, input.registryNumber);
      return profile ?? null;
    }),
});
