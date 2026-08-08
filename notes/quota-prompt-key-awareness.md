# "Add your API key" still shown after keys were added

Reported 09 Aug from the published site: the leads table shows "Add your API key →" under the
Zomato and HDFC rows even though keys have been entered in Settings.

## Measured state

`llm_usage` for the latest day:

| provider | calls | ok | quota refusals |
|---|---|---|---|
| groq | 107 | 60 | 47 |
| gemini | 63 | 18 | 15 |
| openrouter | 47 | 41 | 0 |

`app_settings`:

| key | userId | state |
|---|---|---|
| ai_provider | NULL (global) | SET |
| groq_api_key | NULL (global) | SET (56 chars) |
| openrouter_api_key | 1 | SET (193 chars) |
| gemini_api_key | 1 | **EMPTY** |

## Two separate defects

**1. The prompt does not know whether a key exists.** `LeadsPage` renders it on
`verifiedExtractStatus === "failed" && quotaPressure`, where `quotaPressure` is only
`todayTotals.quotaRefusals > 0`. Refusals are counted for the whole day across every provider, so
once any refusal is recorded the prompt appears on every failed row for the rest of the day —
regardless of whether the user has since supplied keys. Adding a key cannot clear it. The remedy
being advertised has already been taken.

Worse, the prompt is stale in a second sense: the failure it annotates was persisted on the lead
when the run failed. The Zomato row failed under Groq/OpenRouter exhaustion *before* Gemini
existed. That stored failure is a historical fact; the prompt presents it as a live instruction.

**2. The masked Gemini preview is BY DESIGN, not a save bug.** Corrected after reading
`getGeminiKey` in leadgenRouter.ts:1372. It resolves tenant row -> global row -> env and masks
whatever it finds, with a documented rationale: `configured: true` answers "will AI calls work for
me?" rather than "did I personally paste a key?". The Groq and OpenRouter panels behave
identically. So the `••••rkbg` preview is truthfully reporting the platform env key that is
serving the tenant's calls — the empty tenant row is simply an unused override.

That said, the display is ambiguous in one way that matters here: the user cannot tell whether the
preview reflects *their* key or the platform's. That ambiguity is exactly why they believed keys
were saved while the leads table still demanded one. Worth distinguishing the two sources in the
panel copy, but it is a clarity improvement, not a defect — and it is NOT the cause of the
reported symptom.

The single real defect is (1): the day-wide `quotaPressure` counter.

## Fix direction

- Make the prompt key-aware: suppress it when the tenant already has a key for a provider that
  could serve the failed call. "Add your key" is only useful advice to someone who has not.
- Distinguish "quota refused today" from "this lead's stored failure was a quota failure" — the
  row-level prompt should read the lead's own failure text, which `isQuotaFailure` already exists
  to classify, rather than a day-wide counter.
- Have the empty tenant Gemini row report honestly in Settings instead of showing a masked
  preview sourced from elsewhere.
