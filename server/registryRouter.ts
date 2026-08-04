import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import { ADAPTERS, registryAvailability } from "./registry";
import type { Jurisdiction } from "./registry/types";
import { lookupCompany, lookupByRegistryNumber } from "./registry/lookup";
import {
  REGISTRY_PROVENANCE,
  marketableEntityCount,
  marketableJurisdictions,
  nonMarketableJurisdictions,
  totalEntityCount,
} from "./registry/provenance";

/**
 * Which jurisdictions the API will accept.
 *
 * Hand-maintained lists drifted once already: three adapters shipped and were
 * unreachable because this enum still named six countries. It is therefore
 * derived from the adapter registry, so adding an adapter is enough.
 *
 * Accepting a jurisdiction is NOT a claim that it can answer — an adapter
 * missing its credential is reported as unavailable by `availability`, which
 * is a better error than zod rejecting the input as an unknown country.
 */
const SUPPORTED_JURISDICTIONS = Object.keys(ADAPTERS) as [Jurisdiction, ...Jurisdiction[]];
const jurisdictionEnum = z.enum(SUPPORTED_JURISDICTIONS);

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

  /**
   * The licence position across the whole programme.
   *
   * Deliberately reports BOTH counts: the total the registers publish, and the
   * subset that may lawfully be used for outbound. Quoting only the former is
   * how coverage claims become misleading.
   */
  provenance: protectedProcedure.query(() => ({
    registries: Object.values(REGISTRY_PROVENANCE),
    marketable: marketableJurisdictions().map(p => p.jurisdiction),
    nonMarketable: nonMarketableJurisdictions().map(p => ({
      jurisdiction: p.jurisdiction,
      country: p.country,
      register: p.register,
      status: p.marketingStatus,
      basis: p.marketingBasis,
    })),
    totalEntityCount: totalEntityCount(),
    marketableEntityCount: marketableEntityCount(),
  })),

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
