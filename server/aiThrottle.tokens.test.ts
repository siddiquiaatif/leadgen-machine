import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetThrottle,
  checkAvailability,
  describeState,
  recordTokens,
} from "./aiThrottle";

/**
 * Token-per-day accounting.
 *
 * Motivated by a real failure: Groq refused a request needing 1,084 tokens
 * with 199,136 of 200,000 already spent. Request-count throttling could not
 * see this coming, because the request ceiling was nowhere near reached — the
 * token budget was the binding limit. The reserve exists because token cost is
 * only known after a call returns, so a provider sitting just under the line
 * would still overshoot on its next call.
 */
describe("token-per-day accounting", () => {
  const key = "groq:openai/gpt-oss-120b";
  const limits = { rpm: 30, rpd: 1000, tpd: 200_000 };

  beforeEach(() => {
    __resetThrottle();
  });

  it("stays available while plenty of token budget remains", () => {
    recordTokens(key, 50_000);
    expect(checkAvailability(key, limits)).toEqual({ ok: true });
  });

  it("blocks once spend enters the reserve, before the hard limit is hit", () => {
    // Under the raw 200k ceiling, but too little headroom for a real call —
    // exactly the state that produced the upstream rejection.
    recordTokens(key, 199_136);
    const availability = checkAvailability(key, limits);
    expect(availability.ok).toBe(false);
    if (!availability.ok) {
      expect(availability.reason).toBe("daily token limit reached");
      expect(availability.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("accumulates spend across calls", () => {
    recordTokens(key, 100_000);
    recordTokens(key, 95_000);
    expect(describeState(key, limits).tokensToday).toBe(195_000);
    expect(checkAvailability(key, limits).ok).toBe(false);
  });

  it("ignores missing or nonsensical usage figures", () => {
    recordTokens(key, Number.NaN);
    recordTokens(key, -5);
    recordTokens(key, 0);
    expect(describeState(key, limits).tokensToday).toBe(0);
    expect(checkAvailability(key, limits)).toEqual({ ok: true });
  });

  it("does not constrain providers that publish no token limit", () => {
    recordTokens(key, 5_000_000);
    expect(checkAvailability(key, { rpm: 30, rpd: 1000 })).toEqual({ ok: true });
  });

  it("reports token spend in the health snapshot", () => {
    recordTokens(key, 1_234);
    const state = describeState(key, limits);
    expect(state.tokensToday).toBe(1_234);
    expect(state.tpd).toBe(200_000);
  });
});
