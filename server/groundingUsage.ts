/**
 * Recording of what web grounding actually costs, per attempt.
 *
 * The build order that produced this file came from an argument about volume:
 * a projected 30k searches/month was driving an infrastructure decision while
 * nothing was counting. The counter records TOKENS alongside searches because
 * tokens are the binding budget — and it earned its keep: it showed that
 * provider-side search averaged 353,097 tokens per call (worst 830,809) and was
 * 99.7% of all spend, so Groq's 200k/day quota broke on a single call, long
 * before any search quota was touched. That reading is what made the rung opt-in.
 *
 * Recording must never break the thing it measures. Every write here swallows
 * its own errors: losing a usage row is a measurement gap, whereas throwing
 * would turn it into a failed lead research.
 */
import { desc, gte, sql } from "drizzle-orm";
import { getDb } from "./db";
import { groundingUsage, type InsertGroundingUsage } from "../drizzle/schema";

/**
 * "cache" is a first-class rung: a hit is an answer served for zero cost.
 *
 * The two retrieve-then-prompt variants are kept apart rather than merged
 * because the point of the 8B pre-filter is that it draws on a different daily
 * token pool. Blending them into one row would hide both its escalation rate
 * and whether it is actually saving the stronger models' quota.
 */
export type UsageRung =
  | "cache"
  | "retrieve-then-prompt-8b"
  | "retrieve-then-prompt"
  | "provider-side";

export type UsageRecord = {
  rung: UsageRung;
  ok: boolean;
  tokens?: number;
  credits?: number;
  ms?: number;
  provider?: string;
  model?: string;
  query?: string;
  error?: string;
};

export const recordGroundingUsage = async (record: UsageRecord): Promise<void> => {
  const row: InsertGroundingUsage = {
    rung: record.rung,
    ok: record.ok ? 1 : 0,
    tokens: Math.max(0, Math.round(record.tokens ?? 0)),
    credits: Math.max(0, Math.round(record.credits ?? 0)),
    ms: Math.max(0, Math.round(record.ms ?? 0)),
    provider: record.provider?.slice(0, 64) ?? null,
    model: record.model?.slice(0, 128) ?? null,
    queryPreview: record.query?.replace(/\s+/g, " ").trim().slice(0, 255) ?? null,
    error: record.error?.slice(0, 500) ?? null,
  };

  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(groundingUsage).values(row);
  } catch {
    // Deliberately silent — see the file header. A missing row costs us a data
    // point; a thrown error would cost the user their research result.
  }
};

export type RungSummary = {
  rung: string;
  calls: number;
  successes: number;
  tokens: number;
  credits: number;
  avgMs: number;
};

/**
 * Per-rung totals over a trailing window.
 *
 * Both `tokens` and `credits` are returned per rung rather than as one blended
 * total, because the entire question this table was built to settle is which of
 * the two runs out first.
 */
export const summariseGroundingUsage = async (days = 7): Promise<RungSummary[]> => {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({
      rung: groundingUsage.rung,
      calls: sql<number>`count(*)`,
      successes: sql<number>`sum(${groundingUsage.ok})`,
      tokens: sql<number>`sum(${groundingUsage.tokens})`,
      credits: sql<number>`sum(${groundingUsage.credits})`,
      avgMs: sql<number>`avg(${groundingUsage.ms})`,
    })
    .from(groundingUsage)
    .where(gte(groundingUsage.createdAt, since))
    .groupBy(groundingUsage.rung);

  return rows.map((r: { rung: string; calls: unknown; successes: unknown; tokens: unknown; credits: unknown; avgMs: unknown }) => ({
    rung: r.rung,
    calls: Number(r.calls ?? 0),
    successes: Number(r.successes ?? 0),
    tokens: Number(r.tokens ?? 0),
    credits: Number(r.credits ?? 0),
    avgMs: Math.round(Number(r.avgMs ?? 0)),
  }));
};

export const recentGroundingUsage = async (limit = 50) => {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(groundingUsage).orderBy(desc(groundingUsage.createdAt)).limit(limit);
};

/**
 * What the cache saved, expressed in the currency that matters.
 *
 * Counting hits alone would understate it: a hit avoids a whole miss, so the
 * saving is (hits x the average tokens a miss costs), not (hits). The average
 * is taken from real misses in the same window rather than a constant, so if
 * the rung mix changes the estimate follows it.
 */
export const estimateCacheSavings = async (days = 7) => {
  const summary = await summariseGroundingUsage(days);
  const cache = summary.find(s => s.rung === "cache");
  const misses = summary.filter(s => s.rung !== "cache" && s.successes > 0);

  const missCalls = misses.reduce((n, s) => n + s.successes, 0);
  const missTokens = misses.reduce((n, s) => n + s.tokens, 0);
  const missCredits = misses.reduce((n, s) => n + s.credits, 0);

  const hits = cache?.calls ?? 0;
  const avgTokensPerMiss = missCalls > 0 ? missTokens / missCalls : 0;
  const avgCreditsPerMiss = missCalls > 0 ? missCredits / missCalls : 0;

  return {
    hits,
    misses: missCalls,
    hitRate: hits + missCalls > 0 ? hits / (hits + missCalls) : 0,
    tokensSaved: Math.round(hits * avgTokensPerMiss),
    creditsSaved: Math.round(hits * avgCreditsPerMiss),
    avgTokensPerMiss: Math.round(avgTokensPerMiss),
  };
};
