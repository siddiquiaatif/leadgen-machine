# Live provider measurements — 03 Aug 2026

All figures below came from probing the real APIs from the sandbox, not from documentation or
inference. Recorded because several of them contradicted a plausible-sounding assumption, and because
re-probing costs real quota.

## Groq rate-limit semantics

Reproduce with `npx tsx scripts/groq-limits-probe.ts <model>`.

| Signal | Observation |
|---|---|
| `retry-after` unit | **Seconds.** An RPM burst returned header `2` next to a message saying "try again in 2s". The TPD case returned `14139` next to "3h55m38s" (= 14,138s). The matching digits in the TPD case alone made milliseconds look plausible; the cheap RPM burst settled it. |
| Daily exhaustion status | `429`, `code: "rate_limit_exceeded"`, `type: "tokens"` — identical status and code to a per-minute limit. Only the dimension named in the prose (`tokens per day (TPD)` vs `requests per minute (RPM)`) distinguishes them. |
| Oversized `max_tokens` | `413` **before** any generation: "Request too large ... on tokens per minute (TPM): Limit 12000, Requested 32805". The *requested* count is charged against TPM, so `max_tokens` cannot exceed the per-minute budget even when the prompt is tiny. |
| Observed TPD ceilings | `openai/gpt-oss-120b` and `openai/gpt-oss-20b` both hit 200,000 tokens/day (used 199,325 and 199,828 respectively), resetting ~3h51m later. `llama-3.3-70b-versatile` TPM 12,000; `llama-3.1-8b-instant` TPM 6,000, TPD 500,000. |

Verbatim daily-exhaustion body (kept for the classifier test):

> Rate limit reached for model `openai/gpt-oss-120b` in organization `org_…` service tier `on_demand`
> on tokens per day (TPD): Limit 200000, Used 199325, Requested 32841. Please try again in 3h51m35.712s.

## OpenRouter key state

The configured `sk-or-v1-f4c…` key is repudiated at the **account** level, not per model:

| Endpoint | Result |
|---|---|
| `POST /v1/chat/completions` | `401 {"message":"User not found.","code":401}` |
| `GET /v1/key` | `401 {"message":"User not found.","code":401}` |
| `GET /v1/credits` | `401 {"message":"User not found.","code":401}` |

"User not found" (rather than "invalid API key") is what OpenRouter returns when the account behind
the key no longer resolves — typically a deleted key or removed account. Because it is account-wide,
per-slug assertions report one cause as three separate slug failures, which is why the live spec now
probes the account once and skips with a diagnosis instead of failing.

A fresh key from <https://openrouter.ai/keys> would restore this depth. Nothing blocks on it: Groq
leads every chain and OpenRouter only ever served as last-resort failover.

## Groq structured-output support

Reproduce with `npx tsx scripts/groq-schema-probe.ts`. It sends one identical strict schema twice per
model — once as `response_format: json_schema`, once as `json_object` — and checks not just that JSON
came back but that every `required` key is present.

| Model | `json_schema` | `json_object` |
|---|---|---|
| `llama-3.3-70b-versatile` | `400` — "This model does not support response format `json_schema`" | `200`, valid JSON, but omitted required `company` and `employeeCount` |
| `llama-3.1-8b-instant` | `400` — same rejection | `200`, valid JSON, but omitted required `company` |
| `openai/gpt-oss-120b` | TPD-exhausted during this probe; accepts it when quota allows | `200`, valid JSON, but omitted required `company` and `employeeCount` |

Two conclusions, both load-bearing:

1. The registry marking both Llama models `strictSchema: false` is **correct**, not stale. Groq's own
   400 body points at <https://console.groq.com/docs/structured-outputs#supported-models>; only the
   `gpt-oss-*` family accepts `json_schema`. This was worth measuring because an inherited-and-wrong
   flag and a genuine provider limitation are indistinguishable from the router's side.
2. Loose `json_object` is **not** a viable substitute for extraction. All three models returned
   well-formed JSON that silently dropped required keys — exactly the failure strict schema exists to
   prevent. So the fix for a schema-incapable rung is to remove it from a schema-demanding chain, not
   to relax the request.

## Where the daily token budget actually went

Read back from the `grounding_usage` table with `npx tsx scripts/token-budget-report.ts` — 33 metered
calls, so this is recorded traffic rather than a single probe.

| Rung | Calls | Tokens | Avg/call |
|---|---|---|---|
| `provider-side` | 11 | 3,884,072 | 353,097 |
| `retrieve-then-prompt-8b` | 6 | 10,298 | 1,716 |
| `retrieve-then-prompt` | 16 | 2,232 | 140 |

Largest single calls, all `provider-side`: 830,809 · 806,530 · 608,658 · 561,546 · 547,104.

Provider-side search is **99.7% of all token spend** and the sole cause of the repeated
"daily token quota exhausted" failures. Groq's daily pool is 200,000 tokens per model, so the largest
single call exceeded a whole day's allowance by more than 4x, and even the *average* provider-side call
exceeded it by 1.8x. Two consequences:

1. The 90,775-token figure quoted throughout the code comments came from one early query and was
   unrepresentative — roughly 4x below the observed mean and 9x below the worst case. Comments citing
   it have been corrected to the measured range.
2. The rung was passing `max_tokens: undefined`, so nothing bounded the iterative search loop. It is
   now capped by `PROVIDER_SIDE_MAX_TOKENS` and is **opt-in** (`allowProviderSide`) rather than an
   automatic fallback rung.

## Groq per-minute ceilings seen in headers

| Model | TPM |
|---|---|
| `openai/gpt-oss-120b` | 8,000 |
| `openai/gpt-oss-20b` | 8,000 |
| `llama-3.3-70b-versatile` | 12,000 |
| `llama-3.1-8b-instant` | 6,000 |

## Conflict-flattening: first attempt inconclusive

`npx tsx scripts/measure-conflict-flattening.ts` over 5 Indian companies, asking each rung the same
directorship question and looking for disagreement markers in the answers.

The 8B pre-filter answered 4 of 5 (1,484–2,952 tokens, 5 citations each) and surfaced a conflict or
status marker in **every one** of those four (`resigned`, `however, source`, `disagree`). The 70B rung
failed all 5 — the daily quota was already drained by provider-side spend — so the run produced
**0 of 5 comparable pairs**.

So the original worry (that the cheap 8B reader silently flattens source disagreements the 70B reader
would flag) is neither confirmed nor refuted. `verifiedExtraction` keeps `skipPrefilter: true` on the
conservative reading until the pairs can actually be compared, which needs a day with budget in it.
