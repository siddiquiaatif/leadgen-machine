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
