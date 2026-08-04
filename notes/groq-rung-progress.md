# Groq rung — working state (session note)

Written to survive context compaction. Facts here were verified in this session.

## Done

- `server/groqAi.ts` — rung module: `groqJsonCall()`, `isGroqConfigured()`,
  `isGroqQuotaResponse()`, `GroqEmptyAnswerError` / `GroqQuotaExhaustedError` /
  `GroqUnavailableError`, schema degrade (json_schema -> json_object), repair retry.
  Endpoint `https://api.groq.com/openai/v1`, default model `openai/gpt-oss-120b`.
- `server/aiProvider.ts` — three-rung ladder builtin -> groq -> selfhosted,
  `DEFAULT_AI_PROVIDER = "groq"`, `runRung()` audits every attempt via a new
  non-throwing `audit()` helper (observability cannot fail a good answer).
- `drizzle/schema.ts` + live DB — `llm_usage` table exists.
- `server/db.ts` — `recordLlmUsage()`, `getLlmUsageForDay()`, `getRecentLlmUsage()`.
- `server/aiProvider.test.ts` — 35 tests, all passing. Covers rung ordering, the
  no-upward-fallback guarantee in its new form (groq must never escalate to
  builtin), per-attempt audit rows, outcome classification, and the
  key-absent skip.
- `tsc --noEmit` clean.

## Open — regression fallout from changing the default

Full suite: 1039 passed, 22 failed in exactly two files.

- `server/generateProductDetails.test.ts` (16 failed)
- `server/localAiJson.test.ts` (6 failed)

Diagnosis (confirmed, not guessed): both suites were written when the default
provider was `selfhosted`. They set `getSetting` to `undefined` and rely on the
default to route to the local stack, then stub `fetch` with a hand-rolled object
carrying only `{ok, status, json}`. Now the default is `groq`, so those calls
reach the Groq rung, which calls `res.text()` — absent from the stub — producing
`TypeError: res.text is not a function` in place of every intended assertion.

`GROQ_API_KEY` IS present in the ambient sandbox env, so `isGroqConfigured()`
returns true inside vitest; the key cannot be assumed absent in tests.

The fix is in the tests, not the ladder: each suite must state the provider it is
exercising instead of inheriting a default that has now moved twice. Make the
local-stack suites call `selectProvider("selfhosted")` explicitly, and add
`res.text` to the fetch stubs so a future default change fails loudly with a real
assertion rather than a TypeError.

## Not yet done

- Live end-to-end call through the Groq rung against the dev server, confirming a
  row lands in `llm_usage`.
- Provider/usage surface in the UI (Settings health panel).
- No checkpoint saved yet for any of the Groq work.
