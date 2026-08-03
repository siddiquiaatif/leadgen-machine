/**
 * Per-provider request pacing and quota bookkeeping.
 *
 * Two jobs:
 *  1. Keep parallel callers under the provider's requests-per-minute ceiling.
 *     The pipeline fans out research passes with `Promise.allSettled`, so
 *     without pacing a single lead can fire several simultaneous requests and
 *     trip a 30 RPM limit immediately.
 *  2. Remember that a provider said "exhausted" so we stop retrying it until
 *     its window plausibly resets, instead of paying the latency of a doomed
 *     call on every subsequent lead.
 *
 * This is advisory only. The provider is always the authority: a 429 or 412
 * from upstream overrides our local accounting.
 */

type Window = { count: number; resetAt: number };

type ProviderState = {
  minute: Window;
  day: Window;
  /** Tokens consumed in the current day window (prompt + completion). */
  tokensToday: number;
  /** Epoch ms until which we treat the provider as unavailable. */
  cooldownUntil: number;
  cooldownReason?: string;
  /** Serialises spacing so concurrent callers queue rather than collide. */
  chain: Promise<void>;
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const state = new Map<string, ProviderState>();

const freshWindow = (now: number, span: number): Window => ({
  count: 0,
  resetAt: now + span,
});

const stateFor = (key: string): ProviderState => {
  const now = Date.now();
  let s = state.get(key);
  if (!s) {
    s = {
      minute: freshWindow(now, MINUTE_MS),
      day: freshWindow(now, DAY_MS),
      tokensToday: 0,
      cooldownUntil: 0,
      chain: Promise.resolve(),
    };
    state.set(key, s);
  }
  if (now >= s.minute.resetAt) s.minute = freshWindow(now, MINUTE_MS);
  if (now >= s.day.resetAt) {
    s.day = freshWindow(now, DAY_MS);
    s.tokensToday = 0;
  }
  return s;
};

const sleep = (ms: number) =>
  new Promise<void>(resolve => setTimeout(resolve, Math.max(0, ms)));

export type Limits = { rpm?: number; rpd?: number; tpd?: number };

/**
 * Headroom kept in reserve against the daily token ceiling.
 *
 * Token cost is only known *after* a call returns, so a provider sitting just
 * under its limit will still overshoot on the next request. Groq rejected a
 * request needing 1,084 tokens with 199,136 of 200,000 already spent — the
 * request was refused outright, wasting a round trip and failing the task.
 * Treating the provider as spent once the remaining budget is too small to fit
 * a realistic call converts that hard failure into a clean, early failover.
 */
const TPD_RESERVE = 8_000;

export type Availability =
  | { ok: true }
  | { ok: false; reason: string; retryAfterMs: number };

/**
 * Cheap pre-flight check. Lets the router skip a provider that is cooling down
 * or has spent its daily allowance without paying for a network round trip.
 */
export const checkAvailability = (
  key: string,
  limits: Limits
): Availability => {
  const s = stateFor(key);
  const now = Date.now();
  if (s.cooldownUntil > now) {
    return {
      ok: false,
      reason: s.cooldownReason ?? "cooling down",
      retryAfterMs: s.cooldownUntil - now,
    };
  }
  if (limits.rpd !== undefined && s.day.count >= limits.rpd) {
    return {
      ok: false,
      reason: "daily request limit reached",
      retryAfterMs: s.day.resetAt - now,
    };
  }
  if (limits.tpd !== undefined && s.tokensToday >= limits.tpd - TPD_RESERVE) {
    return {
      ok: false,
      reason: "daily token limit reached",
      retryAfterMs: s.day.resetAt - now,
    };
  }
  return { ok: true };
};

/**
 * Waits until the caller may issue a request, then records it.
 * Calls are serialised per key so that N concurrent callers space out instead
 * of all observing the same "there is room" state and firing together.
 */
export const acquireSlot = async (
  key: string,
  limits: Limits
): Promise<void> => {
  const s = stateFor(key);
  const run = s.chain.then(async () => {
    for (;;) {
      const cur = stateFor(key);
      const now = Date.now();
      if (cur.cooldownUntil > now) {
        await sleep(Math.min(cur.cooldownUntil - now, MINUTE_MS));
        continue;
      }
      if (limits.rpm !== undefined && cur.minute.count >= limits.rpm) {
        await sleep(cur.minute.resetAt - now);
        continue;
      }
      cur.minute.count += 1;
      cur.day.count += 1;
      return;
    }
  });
  // Keep the chain alive even if this link rejects, so one failure does not
  // permanently wedge the queue for the provider.
  s.chain = run.then(
    () => undefined,
    () => undefined
  );
  await run;
};

/** Mark a provider unavailable, e.g. after a 429 or a quota-exhausted 412. */
export const markUnavailable = (
  key: string,
  reason: string,
  retryAfterMs: number
): void => {
  const s = stateFor(key);
  s.cooldownUntil = Math.max(s.cooldownUntil, Date.now() + retryAfterMs);
  s.cooldownReason = reason;
};

/**
 * Record token spend reported by a completed call.
 *
 * Called with the provider's own `usage.total_tokens` so the local ledger
 * tracks the same number the provider is metering, rather than an estimate.
 */
export const recordTokens = (key: string, totalTokens: number): void => {
  if (!Number.isFinite(totalTokens) || totalTokens <= 0) return;
  const s = stateFor(key);
  s.tokensToday += totalTokens;
};

export const describeState = (key: string, limits: Limits) => {
  const s = stateFor(key);
  const now = Date.now();
  return {
    cooling: s.cooldownUntil > now,
    cooldownReason: s.cooldownUntil > now ? s.cooldownReason : undefined,
    cooldownMsRemaining: Math.max(0, s.cooldownUntil - now),
    requestsThisMinute: s.minute.count,
    requestsToday: s.day.count,
    tokensToday: s.tokensToday,
    rpm: limits.rpm,
    rpd: limits.rpd,
    tpd: limits.tpd,
  };
};

/** Test seam: clears all pacing state. */
export const __resetThrottle = (): void => {
  state.clear();
};
