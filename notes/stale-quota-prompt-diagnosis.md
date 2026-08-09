# Why the "add your API key" banner survived adding a Gemini key

Reported twice with the same visible symptom and two different causes. The first
round (checkpoint 835459c1) was a genuine fix; it just did not go far enough.

## Measured facts

| Fact | Value | Source |
| --- | --- | --- |
| Zomato stored failure | `verifiedExtraction.people: OpenRouter rate-limited (429) after 3 retries` | `leads.verifiedExtract` |
| When it was written | 2026-08-08 15:19 UTC | `leads.verifiedExtractAt` |
| Last successful LLM call | 2026-08-09 06:31 UTC, `gemini-3.1-flash-lite` | `llm_usage` |
| Tenant's own Gemini row | exists, `settingValue IS NULL` | `app_settings` |
| Effective Gemini key | platform env key, resolves and serves | `getGeminiKey` |

## The actual cause

Both conditions the prompt checked were satisfied, so by its own logic it was
right to render:

1. the lead's own failure text is quota-shaped — true, and permanently so;
2. the tenant has no personal key — also true, because the user's Gemini key
   went into the platform/env slot, leaving the tenant row NULL.

What the logic never asked is whether either fact still *matters*. A
`verifiedExtract` failure string is frozen at write time; it cannot expire on its
own. The refusal it records happened under OpenRouter roughly fifteen hours
before the Gemini rung existed. Presenting it unqualified turns a historical
event into a standing instruction — and the instruction it gave was to acquire
capacity the app already had.

## Fix

Two additional conditions, both about the present rather than the past:

- **`providerServing`** — true when any provider will serve this tenant,
  *including* the platform key. Kept deliberately separate from
  `ownKeyConfigured`, because they answer different questions ("does anything
  work?" vs "did I paste a key?") and only the pair distinguishes a real
  exhaustion from a stale record. Collapsing them was the original mistake.
- **`isStaleQuotaFailure`** — a success recorded *after* the failure was written
  proves the refusal lifted. Not tenant-scoped: capacity is a property of the
  providers, so a cron-path success is equally good evidence.

Suppressing the prompt alone would have been insufficient. The raw error text
stays on screen reading "rate-limited (429)", so a silent row leaves a failure
with no stated remedy. `StaleQuotaNotice` replaces the prompt and names the
remedy that actually applies: re-run the extraction.

## Corrected alongside

`quotaPressure` on the lead detail page (used for research failures, which store
no message) counted only refusals. A day containing both refusals and successes
is exactly what a ladder descending to a working rung looks like, so the old test
labelled a healthy day exhausted. It now also requires zero successes.

## Verified

Against the live values above, via the real exported functions:
`shouldPromptForKey = false`, `shouldShowStaleQuotaNotice = true`.

A genuine outage is still reported: with no provider serving and the last success
predating the failure, the prompt returns true. Pinned in
`server/quotaPromptRecovery.test.ts`, including a matrix assertion that exactly
one of the two states shows — never both, never neither.
