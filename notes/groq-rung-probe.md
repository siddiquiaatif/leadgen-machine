# Groq rung — probed capabilities (2026-08-04)

Everything here was measured against the live Groq API with the `GROQ_API_KEY`
already in the environment (key length 56, `GET /openai/v1/models` -> 200).
Recorded because a sandbox reset already destroyed one session's work, and
because I twice stated things about this ladder that turned out to be false.

## Ladder state that motivated this work

| Rung | Probe result |
|---|---|
| built-in Manus proxy | HTTP 412, `your account has hit a usage exhausted` |
| self-hosted (Ollama via ngrok) | curl exit / HTTP 000 — tunnel down, user's box off |
| Groq | HTTP 200 |

Both existing rungs are down at once, which is why every AI feature is dead.

## Corrections to earlier claims in this session

1. I said a "Groq/OpenRouter free-tier ladder" was built and checkpointed in an
   earlier phase. It never existed.
2. I then said "no provider ladder exists". Also false — `server/aiProvider.ts`
   has always had builtin -> selfhosted with a one-directional fallback and a
   `fellBack` flag. The correct task is inserting a rung, not building a ladder.

## Structured-output support, measured per model

`response_format: json_schema` is NOT uniformly supported on Groq:

| Model | `json_schema` | `json_object` | Latency (single short call) |
|---|---|---|---|
| `openai/gpt-oss-120b` | 200 OK | (n/a, schema preferred) | ~3.0s |
| `openai/gpt-oss-20b` | 200 OK | — | ~1.0s |
| `llama-3.3-70b-versatile` | 400 unsupported | 200 OK, clean JSON | ~4.0s |
| `qwen/qwen3.6-27b` | 400 unsupported | — | ~1.3s |
| `llama-3.1-8b-instant` | 400 unsupported | — | ~2.0s |

Without `response_format` at all, `llama-3.3-70b-versatile` wraps its reply in
```json fences — harmless, `parseLocalAiJson` strips fences, but it wastes tokens.

### Consequence for the implementation

This changes what I told the user earlier. I had said the Groq rung would have a
"weaker shape guarantee" than built-in because Groq has no reliable `json_schema`
equivalent. That is true of the llama/qwen models but NOT of `openai/gpt-oss-*`,
which accept the same `json_schema` payload the built-in path uses.

So the rung should:
- default to `openai/gpt-oss-120b` and pass `opts.schema` through as `json_schema`
  when the caller supplied one — same shape guarantee as built-in;
- fall back to `json_object` when no schema was supplied, or when the model in use
  rejects `json_schema` with a 400 naming `response_format`;
- always still run `validate()`, exactly like both existing rungs.

Model choice `gpt-oss-120b` over the faster `20b`: these are extraction jobs where
a wrong field is worse than a slow one, and 3s vs 1s is irrelevant next to the
5-25s grounding fetch that precedes it.

## OpenRouter

Deliberately not wired. The free llama slug returns 404 (retired), so OpenRouter
can only be a paid rung, which defeats the purpose of a free-tier ladder.

## Intra-rung model selection (current behaviour, 2026-08-05)

Groq rung uses model selection on `json_schema` failure — `llama-3.3-70b-versatile`
first, then `openai/gpt-oss-120b` if the schema is rejected, then `openai/gpt-oss-20b`,
and falls to the next rung (Cerebras / self-hosted) only if all Groq models fail.

This supersedes the "default to `openai/gpt-oss-120b`" conclusion above. That
reasoning was right about shape guarantees but drew the wrong operational conclusion:
it optimised the schema case by making *every* call pay 120b latency, including the
majority that supply no schema. Ordering fastest-first and stepping sideways on a 400
gets both — the common case is fast, and the schema case costs one extra Groq request
instead of a whole provider's overhead.

| Situation | What the rung does |
|---|---|
| No schema supplied | `llama-3.3-70b-versatile` with `json_object`, one request |
| Schema supplied | primary is asked with `json_object`, since it is measured to reject schemas — the shape guarantee comes from `validate()`; only models measured to accept schemas are sent the real `json_schema` payload |
| Schema-rejection 400 | advance to the next model in the ladder, logged, no cascade |
| 429 / quota | cascade out of the rung immediately — a 429 is an account-level verdict and all models share the account, so walking the list would only collect a second 429 |
| 5xx / timeout | advance to the next model; cascade only after the last one |
| Unusable JSON | one repair retry per model, then advance; `validate()` stays the authority on every model |

### `json_validate_failed` is a bad generation, not a capability verdict

Probing `openai/gpt-oss-20b` with an identical schema-carrying request 14 times
returned 200 on all but two, which came back 400:

```
{"error":{"message":"Failed to validate JSON. Please adjust your prompt...",
          "type":"invalid_request_error","code":"json_validate_failed",
          "failed_generation":""}}
```

Same key, same body, same model, roughly 1-in-6. This is Groq's own schema
enforcement catching a bad generation before returning it — not the model refusing
the format. The first implementation lumped it in with 5xx and skipped to the next
model, which is wrong twice over: it spends the ladder on a fault that clears on
retry, and on the last model it fails the click outright. It is now classified
separately and handled by the same-model repair retry that already exists for replies
that fail our own `validate()`.

### Live verification

A schema-carrying extraction through the rung answers on the primary model, because
the primary is deliberately not asked for a schema it cannot honour:

```
answer: {"city":"Pune","country":"India"}
answered by: llama-3.3-70b-versatile
```

Pinning the primary via `groqModel` with a schema still reproduces the raw 400, so
the ladder does not hide underlying model behaviour from probes:

```
[pinned-primary] Groq llama-3.3-70b-versatile rejected json_schema and no models remain
-> GroqUnavailableError
```

### Audit fidelity

`recordLlmUsage` names the model that actually answered, not the one tried first:
`runRung` accepts a thunk for the model field and `runGroqRung` fills it from the
rung's `onModelResolved` callback. Without this an intra-rung retry would be invisible
in exactly the table built to make provider behaviour auditable, and its latency would
be misattributed to a model that only returned a 400.

Covered by `server/groqModelLadder.test.ts` (12 tests), which stubs `fetch` rather
than mocking `groqJsonCall`, so the assertions are about which HTTP requests actually
leave the process and in what order.

## Grounding was the second single point of failure (2026-08-05)

The first attempt at a live end-to-end run with `ai_provider = groq` never reached a
model at all:

```
LocalAiError: Local AI stack unreachable — make sure start.sh is running on your laptop.
Failing leg: SearXNG web search (https://unfilled-coastal-donation.ngrok-free.dev/search/search)
```

The ladder had made inference survive an outage while every grounded feature still
called one SearXNG instance on the user's laptop first. A free, healthy inference rung
was therefore undemonstrable for a reason one layer below it.

`server/hostedSearch.ts` adds a Tavily rung (`TAVILY_API_KEY`, already in the
environment). Tavily results carry `title`/`url`/`content` — the same triple SearXNG
yields — so `selectSnippets`, `formatSearchResults` and `fetchTopPages` are unchanged.

Ordering is SearXNG first, hosted second, and only on *total* SearXNG failure:
SearXNG is free and unmetered, Tavily's free tier is a finite monthly pool, so
preferring the hosted service would spend a scarce resource to replace an abundant
one. A partial SearXNG failure keeps what came back. When both engines fail, the
original `LocalAiError` naming the tunnel is what surfaces — it is the error the user
can act on. Covered by `server/hostedSearchFallback.test.ts` (8 tests), which asserts
at the `fetch` level that no Tavily request is made while SearXNG is healthy.

## Verified end to end (2026-08-05)

`generateProductDetails("Zoho Corporation")` with `ai_provider = groq`, tunnel still
down, 20.6s total:

```
[search] every SearXNG query failed — falling back to hosted search for 3 queries
[search] hosted search recovered 15 result(s)

description:      "Zoho Corporation offers a suite of business software that runs entire
                   businesses, including CRM, Books, Mail, and Desk..."
valueProposition: "Transform the way you work with Zoho's unique and powerful suite..."
icpIndustry:      "Technology, Finance, Entertainment"
icpCompanySize:   "Large enterprises, Fortune 500 companies"
icpJobTitles:     "CEO, President, Senior Managers, IT Managers"
icpGeography:     "Global, India, Middle East, Africa"
foundOnWeb:       true
```

Audit row for the same run, confirming the model attribution works:

```
#1 groq | llama-3.3-70b-versatile | generateProductDetails | ok=1 | 3002ms
totals: [{provider: groq, attempts: 1, successes: 1, quotaRefusals: 0, unreachable: 0, avgMs: 3002}]
```

Real populated fields from real sources, on free infrastructure, with both the
built-in LLM quota exhausted and the user's laptop off. That is the first time any AI
feature in this project has completed end to end without the user's box.

Two gaps in this output, both since fixed (see below): `researchSummary` said "via
self-hosted search" when hosted search actually answered (a hardcoded string in
`localAiJson.ts`), and `icpGeography`/`icpIndustry` read as if scraped from whatever
pages ranked — four of the six grounding URLs were Zoho pricing pages, so the ICP
fields were weaker than the description.

## Grounding query shaping (2026-08-05)

The pricing-page problem above was a query-design fault, not a model fault. One of the
three research queries was literally `<name> pricing features`, so a third of the
evidence budget was spent fetching the one page type that cannot answer four of the six
fields — a pricing page states what a product costs, essentially never who it is for.

Two changes:

1. The middle query became `<name> company overview what it does`. The bare-name query
   still feeds `description`, and the third query still asks for customers/industries.
2. `selectSnippets` sorts into four buckets instead of two: own-domain substance,
   own-domain pricing, third-party substance, third-party pricing. Own-domain still
   outranks page type, because a vendor's own pricing page at least describes the
   vendor's own product.

Pricing pages are demoted, never dropped. They are weak evidence, not anti-evidence,
and filtering them out would turn a thin-evidence run into a no-evidence run — strictly
worse. `isPricingPage` matches only URL path segments and unambiguous title words, never
the snippet body: nearly every SaaS page mentions pricing somewhere, so a body match
would demote the entire result set equally and therefore reorder nothing.

### Second verified run, same product, after the change

```
[search] every SearXNG query failed — falling back to hosted search for 3 queries
[search] hosted search recovered 11 result(s)

Grounded in 6 web results via hosted web search (top 6 of 11):
- zohocorp.com (home)          - zoho.com (suite)
- zoho.com/aboutus.html        - zoho.com/blog/crm case studies
- zoho.com/crm/resources/usecases
- Zoho One customer success stories
```

Zero pricing pages in the six that reached the model, versus four of six before. The
ICP fields moved with the evidence:

| Field | Before (pricing-heavy) | After (overview/use-case) |
|---|---|---|
| `icpIndustry` | "Technology, Finance, Entertainment" | "Aviation, Business Services, Technology, Financial Services, FMCG, Wealth Management" |
| `icpCompanySize` | "Large enterprises, Fortune 500 companies" | "1-500 employees (small to medium-sized businesses)" |
| `icpJobTitles` | "CEO, President, Senior Managers, IT Managers" | "CEO, Director of Marketing, Business Development Director, General Manager" |

The `icpIndustry` and `icpJobTitles` values are now traceable to the case-study and
use-case pages that entered the prompt, which is the point: the fields should be
derived from sources that discuss customers. `icpCompanySize` flipped from enterprise to
SMB, which is a genuine ambiguity in Zoho's own positioning rather than a regression —
both claims appear on their site, and the run now reflects whichever pages were cited.

`researchSummary` now names the engine that answered ("via hosted web search"), so the
provenance line no longer credits the user's box for a hosted result.

Audit row: `groq | llama-3.3-70b-versatile | ok=1 | 11112ms`. Slower than the 3002ms
first run — same model, longer prompt from substance pages, which is the trade being
made deliberately.
