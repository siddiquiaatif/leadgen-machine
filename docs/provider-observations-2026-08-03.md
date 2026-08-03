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
