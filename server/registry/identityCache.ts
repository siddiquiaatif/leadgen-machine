/**
 * Cache of resolved legal identities, keyed by the name we searched.
 *
 * Why this exists — measured on Zomato Limited (09 Aug 2026). Resolution is a chain of
 * slow third-party calls: a corporate-host probe (8-14s), then one GLEIF search per
 * candidate name (5-8s each), then an MCA filing fetch. Run inside a live extraction
 * that is already spending ~140s on page grounding, that chain intermittently exceeded
 * its per-request timeouts and returned nothing — so the SAME lead yielded 9 filed
 * directors on one run and zero on the next.
 *
 * A resolved identity is the most stable thing in this pipeline. An LEI never changes,
 * a CIN never changes, and a legal name changes on the order of years. Re-fetching it
 * on every extraction spends the entire latency budget re-learning a constant.
 *
 * Deliberately caches the RESOLUTION (name -> identity), not just the entity record, so
 * a lookup that required renaming recovery skips the recovery too. `company_entities`
 * stores the entity; this stores the fact that a particular search name maps to it.
 *
 * A cache miss is never an error: the caller resolves live and writes back on success.
 * Failures are deliberately NOT cached — a timeout is not a fact about the company, and
 * caching it would make one bad network moment permanent.
 */

import { findCachedEntity, upsertCompanyEntity, findCachedEntitiesByName } from "../db";
import type { RegistryIdentity } from "../verifiedExtraction";

/**
 * How long a cached identity stays usable.
 *
 * 30 days is chosen against what the underlying facts actually do: GLEIF records carry
 * an annual renewal cycle, and a rename (the one change that matters here) is preceded
 * by a filing, not a surprise. A month-old LEI/CIN pair is effectively certain to still
 * be correct, and the row keeps its own `capturedAt` so the UI can date what it shows
 * rather than implying a live check.
 */
export const IDENTITY_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Is this identity complete enough to be worth remembering for 30 days?
 *
 * Measured defect (09 Aug 2026): Infosys and Reliance were cached with a valid CIN and an
 * EMPTY officer list, while a direct adapter probe returned 9 and 14 officers respectively
 * seconds later. The officer hop had failed transiently, and the cache then served that
 * emptiness for the full TTL — turning one bad network moment into a month of
 * "no named person found" for those companies.
 *
 * The invariant that makes this decidable: an entity ON a companies register necessarily
 * has at least one filed director. So `CIN present + zero officers` is not a fact about the
 * company, it is the signature of a second hop that did not complete, and it must not be
 * persisted. An identity with no registry number at all (LEI-only, jurisdiction we cannot
 * search) is genuinely complete for what it claims, so it remains cacheable.
 *
 * Asymmetric on purpose: refusing to cache a good identity costs one slow re-resolution,
 * while caching a bad one hides real directors for a month.
 */
export function isCacheableIdentity(identity: RegistryIdentity): boolean {
  const hasRegisterNumber = Boolean(identity.registeredAs);
  const officerCount = identity.filedOfficers?.length ?? 0;
  if (hasRegisterNumber && officerCount === 0) return false;
  return true;
}

/** Normalise a search name to a stable cache key: case, punctuation and spacing vary freely. */
export function normalizeNameKey(name: string): string {
  return (name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * A cached identity for this search name, or null.
 *
 * Returns null rather than throwing on any DB problem: the cache is an optimisation, and
 * an unreachable cache must degrade to a live lookup, never to a failed extraction.
 */
export async function getCachedIdentity(
  searchName: string,
  jurisdiction: string | undefined,
): Promise<RegistryIdentity | null> {
  const key = normalizeNameKey(searchName);
  if (!key) return null;
  try {
    const rows = await findCachedEntitiesByName(jurisdiction || "XX", key, 1);
    const row = rows[0];
    if (!row) return null;

    // Age is measured from the register's capture time, not row creation, because a row
    // refreshed by a later lookup is as good as new.
    const captured = row.capturedAt ? new Date(row.capturedAt).getTime() : 0;
    if (!captured || Date.now() - captured > IDENTITY_CACHE_TTL_MS) return null;

    // `rawPayload` holds the full RegistryIdentity, including filed officers. The
    // column-mapped fields are kept for querying; this is the authoritative copy, so a
    // parse failure means the row is unusable rather than partially usable.
    if (!row.rawPayload) return null;
    const parsed = JSON.parse(row.rawPayload) as RegistryIdentity;
    if (!parsed || typeof parsed !== "object" || !parsed.source) return null;
    // Rows written before the completeness guard existed are still in the table with
    // zero officers against a valid CIN. Reject them on READ as well as on write, so the
    // fix applies to already-poisoned rows instead of requiring a manual purge.
    if (!isCacheableIdentity(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Write a resolved identity back, keyed by the name that found it.
 *
 * Never throws: a failed cache write must not fail an extraction that already succeeded.
 * Requires a registry number, because `company_entities` is keyed on one — an identity
 * carrying only an LEI is stored under the LEI, which is equally unique.
 */
export async function putCachedIdentity(
  searchName: string,
  identity: RegistryIdentity,
): Promise<void> {
  const key = normalizeNameKey(searchName);
  if (!key) return;
  const registryNumber = identity.registeredAs || identity.lei;
  if (!registryNumber) return;
  // A resolution whose officer leg failed is not a fact worth keeping.
  if (!isCacheableIdentity(identity)) return;
  try {
    await upsertCompanyEntity({
      jurisdiction: (identity.country || "XX").slice(0, 2),
      registryNumber: registryNumber.slice(0, 64),
      legalName: (identity.legalName || searchName).slice(0, 500),
      // The SEARCH name, not the legal name: this is what makes a renamed entity
      // resolvable on the second visit without repeating the recovery chain.
      normalizedName: key.slice(0, 500),
      status: mapStatus(identity.entityStatus),
      statusRaw: identity.entityStatus?.slice(0, 120),
      registeredAddress: identity.legalAddress,
      sourceRegister: identity.source.slice(0, 120),
      sourceAsOf: identity.lastUpdated?.slice(0, 40),
      capturedAt: new Date(),
      rawPayload: JSON.stringify(identity),
    });
  } catch {
    // Cache write failed; the caller already has its answer.
  }
}

/** GLEIF's free-text status onto the table's enum, defaulting to `unknown` rather than guessing. */
function mapStatus(entityStatus?: string): "active" | "dormant" | "dissolved" | "struck_off" | "liquidation" | "unknown" {
  const s = (entityStatus || "").toUpperCase();
  if (s === "ACTIVE") return "active";
  if (s === "INACTIVE") return "dissolved";
  return "unknown";
}

/** Re-export so callers needing the entity row (not the resolution) have one import site. */
export { findCachedEntity };
