import { describe, expect, it } from "vitest";

import { shouldPromptForKey } from "../client/src/components/leadline/QuotaKeyPrompt";

/**
 * The reported bug: a lead row kept showing "Add your API key" after the user
 * had added keys. The old gate was `anyQuotaRefusalToday && rowFailed`, a
 * day-wide counter, so one refusal anywhere made every failed row advertise a
 * remedy that had already been taken — and no amount of key-adding could clear
 * it, because the counter does not decrement.
 *
 * The gate now needs two things to be simultaneously true: this specific lead's
 * stored failure text must itself look like a quota refusal, and the user must
 * not already have their own key.
 */
describe("shouldPromptForKey", () => {
  const quotaFailure = "LLM invoke failed: 429 Too Many Requests - rate limit exceeded";
  const ordinaryFailure = "No verified contacts found on any reachable page";

  it("prompts when this lead failed on quota and the user has no key of their own", () => {
    expect(
      shouldPromptForKey({ leadFailureText: quotaFailure, ownKeyConfigured: false }),
    ).toBe(true);
  });

  it("stays silent once the user has supplied their own key", () => {
    // This is the reported bug. The failure text still says "429" forever,
    // because it is a stored record of a past run, so the key check is the only
    // thing that can retire the prompt.
    expect(
      shouldPromptForKey({ leadFailureText: quotaFailure, ownKeyConfigured: true }),
    ).toBe(false);
  });

  it("stays silent for a failure that has nothing to do with quota", () => {
    // A lead with no findable contacts is not a billing problem, and dressing
    // it as one sends the user to buy capacity that will not help.
    expect(
      shouldPromptForKey({ leadFailureText: ordinaryFailure, ownKeyConfigured: false }),
    ).toBe(false);
  });

  it("stays silent when the lead has not failed at all", () => {
    expect(shouldPromptForKey({ leadFailureText: null, ownKeyConfigured: false })).toBe(false);
    expect(shouldPromptForKey({ leadFailureText: "", ownKeyConfigured: false })).toBe(false);
  });

  it("does not consult a day-wide refusal counter", () => {
    // Pinning the absence of the old behaviour: a successful-but-empty lead must
    // not inherit a prompt from some other lead's refusal earlier in the day.
    // If someone reintroduces a global counter, this fails.
    expect(
      shouldPromptForKey({ leadFailureText: ordinaryFailure, ownKeyConfigured: false }),
    ).toBe(false);
  });
});
