# LLM provider state — probed 2026-08-04

Several todo items are marked BLOCKED because the built-in Manus LLM proxy returns
HTTP 412 `{"code":9,"message":"your account has hit a usage exhausted"}`. This file
records what was actually probed, so the blockage is not re-diagnosed from scratch
after a context reset.

| Provider | Endpoint | Result |
|---|---|---|
| Manus built-in proxy | `$BUILT_IN_FORGE_API_URL/v1/chat/completions` | **HTTP 412** — quota exhausted |
| Groq | `https://api.groq.com/openai/v1/chat/completions`, model `llama-3.3-70b-versatile` | **HTTP 200** — works |
| OpenRouter | `https://openrouter.ai/api/v1/chat/completions`, model `meta-llama/llama-3.3-70b-instruct:free` | HTTP 404 — that free slug was retired; paid slug `meta-llama/llama-3.3-70b-instruct` is offered instead |
| Self-hosted (SearXNG + Ollama via ngrok) | `https://unfilled-coastal-donation.ngrok-free.dev` | **DEAD** — root and `/search/search` return 000 (no connection), `/ollama/api/tags` returns 404. User's laptop/tunnel is off. |

Both `GROQ_API_KEY` (len 56) and `OPENROUTER_API_KEY` (len 73) are present in env.

## Correction to my earlier correction

`server/aiProvider.ts` DOES exist and DOES implement a two-rung ladder:
built-in → self-hosted, one-directional, with a `fellBack` flag, via
`providerJsonCallWithMeta()`. So my statement that "there is no provider ladder
in the code" was also wrong — I had grepped only for `groq`/`openrouter` and
concluded no ladder existed at all. What is true: the ladder exists but **neither
of its two rungs currently works** (built-in quota-exhausted, tunnel dead), and
Groq is not one of its rungs.

That is why every AI feature is down. The fix is therefore narrow: insert Groq as
a rung into the existing ladder rather than build a ladder from scratch.

## Existing shape to extend

- `AiProvider` = `"builtin" | "selfhosted"`, persisted in settings key `ai_provider`.
- `builtinJsonCall()` — built-in path, supports `response_format: json_schema`.
- `localJsonCall()` (in `localAiJson.ts`) — self-hosted path, prompt-enforced JSON.
- `providerJsonCallWithMeta()` — resolves preference, catches
  `BuiltinQuotaExhaustedError`, falls back one-directionally.
- Every AI feature calls `providerJsonCall()` / `providerJsonCallWithMeta()`, so
  adding a rung inside this module reaches all six features without touching them.
- Both paths take `validate()` and throw `*EmptyAnswerError` on unusable replies,
  so a Groq rung must honour the same contract to keep caller error handling intact.

## What this means

`server/_core/llm.ts` talks **only** to the built-in proxy — there is no provider
ladder in the code, despite my earlier claim in this session that a "Groq/OpenRouter
free-tier ladder" had been built in Phase 3. That claim was wrong; grepping the
project for `groq`/`openrouter` finds no server code, only a passing mention in
`BRAIN-AUDIT.md`. Treat the ladder as NOT built.

Consequence: every AI feature (research, scoring, outreach copy, contact enrichment,
company extraction, product-details generation) is currently down, not just the items
already flagged BLOCKED. Groq answering proves a fallback is viable, so building the
ladder converts a hard outage into a degraded-but-working state, and unblocks the
verification items that are waiting on any working model.

Re-probe with `pnpm tsx scripts/probe-llm-quota.ts`.
