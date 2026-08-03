/**
 * Lead-level cache for the expensive half of research.
 *
 * What is cached here is the FINAL extracted research output, not the raw
 * search results. That distinction is the whole point: caching search hits
 * would save the retrieval credit while still paying the model tokens on every
 * repeat, and tokens are the budget that actually binds. Caching the finished
 * product skips both.
 *
 * The key is a normalised company identity rather than a lead id, because two
 * users researching the same company are doing identical work and the second
 * should pay nothing. Lead ids would give every user their own private miss.
 *
 * Every hit is written to `grounding_usage` as `rung = "cache"` with zero
 * tokens and zero credits, so the cache's leverage is legible in the same table
 * as the rungs it displaces — otherwise a working cache would look like falling
 * demand rather than a saving.
 */
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { getDb } from "./db";
import { researchCache } from "../drizzle/schema";
import { recordGroundingUsage } from "./groundingUsage";

/** Seven days. Company leadership and contact channels change on a scale of
 *  months, not hours, so a short TTL would spend tokens re-confirming facts
 *  that have not moved. Long enough to be worth having, short enough that a
 *  directorship change surfaces within a week. */
export const RESEARCH_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Legal-form suffixes carry no identity: "Acme Pvt Ltd" and "Acme Private
 *  Limited" are the same company and must not be two cache entries. */
const LEGAL_SUFFIXES = [
  "private limited", "pvt ltd", "pvt. ltd.", "pvt", "limited", "ltd",
  "llp", "llc", "inc", "incorporated", "corp", "corporation", "co",
  "company", "gmbh", "sarl", "sas", "bv", "plc",
];

export const normalizeCompanyName = (name: string): string => {
  let out = (name || "")
    .toLowerCase()
    .normalize("NFKD")
    // NFKD splits "é" into "e" + a combining mark; the mark must be DELETED,
    // not replaced with a space, or "Néro" would key as "ne ro".
    .replace(/[\u0300-\u036f]/g, "")
    // Everything else non-alphanumeric becomes a separator. An ASCII class is
    // sufficient after the decomposition above, and avoids the unicode-property
    // regex flag the TS target does not allow.
    .replace(/[^a-z0-9\s&-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Strip trailing legal forms repeatedly: "acme pvt ltd" sheds both.
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of LEGAL_SUFFIXES) {
      if (out.endsWith(` ${suffix}`)) {
        out = out.slice(0, -(suffix.length + 1)).trim();
        changed = true;
      }
    }
  }
  return out.replace(/\s+/g, "-");
};

/** Reduce a URL or bare host to a registrable-ish domain for keying. */
export const normalizeDomain = (website: string): string => {
  const raw = (website || "").trim().toLowerCase();
  if (!raw) return "";
  const host = raw
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0]
    .split(":")[0]
    .trim();
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : "";
};

export type CacheIdentity = {
  companyName: string;
  website?: string | null;
  location?: string | null;
};

/**
 * Build the cache key.
 *
 * A known domain wins outright — it is the one identifier that is genuinely
 * unique per company, so two leads sharing a domain are the same company
 * whatever their names say. Falling back to name+region rather than name alone
 * is deliberate: identically-named firms in different cities are common
 * (especially in India), and merging them would serve one company's directors
 * as another's, which for a "verified data" product is worse than a cache miss.
 */
export const buildCacheKey = (identity: CacheIdentity, kind = "verified-extract"): string => {
  const domain = normalizeDomain(identity.website ?? "");
  if (domain) return `${kind}:d:${domain}`;

  const name = normalizeCompanyName(identity.companyName);
  if (!name) return "";

  // The CITY is the discriminating part, not the country: taking the last
  // comma-separated segment of "Nagpur, Maharashtra, India" yields "india" for
  // every Indian company, which would merge two different firms that happen to
  // share a name. The first segment is the narrowest reliable locality.
  const region = normalizeCompanyName(
    (identity.location ?? "").split(",")[0]?.trim() ?? ""
  );
  return `${kind}:n:${name}${region ? `:${region}` : ""}`.slice(0, 255);
};

export type CacheLookup<T> = { hit: true; payload: T } | { hit: false };

/**
 * Read a cached payload, recording the hit as a zero-cost rung.
 *
 * Errors are swallowed and reported as a miss: a broken cache should make the
 * pipeline slower, never broken.
 */
export const readResearchCache = async <T>(
  cacheKey: string
): Promise<CacheLookup<T>> => {
  if (!cacheKey) return { hit: false };
  try {
    const db = await getDb();
    if (!db) return { hit: false };

    const rows = await db
      .select()
      .from(researchCache)
      .where(and(eq(researchCache.cacheKey, cacheKey), gt(researchCache.expiresAt, new Date())))
      .limit(1);

    const row = rows[0];
    if (!row) return { hit: false };

    const payload = JSON.parse(row.payload) as T;

    // Attribute the saving to what the original miss actually cost, so the
    // savings figure reflects the rung that filled the entry rather than an
    // assumed price.
    void recordGroundingUsage({
      rung: "cache",
      ok: true,
      tokens: 0,
      credits: 0,
      ms: 0,
      query: row.identity ?? cacheKey,
    });

    await db
      .update(researchCache)
      .set({ hitCount: sql`${researchCache.hitCount} + 1` })
      .where(eq(researchCache.id, row.id));

    return { hit: true, payload };
  } catch (error) {
    console.warn("[researchCache] read failed, treating as miss:", error);
    return { hit: false };
  }
};

export const writeResearchCache = async (
  cacheKey: string,
  identity: string,
  payload: unknown,
  meta: { sourceRung?: string; sourceTokens?: number; ttlMs?: number } = {}
): Promise<void> => {
  if (!cacheKey) return;
  try {
    const db = await getDb();
    if (!db) return;

    const serialised = JSON.stringify(payload);
    const expiresAt = new Date(Date.now() + (meta.ttlMs ?? RESEARCH_CACHE_TTL_MS));
    const values = {
      cacheKey,
      identity: identity.slice(0, 500),
      payload: serialised,
      sourceRung: meta.sourceRung ?? null,
      sourceTokens: Math.max(0, Math.round(meta.sourceTokens ?? 0)),
      expiresAt,
    };

    // Re-running research on an already-cached company must refresh the entry
    // rather than fail on the unique key — that path is exactly what the
    // explicit "refresh" action does.
    await db
      .insert(researchCache)
      .values(values)
      .onDuplicateKeyUpdate({
        set: {
          payload: serialised,
          identity: values.identity,
          sourceRung: values.sourceRung,
          sourceTokens: values.sourceTokens,
          expiresAt,
        },
      });
  } catch (error) {
    console.warn("[researchCache] write failed, continuing uncached:", error);
  }
};

/** Drop a single entry, for the explicit refresh path. */
export const invalidateResearchCache = async (cacheKey: string): Promise<void> => {
  if (!cacheKey) return;
  try {
    const db = await getDb();
    if (!db) return;
    await db.delete(researchCache).where(eq(researchCache.cacheKey, cacheKey));
  } catch (error) {
    console.warn("[researchCache] invalidate failed:", error);
  }
};

/** Housekeeping for expired rows; safe to call from the existing cron. */
export const purgeExpiredResearchCache = async (): Promise<number> => {
  try {
    const db = await getDb();
    if (!db) return 0;
    const result = await db.delete(researchCache).where(lt(researchCache.expiresAt, new Date()));
    return (result as unknown as { rowsAffected?: number })?.rowsAffected ?? 0;
  } catch {
    return 0;
  }
};

export const researchCacheStats = async () => {
  try {
    const db = await getDb();
    if (!db) return { entries: 0, hits: 0, tokensSaved: 0 };
    const rows = await db
      .select({
        entries: sql<number>`count(*)`,
        hits: sql<number>`sum(${researchCache.hitCount})`,
        tokensSaved: sql<number>`sum(${researchCache.hitCount} * ${researchCache.sourceTokens})`,
      })
      .from(researchCache);
    const r = rows[0];
    return {
      entries: Number(r?.entries ?? 0),
      hits: Number(r?.hits ?? 0),
      tokensSaved: Number(r?.tokensSaved ?? 0),
    };
  } catch {
    return { entries: 0, hits: 0, tokensSaved: 0 };
  }
};
