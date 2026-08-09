import { describe, expect, it } from "vitest";

import {
  isStaleQuotaFailure,
  shouldPromptForKey,
  shouldShowStaleQuotaNotice,
} from "../client/src/components/leadline/QuotaKeyPrompt";

/**
 * Second report of the same visible symptom, different cause.
 *
 * The first fix made the prompt per-lead and key-aware. It still asked only
 * "was this failure quota-shaped?" and never "is that still true?" — so the
 * Zomato row kept demanding a key. Measured from the live database:
 *
 *   - the stored failure is "verifiedExtraction.people: OpenRouter rate-limited
 *     (429) after 3 retries", written 08 Aug 15:19, BEFORE the Gemini rung existed
 *   - llm_usage shows gemini-3.1-flash-lite ok=1 at 09 Aug 06:18
 *   - the tenant's own gemini_api_key row exists but its value is NULL, so
 *     `ownKeyConfigured` was correctly false — the platform key is serving
 *
 * So both original conditions were satisfied and the prompt was, by its own
 * logic, right to show. The logic was the thing that was wrong: a stored failure
 * string is frozen at write time and cannot expire on its own.
 */
describe("quota prompt after the ladder recovers", () => {
  const staleQuotaFailure =
    "verifiedExtraction.people: OpenRouter rate-limited (429) after 3 retries";
  const failedAt = new Date("2026-08-08T15:19:43Z");
  const servedAfter = new Date("2026-08-09T06:18:43Z");
  const servedBefore = new Date("2026-08-08T10:00:00Z");

  it("stops demanding a key once a provider is serving, even without a personal key", () => {
    // The reported case. The platform Gemini key answers every call, so asking
    // the user to supply capacity they already have is false advice.
    expect(
      shouldPromptForKey({
        leadFailureText: staleQuotaFailure,
        ownKeyConfigured: false,
        providerServing: true,
        failedAt,
        lastProviderSuccessAt: servedAfter,
      }),
    ).toBe(false);
  });

  it("stops demanding a key when a success postdates the failure", () => {
    // Independent of key configuration: a later success is direct evidence the
    // refusal has lifted. Tested with providerServing false so this asserts the
    // timestamp rule on its own rather than riding on the flag above.
    expect(
      shouldPromptForKey({
        leadFailureText: staleQuotaFailure,
        ownKeyConfigured: false,
        providerServing: false,
        failedAt,
        lastProviderSuccessAt: servedAfter,
      }),
    ).toBe(false);
  });

  it("still demands a key during a genuine, current exhaustion", () => {
    // The prompt must not be defanged into never appearing. With no provider
    // serving and the last success PREDATING the failure, the refusal stands and
    // adding a key is the correct remedy.
    expect(
      shouldPromptForKey({
        leadFailureText: staleQuotaFailure,
        ownKeyConfigured: false,
        providerServing: false,
        failedAt,
        lastProviderSuccessAt: servedBefore,
      }),
    ).toBe(true);
  });

  it("still demands a key when nothing has ever succeeded", () => {
    // A brand-new install with no llm_usage rows must not read as "recovered".
    expect(
      shouldPromptForKey({
        leadFailureText: staleQuotaFailure,
        ownKeyConfigured: false,
        providerServing: false,
        failedAt,
        lastProviderSuccessAt: null,
      }),
    ).toBe(true);
  });

  it("explains the recovery instead of going silent", () => {
    // Suppressing the prompt is necessary but not sufficient: the error text on
    // screen still reads "rate-limited (429)", so with no replacement the user
    // is left with a failure and no stated remedy. The notice names the re-run.
    expect(
      shouldShowStaleQuotaNotice({
        leadFailureText: staleQuotaFailure,
        providerServing: true,
        failedAt,
        lastProviderSuccessAt: servedAfter,
      }),
    ).toBe(true);
  });

  it("never explains a non-quota failure as a recovered quota problem", () => {
    // "No contacts found" is a finding, not an outage. Attaching a quota story
    // to it would send the user to re-run something that will fail identically.
    expect(
      shouldShowStaleQuotaNotice({
        leadFailureText: "No verified contacts found on any reachable page",
        providerServing: true,
        failedAt,
        lastProviderSuccessAt: servedAfter,
      }),
    ).toBe(false);
  });

  it("shows exactly one of the two states, never both and never neither", () => {
    // These are alternatives, and a row showing "add a key" beside "no key
    // needed" is worse than either alone. Asserted across the whole matrix.
    const cases = [
      { providerServing: true, lastProviderSuccessAt: servedAfter },
      { providerServing: false, lastProviderSuccessAt: servedAfter },
      { providerServing: false, lastProviderSuccessAt: servedBefore },
      { providerServing: false, lastProviderSuccessAt: null },
    ];
    for (const c of cases) {
      const args = { leadFailureText: staleQuotaFailure, failedAt, ...c };
      const prompt = shouldPromptForKey({ ...args, ownKeyConfigured: false });
      const notice = shouldShowStaleQuotaNotice(args);
      expect(prompt !== notice).toBe(true);
    }
  });
});

describe("isStaleQuotaFailure", () => {
  it("accepts ISO strings as well as Date objects", () => {
    // tRPC + superjson returns Dates, but the lead row's timestamp can arrive as
    // a string from some call paths, and a silent NaN comparison would read as
    // "not stale" — failing closed toward showing the wrong banner.
    expect(
      isStaleQuotaFailure({
        failedAt: "2026-08-08T15:19:43Z",
        lastProviderSuccessAt: "2026-08-09T06:18:43Z",
      }),
    ).toBe(true);
  });

  it("treats an unparseable timestamp as not stale rather than throwing", () => {
    expect(
      isStaleQuotaFailure({ failedAt: "not a date", lastProviderSuccessAt: new Date() }),
    ).toBe(false);
  });

  it("is false when the success and failure are simultaneous", () => {
    // Equal timestamps prove nothing about ordering, so the failure stands.
    const t = new Date("2026-08-09T06:18:43Z");
    expect(isStaleQuotaFailure({ failedAt: t, lastProviderSuccessAt: t })).toBe(false);
  });
});
