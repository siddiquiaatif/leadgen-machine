# Should LeadLine add Gemini 2.5 Flash as a provider rung?

Assessed 08 Aug 2026. Short answer: yes, and it should sit at the top of the
ladder — but the quota exhaustion the user is seeing is only partly a provider
problem, and adding Gemini without the second fix below would leave most of it
in place.

## What the usage table actually says

Measured from `llm_usage` (not estimated):

| Provider | Calls | Succeeded | Failed | Quota refusals |
|---|---|---|---|---|
| groq | 308 | 71 | 237 | 236 |
| openrouter | 224 | 125 | 99 | 95 |
| selfhosted | 12 | 0 | 12 | 0 |

Groq's success rate is 23%. Of its 237 failures, 236 are quota refusals — so
essentially every Groq failure is "allowance used up", not a bad request. This
confirms the user's report is a real capacity ceiling, not sporadic error.

Per-day detail:

| Day | Provider | Calls | OK |
|---|---|---|---|
| 2026-08-08 | groq | 71 | 28 |
| 2026-08-08 | openrouter | 43 | 41 |
| 2026-08-06 | groq | 164 | 21 |
| 2026-08-06 | openrouter | 143 | 47 |

On 06 Aug the ladder made 307 LLM calls in one day. That is the number that
matters for the Gemini question, because Gemini's free tier is bounded by
requests per day, not tokens per day.

## Call cost per lead

Label distribution since 06 Aug: `contactEnrichment` 133, `verifiedExtraction.people`
133, `researchAndScoreLead` 81, `verifiedExtraction.profile` 73. A fully
processed lead therefore costs **4 LLM calls** (research, enrichment, people,
profile).

## Gemini free tier, from Google's own docs

- Free tier for `gemini-2.5-flash`: input and output tokens **free of charge**.
- The published free-tier number that binds is **requests per day**. Google no
  longer publishes a single universal RPM/TPM table — rate limits are per
  project and visible only in AI Studio — so the exact RPD for a given project
  must be read from that project's rate-limit page rather than assumed.
- Widely reported free RPD for the 2.5 Flash family is 1,500/day shared with
  Flash-Lite, but at least one report describes projects capped far lower. This
  variance is the single biggest uncertainty and is why the implementation must
  read the real limit from the 429 rather than trust a constant.
- Google Search grounding is NOT free on the free tier for 2.5 Flash beyond
  500 RPD, and it is billed per search at $35/1,000 grounded prompts on paid.
  **We must not enable Gemini's grounding tool** — Jina Reader already does
  retrieval at zero cost, and grounding is exactly how a "free" model turns
  into a metered bill.
- Free-tier content IS used to improve Google's products. For a lead-research
  tool sending public company data this is defensible, but it is a real
  difference from the paid tier and the user should decide knowingly.

## Capacity, if Gemini is added

At 4 calls per lead:

| Free RPD | Leads/day |
|---|---|
| 250 (pessimistic, if the project is capped low) | 62 |
| 1,500 (commonly reported) | 375 |

Compare Groq, whose binding limit is ~200k tokens/day. At the current 12k-char
evidence cap (~3k input tokens/call, ~12k tokens/lead) that is roughly **17
leads/day** — consistent with the observed exhaustion after a couple of dozen
leads.

So Gemini is plausibly a 4x–20x capacity increase over the current top rung.
That is the benefit, and it is large.

## Why it fits this codebase cheaply

Gemini exposes an OpenAI-compatible endpoint at
`https://generativelanguage.googleapis.com/v1beta/openai/`. Verified live: it
responds `400 "Please pass a valid API key"` to a bogus bearer token, which
means the route exists and only the credential is missing. `openRouterAi.ts` is
already an OpenAI-shaped client (253 lines), so a Gemini rung is a near-copy
rather than a new integration, and the ladder in `aiProvider.ts` inserts rungs
at one place.

Gemini also supports JSON-schema structured output, which matters because the
ladder prefers rungs that can enforce shape — that is the stated reason Groq
sits above OpenRouter.

## The part Gemini does NOT fix

Two of the four calls per lead are avoidable, and this is where the quota is
really going:

1. `verifiedExtraction.profile` extracts industry/location/company size. For an
   Indian company the MCA filing already returns registered address and the
   registry gives legal form — deterministic data we currently pay a model to
   re-derive.
2. `contactEnrichment` and `verifiedExtraction.people` both read the same
   grounded pages for people and contacts, one after the other.

Halving calls per lead doubles leads/day on **every** rung including Gemini, and
costs no quota at all. Adding a provider raises the ceiling; removing redundant
calls lowers the floor. Doing only the first is the more expensive habit.

## Recommendation

1. Add Gemini as the **top** rung (free, highest capacity), keeping the
   one-directional descent Gemini -> Groq -> OpenRouter so the ladder still
   cannot escalate into metered spend.
2. Never enable Gemini's Google Search grounding tool. Retrieval stays with
   Jina Reader.
3. Read the real rate limit from the 429 response rather than hard-coding an
   RPD, because the free allowance is per project and not reliably published.
4. Treat the redundant-call reduction as a separate follow-up with its own
   measurement, not as part of this change.

## Key validation result (08 Aug 2026) — blocked, and not by a bad key

The supplied `GEMINI_API_KEY` authenticates correctly. `GET /v1beta/openai/models`
returns **200** and lists Gemini models, which proves the credential is valid, the
Generative Language API is enabled on the project, and the OpenAI-compatible route
is reachable.

Every *generation* call fails:

```
429 RESOURCE_EXHAUSTED
"Your prepayment credits are depleted. Please go to AI Studio at
 https://ai.studio/projects to manage your project and billing."
```

Reproduced across `gemini-2.5-flash`, `gemini-2.5-flash-lite` and
`gemini-2.0-flash`, and on the native `:generateContent` endpoint as well as the
OpenAI-compatible one. So it is neither model-specific nor surface-specific.

Diagnosis: this key's project is on **prepaid billing**, not the free tier. That
distinction matters and is easy to miss — the message says "credits depleted",
not "free quota exceeded". A genuine free-tier project that had exhausted its
daily allowance would return a quota message naming the per-day limit and would
reset at midnight Pacific. A prepay project with a zero balance returns this, and
it does **not** reset with the clock; it needs either credits added or the project
switched to free-tier usage.

Consequence for the plan: the capacity argument in this note is unaffected — it
rests on Google's published free-tier terms, not on this key. But the key as
supplied cannot serve traffic, so wiring it in as the top rung would produce a
rung that 429s on every call and silently descends to Groq, i.e. all of the code
and none of the benefit. The credential needs resolving first.

Two paths, and the choice is the user's because one may cost money:
- Create a key on a project with **no billing account attached**. A project
  without billing uses the free tier by default, which is the arrangement the
  capacity table assumes.
- Or add prepaid credits to this project, which is paid usage and defeats the
  zero-cost requirement.

Implementation is otherwise ready to proceed: the endpoint shape is confirmed and
`openRouterAi.ts` is the template.

## Implementation landed (09 Aug 2026) — rung wired, key still the blocker

External facts recorded verbatim so they survive context loss:

- OpenAI-compatible base URL used by `geminiAi.ts`:
  `https://generativelanguage.googleapis.com/v1beta/openai` (chat at `/chat/completions`).
- Native surface used for raw probes:
  `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`
  with header `x-goog-api-key: <key>`.
- Free-key signup: https://aistudio.google.com/apikey — must be created on a project
  with NO billing account attached to land on the free tier.
- Rate limits: https://ai.google.dev/gemini-api/docs/rate-limits
- Grounding pricing (deliberately not enabled): https://ai.google.dev/gemini-api/docs/pricing
- Prepay billing docs cited in Google's own error text:
  https://ai.google.dev/gemini-api/docs/billing#prepay and https://ai.studio/projects

What was built:

- `server/geminiAi.ts` — OpenAI-compatible client mirroring `groqAi`/`openRouterAi`:
  same options in, validated `T` out, same error family. Two-model internal ladder
  (`gemini-2.5-flash` then `gemini-2.5-flash-lite`). Sends no `tools` array at all,
  pinned by a test, so Google Search grounding can never be billed.
- `server/aiProvider.ts` — Gemini inserted as the TOP rung: Gemini -> Groq ->
  OpenRouter, descent one-directional, so the ladder still cannot escalate into
  metered spend. Quota and outage refusals descend; an unusable answer does not.
- `server/leadgenRouter.ts` + `SettingsPage.tsx` — per-tenant Gemini key panel with
  validate-before-save, mirroring the Groq/OpenRouter panels. Key stored encrypted;
  resolution is tenant row -> global row -> `GEMINI_API_KEY` env.

Live probe of the wired rung returned `GeminiQuotaExhaustedError` (the typed error,
not a generic failure), which is exactly what the ladder needs in order to descend.
So the rung is correctly wired and only the key's project is unusable.

Re-probed the raw endpoint: still `429 RESOURCE_EXHAUSTED` / "Your prepayment credits
are depleted". Unchanged from the 08 Aug finding.

### One correction this exposed in my own copy

`GEMINI_QUOTA_EXHAUSTED` told the user their "free allowance is used up", which for
THIS key is wrong and actively misleading: a free-tier cap clears at midnight US
Pacific, whereas depleted prepay credits never clear with the clock. Both arrive as
an identical 429 RESOURCE_EXHAUSTED. Added `GEMINI_PREPAY_DEPLETED` plus
`isGeminiPrepayDepleted(body)`, and the error class now picks its message from the
response body — so every surface showing `err.message` reports the remedy that
actually applies without re-deriving it.

### Two ladder tests changed, and why it was the tests that were wrong

Adding a rung broke `aiProvider.test.ts` ("expected 3 rows, got 4") and
`generateProductDetails.test.ts`. Both asserted a hard-coded rung list, so they were
testing the ladder's current *membership* rather than its *invariants* — a shape that
fails on every future rung addition regardless of correctness. Rewritten to assert
what actually matters: every attempted rung leaves an audit row, rungs appear in
descent order and are never revisited, only the final row succeeds, and an exhausted
paid provider does not fail the user's click. `happyPath()` also now serves the
Gemini host, since that rung is genuinely attempted first now.

## Second key verified (09 Aug 2026) — usable, but 2.5 Flash is NOT

The replacement key is a genuinely different situation from the first. Measured, not assumed:

- Credential authenticates: `GET /models` -> 200, 50 models visible.
- The prepay-depleted refusal is GONE. No "prepayment credits are depleted" anywhere.
- But `gemini-2.5-flash` and `gemini-2.5-flash-lite` — the two models the client was
  pinned to — both return **404 NOT_FOUND**: "This model is no longer available to new
  users. Please update your code to use a newer model."

The important part: **the models list is not an availability signal.** `gemini-2.5-flash`
appears in the list with full metadata (1,048,576 input token limit, `generateContent` in
`supportedGenerationMethods`) and then 404s on use. So the only way to know what a project
can serve is to attempt a generation on each candidate. Did that across all 17 text-capable
Gemini models via `gemini-models.mts`.

Servable on this project (6), latency for an 8-token reply:

| Model | Latency |
|---|---|
| gemini-3.1-flash-lite | 613 ms |
| gemini-3.5-flash-lite | 657 ms |
| gemini-3.1-flash-lite-preview | 727 ms |
| gemini-3.5-flash | 760 ms |
| gemini-3.6-flash | 1209 ms |
| gemini-3-flash-preview | 1228 ms |

Refused (11): every 2.0 and 2.5 model, and every `-pro` variant. The 2.x and pro tiers
return 429 "You exceeded your current quota, please check your plan and billing details",
i.e. those tiers have no free allocation on this project, whereas the 3.x flash line does.

### Consequence for the rung

The client's internal ladder (`2.5-flash` -> `2.5-flash-lite`) is now composed *entirely* of
unavailable models, so every Gemini call would 404 and the rung would be dead weight. Worse,
a 404 is classified as neither quota nor outage, so it would surface as a hard failure
instead of descending to Groq.

Two fixes required:

1. Repoint the internal ladder at measured-servable models: `gemini-3.5-flash` (best
   capability/latency balance, 760 ms) -> `gemini-3.1-flash-lite` (fastest, 613 ms) ->
   `gemini-3.5-flash-lite`. Deliberately NOT using a `-preview` model as primary: previews
   are withdrawn without notice, which is exactly the failure just hit.
2. Treat 404 "no longer available" as a retryable-model condition rather than fatal: try the
   next model in the internal ladder, and if all are gone, descend to Groq rather than
   failing the user's click. Google has now demonstrated it retires models under live users,
   so this needs to be structural, not a one-time model swap.

## Both fixes landed and verified live (09 Aug 2026) — the rung now serves

Ladder repointed to `gemini-3.5-flash` -> `gemini-3.1-flash-lite` -> `gemini-3.5-flash-lite`,
and `isGeminiModelRetired(status, body)` added so a 404 advances to the next model. When every
model in the rung is retired the client raises `GeminiUnavailableError`, which is precisely
what the outer ladder reads as "this rung cannot serve" — so a future Google retirement
degrades to Groq instead of failing the user's click. Applied to the text path as well as the
JSON path, since `geminiTextCall` had the same single-model assumption.

Live results:

| Probe | Result |
|---|---|
| Gemini rung direct, json_schema | PASS 3211 ms via `gemini-3.5-flash`, valid JSON |
| Outer ladder, first attempt | `provider: "groq"` — Gemini bypassed |
| Outer ladder, after preference fix | `provider: "gemini"`, `fellBack: false` |

### Why the outer ladder bypassed a correctly-wired top rung

`DEFAULT_AI_PROVIDER` is `"gemini"`, but `getAiProvider()` reads the persisted
`app_settings.ai_provider` row FIRST and only falls back to the constant when that row is
missing or unreadable. The row still held `"groq"` from the earlier Groq work, so the default
was never consulted. **Editing the constant could not have fixed this** — a stored user
preference outranks a code default by design, which is the correct precedence and not a bug.

Set the row to `gemini`; re-probe returns the Gemini rung.

Generalisable: any future "the new top rung isn't being used" should check
`app_settings.ai_provider` before reading ladder code.

### Audit trail

`llm_usage` now carries `provider = gemini`, `model = gemini-3.5-flash` success rows next to
the historical `gemini-2.5-flash` failure rows (quota / unreachable / error). The retirement is
therefore legible in the data itself, not only in this note — the model column distinguishes
the two generations.

Regression cover: `geminiModelRetirement.test.ts` (11 tests) pins the retirement classifier
against the verbatim live 404 body, asserts 429/400/500 are NOT misread as retirement, asserts
the ladder holds no `gemini-2.\*` model and no `-preview` primary, and asserts both the
advance-to-sibling and all-retired-descend paths for the JSON and text surfaces.

## Measured per-model rate limits (09 Aug 2026) — the ladder order was wrong

A live probe of the primary model returned a 429 whose body names the metric and the number:

```
Quota exceeded for metric:
  generativelanguage.googleapis.com/generate_content_free_tier_requests,
  limit: 20, model: gemini-3.5-flash
Please retry in 51.98s
```

Two things follow, and both were previously assumed rather than measured:

1. **The free-tier limit is per MODEL, not per project.** In the same probe run,
   `gemini-3.5-flash` refused with 429 while `gemini-3.1-flash-lite` and
   `gemini-3.5-flash-lite` both returned **200**. So the rung as a whole is far from
   exhausted when its primary is — which is exactly what the internal model ladder is for,
   provided it treats 429 as "advance to the next model", not only as "descend a rung".
2. **The refusal is short-window (a per-minute quota), not the daily cap.** The retry hint is
   ~52s. A per-day exhaustion would not offer a sub-minute retry. So the capacity table in
   this note (leads/day from RPD) is not contradicted by this 429; it is a burst limit hit by
   probing the same model repeatedly in seconds.

`limit: 20` is therefore a per-minute request budget on that model, and the earlier working
assumption that a single number bounds the whole rung was wrong.

### Consequence

`gemini-3.5-flash` was chosen as primary purely on latency (760 ms). But the flash-lite models
served fine while flash was rate-limited, so the ordering should prefer the model most likely
to answer, not the one that answers marginally faster. Reordered to
`gemini-3.1-flash-lite` -> `gemini-3.5-flash-lite` -> `gemini-3.5-flash`: the fastest measured
model (613 ms) leads, and flash becomes the fallback rather than the gate.

This also means the Gemini rung must walk its models on 429, otherwise a per-minute cap on one
model sends the whole rung down to Groq while two sibling models sit idle and available.

## Live end-to-end verification (09 Aug 2026) — rung is serving

Ran `providerJsonCallWithMeta` (the real entry point every feature uses, not the Gemini client
in isolation) against the updated key:

```
provider=gemini  fellBack=false  ms=2699
data={"city":"Paris"}
```

`fellBack=false` is the load-bearing part: the answer came from the top rung, so nothing
descended to Groq or OpenRouter. Confirmed independently in the audit table:

```
label=live-gemini-verify  model=gemini-3.1-flash-lite  calls=2  successes=2  quota_refusals=0
```

Note on reading `llm_usage`: success is recorded in the **`ok`** column, and `outcome` is left
NULL on success (it only carries a value for failures: `quota`, `unreachable`, `error`). A first
pass at this query grouped on `outcome` and reported "0 successes" for rows that had in fact
all succeeded. Use `SUM(ok)`, not `outcome = 'success'` — no such outcome value is ever written.

### Prior rows in the table are expected, not contradictory

`gemini-2.5-flash` (24 calls, 0 successes) and `gemini-3.5-flash` (21 calls, 0 successes) are
the retirement and prepay-depletion probes from earlier today. They are the evidence trail for
why the ladder was repointed, not live failures.

## Six aiProvider.test.ts failures after the key started working — real defect, not a test problem

`server/aiProvider.test.ts` does not stub `geminiAi`, so once a WORKING key entered the
environment the real Gemini client began serving inside those specs. Six tests then failed with
`GeminiEmptyAnswerError`. They passed before only because the key was unusable — the rung failed
with a quota error, which the ladder descends past.

### Correction: NOT a wiring asymmetry. My first read was wrong.

I assumed `GroqEmptyAnswerError` was in the ladder's descend set and Gemini's was missing. Reading
`aiProvider.ts` and `aiProvider.test.ts` shows the opposite: an unusable ANSWER deliberately does
NOT descend, on ANY rung. There is a spec asserting exactly that for Groq — "does not descend when
Groq answers but the answer is unusable" — with the reasoning that the rung worked, the model just
produced nothing validatable, so re-running the same prompt elsewhere burns a second provider's
quota on a prompt-shaped problem. The Gemini rung follows the same rule, with the same comment.
So the ladder behaves correctly and consistently.

The real cause is a TEST ISOLATION defect, not a production defect. These specs stub `groqAi`,
`openRouterAi` and `_core/llm`, but NOT `geminiAi`. With the old unusable key the unstubbed Gemini
rung failed with a quota error, which descends, so the specs passed by luck. With a working key
the real client now makes a real HTTP call inside unit tests and answers something that does not
satisfy `validate` (which demands `{ok: true}`), producing a legitimate empty-answer error that
correctly does not descend — so the spec's expected rung is never reached.

Two things wrong with leaving it: these specs make live network calls and consume real free-tier
request budget on every run, and they are non-deterministic — they would pass or fail depending on
whether a key happens to be present and what the model happens to say.

Fix: stub `geminiAi` in `aiProvider.test.ts` the same way `groqAi` is stubbed (partial mock via
`importOriginal`, so the real error classes remain), and drive the Gemini rung explicitly per test.
Live Gemini behaviour stays covered by `geminiRung.test.ts`, `geminiModelRetirement.test.ts`,
`geminiRateLimitWalk.test.ts` and `geminiKeyValidation.test.ts`, which are written for it.
## "Test Gemini" button fails while the rung works — root cause measured (09 Aug)

Reported from the published site: Settings -> Test Gemini returns "The Gemini model replied but
produced no usable answer." Meanwhile the rung serves the real pipeline correctly (verified
provider=gemini, fellBack=false). So the fault is in the PROBE, not the client or the ladder.

Cause: `testGemini` passes `maxTokens: 16`. Measured against gemini-3.1-flash-lite, same prompt,
only the budget varied:

| maxOutputTokens | finishReason | returned text |
|---|---|---|
| 16 | MAX_TOKENS | `{"` |
| 64 | STOP | `{\n  "ok": true\n}` |
| 256 | STOP | `{"ok": true}` |

At 16 tokens the model emits ONE token and is cut off mid-literal, so the parse legitimately
fails and `GeminiEmptyAnswerError` is correct — the answer really was unusable. The bug is that
16 tokens cannot express the answer being demanded.

Why 16 was chosen: copied from the Groq/OpenRouter probes, where it is fine. Gemini differs
because it pretty-prints JSON when `responseMimeType: application/json` is set (note the `\n  `
indentation at 64), so the same payload costs more tokens here than on the other rungs. A budget
that is generous on one provider is not transferable to another.

Also worth noting: `finishReason: MAX_TOKENS` was available in the response and would have named
this precisely, but the client discards it and reports the generic "no usable answer". A truncation
is a different fault from a model rambling non-JSON, and the remedies differ (raise the budget vs
fix the prompt), so it should be surfaced.

Fix: raise the probe budget well clear of the measured floor, and have the client distinguish a
MAX_TOKENS truncation from an unparseable answer in its message.

### Verified fixed (09 Aug)

Live, same key, only the budget varied — the old and new probe budgets side by side:

```
budget=16  -> GeminiEmptyAnswerError: "The Gemini reply was cut off by the response token limit
              before it formed valid JSON. Raise the token budget for this call."
              detail: gemini-3.1-flash-lite reply was truncated ... (last reply 2 chars)
budget=128 -> OK {"ok":true}
```

So the probe now succeeds, and the 16-token case — which is what the user hit — reports the
actual cause instead of blaming the model. The two-character reply confirms the diagnosis
exactly: one token emitted, then the ceiling.

`finishReason` is now carried out of the OpenAI-compatible envelope (`finish_reason`) into
`GeminiAttemptResult`, and `isGeminiTruncated` accepts both that spelling and the native
endpoint's `MAX_TOKENS`, because the client uses one door and the probes used the other.

The repair retry also no longer claims a truncation "will be retried" in the log — the budget is
the constraint, so a retry is deterministic and saying otherwise misdirects whoever reads it.
