import { describe, it, expect } from "vitest";
import { isQuotaFailure } from "../client/src/components/leadline/QuotaKeyPrompt";

/**
 * The prompt's whole value rests on this predicate: show it on a quota failure
 * and it is the exact remedy, show it on an ordinary failure and it wrongly
 * blames billing for a data problem. So the negative cases matter as much as
 * the positive ones and are asserted just as thoroughly.
 */
describe("isQuotaFailure", () => {
  it("recognises the three failure shapes the provider ladder actually emits", () => {
    // Groq's exhaustion response, verbatim from the 412 body.
    expect(isQuotaFailure('LLM invoke failed: 412 Precondition Failed – {"code":9,"message":"your account has hit a usage exhausted"}')).toBe(true);
    // OpenRouter's rate-limit, as surfaced by openRouterJsonCall.
    expect(isQuotaFailure("verifiedExtraction.people: OpenRouter rate-limited (429)")).toBe(true);
    // The generic wording used when a rung reports a spent daily allowance.
    expect(isQuotaFailure("Daily quota reached for this provider")).toBe(true);
  });

  it("ignores ordinary extraction failures so they are not misread as billing problems", () => {
    expect(isQuotaFailure("No contact details were found for CloudHarbor Software")).toBe(false);
    expect(isQuotaFailure("Research failed — web search may be temporarily unavailable.")).toBe(false);
    expect(isQuotaFailure("Model returned unparseable JSON")).toBe(false);
  });

  it("treats a missing message as not-quota rather than guessing", () => {
    expect(isQuotaFailure(null)).toBe(false);
    expect(isQuotaFailure(undefined)).toBe(false);
    expect(isQuotaFailure("")).toBe(false);
  });

  it("matches regardless of case, since provider wording is not stable", () => {
    expect(isQuotaFailure("USAGE EXHAUSTED")).toBe(true);
    expect(isQuotaFailure("Rate Limited")).toBe(true);
  });
});
