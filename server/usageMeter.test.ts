import { describe, it, expect } from "vitest";

/**
 * The usage meter's aggregation and the key validator's error classification are
 * both pure transformations that sit inside tRPC procedures, so they are
 * reproduced here against the same rules the procedures apply. This covers the
 * parts most likely to be wrong — MySQL returning SUM() as a string, absent days
 * leaving gaps in the trend, and a rate-limited-but-genuine key — without needing
 * a live database or a live provider.
 */

// Mirrors the `num` coercion in getMyUsage. MySQL returns COUNT/SUM as strings
// over some drivers, and `avg` can be null when a group has no rows, so every
// aggregate has to survive both before it reaches arithmetic.
const num = (v: unknown) => Number(v ?? 0);

function summariseToday(rows: Array<Record<string, unknown>>) {
  const providers = rows.map(r => ({
    provider: r.provider as string,
    attempts: num(r.attempts),
    successes: num(r.successes),
    quotaRefusals: num(r.quotaRefusals),
    avgMs: num(r.avgMs),
  }));
  return {
    providers,
    todayTotals: {
      attempts: providers.reduce((a, p) => a + p.attempts, 0),
      successes: providers.reduce((a, p) => a + p.successes, 0),
      quotaRefusals: providers.reduce((a, p) => a + p.quotaRefusals, 0),
    },
  };
}

function zeroFillTrend(window: string[], rows: Array<Record<string, unknown>>) {
  const byDay = new Map(rows.map(r => [r.day as string, r]));
  return window.map(day => {
    const row = byDay.get(day);
    return {
      day,
      attempts: num(row?.attempts),
      successes: num(row?.successes),
      quotaRefusals: num(row?.quotaRefusals),
    };
  });
}

describe("per-tenant usage aggregation", () => {
  it("coerces string aggregates from the driver into numbers rather than concatenating them", () => {
    // The bug this guards against: "21" + "9" === "219" if the strings are not coerced.
    const out = summariseToday([
      { provider: "groq", attempts: "164", successes: "21", quotaRefusals: "143", avgMs: "812" },
      { provider: "openrouter", attempts: "9", successes: "9", quotaRefusals: "0", avgMs: "1503" },
    ]);
    expect(out.todayTotals.attempts).toBe(173);
    expect(out.todayTotals.successes).toBe(30);
    expect(out.todayTotals.quotaRefusals).toBe(143);
    expect(out.providers[0].avgMs).toBe(812);
  });

  it("reports a clean zero day instead of NaN when the tenant has made no calls", () => {
    const out = summariseToday([]);
    expect(out.providers).toEqual([]);
    expect(out.todayTotals).toEqual({ attempts: 0, successes: 0, quotaRefusals: 0 });
  });

  it("survives a null avg, which SQL returns for a group with no timing rows", () => {
    const out = summariseToday([{ provider: "groq", attempts: "1", successes: "0", quotaRefusals: "1", avgMs: null }]);
    expect(out.providers[0].avgMs).toBe(0);
    expect(Number.isNaN(out.providers[0].avgMs)).toBe(false);
  });

  it("zero-fills days with no activity so the trend always has one entry per day", () => {
    const window = ["2026-08-02", "2026-08-03", "2026-08-04"];
    // Only the middle day has rows; the outer two must appear as explicit zeros
    // rather than being dropped, otherwise the UI would render a 3-day window as
    // a single bar and imply the quiet days never existed.
    const trend = zeroFillTrend(window, [{ day: "2026-08-03", attempts: "5", successes: "4", quotaRefusals: "1" }]);
    expect(trend).toHaveLength(3);
    expect(trend.map(d => d.day)).toEqual(window);
    expect(trend[0]).toEqual({ day: "2026-08-02", attempts: 0, successes: 0, quotaRefusals: 0 });
    expect(trend[1].attempts).toBe(5);
    expect(trend[2].attempts).toBe(0);
  });

  it("preserves the caller's day order rather than the database's", () => {
    const window = ["2026-08-04", "2026-08-02", "2026-08-03"];
    const trend = zeroFillTrend(window, [
      { day: "2026-08-02", attempts: "1", successes: "1", quotaRefusals: "0" },
      { day: "2026-08-04", attempts: "2", successes: "2", quotaRefusals: "0" },
    ]);
    expect(trend.map(d => d.day)).toEqual(window);
  });
});

// Mirrors the catch-block classification in validateProviderKey. The important
// property is that "rate-limited" still counts as valid: a key that is genuine
// but throttled today must be savable, or a user who hit their cap could never
// store the key that will work tomorrow.
function classify(message: string): { valid: boolean; status: string } {
  if (/429|rate.?limit|quota/i.test(message)) return { valid: true, status: "quota_exhausted" };
  if (/401|403|invalid.?api.?key|unauthor/i.test(message)) return { valid: false, status: "invalid" };
  return { valid: false, status: "error" };
}

describe("provider key validation classification", () => {
  it("treats a throttled key as valid so it can still be saved", () => {
    expect(classify("OpenRouter rate-limited (429)")).toEqual({ valid: true, status: "quota_exhausted" });
    expect(classify("your account has hit a usage exhausted quota")).toEqual({ valid: true, status: "quota_exhausted" });
  });

  it("rejects a key the provider refuses to authenticate", () => {
    expect(classify("401 Unauthorized")).toEqual({ valid: false, status: "invalid" });
    expect(classify("Invalid API key provided")).toEqual({ valid: false, status: "invalid" });
  });

  it("reports an unrecognised failure as an error rather than silently accepting the key", () => {
    expect(classify("socket hang up")).toEqual({ valid: false, status: "error" });
  });
});
