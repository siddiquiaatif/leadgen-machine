# Measured cost model — 03 Aug 2026

All figures either measured in this project or read from provider pricing pages
on 03 Aug 2026. Re-verify prices before relying on them; they change.

## Measured token cost per grounded search

From `scripts/compare-grounding.ts`, identical query
("Who founded Balaji Wafers, current directors, official website?"):

| Rung | ok | tokens | credits | ms | chars | cites | servedBy |
|---|---|---|---|---|---|---|---|
| provider-side | y | 90,775 | 0 | 18,642 | 555 | 1 | groq/openai/gpt-oss-120b |
| retrieve-then-prompt | y | 2,026 | 1 | 4,816 | 794 | 5 | groq/llama-3.3-70b-versatile |

Provider-side spent 44.8x the tokens. The 90,775 is NOT one prompt — Groq's
`browser_search` runs internal search/read/reason iterations and bills every
iteration, so the figure varies with query difficulty. Treat as order-of-magnitude.

> **Superseded — read before quoting 90,775.** That query turned out to be a cheap
> outlier. Metered over 33 real calls (`scripts/token-budget-report.ts`, detailed in
> `provider-observations-2026-08-03.md`), provider-side averaged **353,097** tokens
> per call with a worst case of **830,809** — roughly 4x and 9x this sample. Against
> Groq's 200,000/day pool a single average call exhausts the day, which is why the
> rung is now opt-in (`allowProviderSide`) and sends a bounded `max_tokens`.

### Second run, including the 8B pre-filter rung

Same script on a shorter variant of the question, three rungs run sequentially:

| Rung | tokens | credits | ms | cites | servedBy |
|---|---|---|---|---|---|
| provider-side | 36,292 | 0 | 12,495 | 1 | groq/openai/gpt-oss-120b |
| retrieve-then-prompt | 2,232 | 1 | 10,209 | 5 | groq/llama-3.3-70b-versatile |
| retrieve-then-prompt-8b | 2,113 | 1 | 4,634 | 5 | groq/llama-3.1-8b-instant |

Note what this does and does not show. The 8B rung's advantage is **not** token
count: it spends about the same as the 70B reader, because both read the same
retrieved text and the prompt dominates the total. The advantage is which **pool**
those tokens are drawn from — llama-3.1-8b-instant has 500,000 TPD against
llama-3.3-70b-versatile's 100,000, so moving reads onto it multiplies daily
grounded capacity roughly 5x without touching the search budget. It also returned
in under half the time.

The quality caveat is concrete rather than hypothetical. On this query the 70B
reader noticed that one registry source listed an extra director the other did not,
and said so. The 8B answer merged both lists into one clean roster and reported no
conflict. What cheap reading loses here is the hedging, not the names — which is
why the pre-filter is enabled for research notes that a later strict pass re-reads,
and disabled via `skipPrefilter` for `verifiedExtraction`, whose entire claim is
that a named director is current rather than resigned.

## Groq — source: https://groq.com/pricing/ and https://console.groq.com/docs/rate-limits

Free tier is quota-limited, not spend-limited: exceeding it returns HTTP 429 with
`retry-after`. No card on the account means no charge is possible. Groq's own
dashboard caption: "Projected cost calculation as if you were enrolled in
billing. You will not be billed until you upgrade."

Free-tier daily limits (RPM / RPD / TPM / TPD):

| Model | RPM | RPD | TPM | TPD |
|---|---|---|---|---|
| openai/gpt-oss-120b | 30 | 1,000 | 8,000 | 200,000 |
| openai/gpt-oss-20b | 30 | 1,000 | 8,000 | 200,000 |
| llama-3.3-70b-versatile | 30 | 1,000 | 12,000 | 100,000 |
| llama-3.1-8b-instant | 30 | 14,400 | 6,000 | 500,000 |
| qwen/qwen3.6-27b | 30 | 1,000 | 8,000 | 200,000 |

Developer-plan token pricing (USD per 1M tokens, input / output):

| Model | Input | Output |
|---|---|---|
| gpt-oss-20b | 0.075 | 0.30 |
| gpt-oss-120b | 0.15 | 0.60 |
| llama-3.3-70b-versatile | 0.59 | 0.79 |
| llama-3.1-8b-instant | 0.05 | 0.08 |
| qwen3.6-27b | 0.60 | 3.00 |

**Built-in tools are billed per request, separately from tokens** — this is easy
to miss and it changes the rung comparison on paid:

| Tool | Price |
|---|---|
| browser_search — basic search | $5 / 1,000 requests |
| browser_search — visit website | $1 / 1,000 requests |
| code_interpreter | $0.18 / hour |

Batch API: 50% cheaper, does not consume standard rate limits, 24h–7d window.
Prompt caching: cached input tokens are half price AND do not count toward rate limits.

Observed on the account's dashboard (`console.groq.com/dashboard/usage?tab=cost`),
August 2026: total projected spend $0.91, of which $0.74 is gpt-oss-120b, all
incurred on Aug 3 (Aug 1 and Aug 2 flat at zero). That $0.74 covers ~200k tokens
of today's development and testing, giving a blended ~$0.0037 per 1k tokens.

## Manus built-in LLM — source: skills/builtin-llm-models/SKILL.md (snapshot 2026-06-29)

Usage-based deduction from the project's WebDev AI balance; no free daily quota.
USD per 1M tokens (input / output):

| Model | In | Out |
|---|---|---|
| gpt-5-nano | 0.05 | 0.40 |
| gpt-5-mini | 0.25 | 2.00 |
| gpt-5 | 1.25 | 10.00 |
| gpt-5.5 | 5.00 | 30.00 |
| claude-haiku-4-5 | 1.00 | 5.00 |
| claude-sonnet-4-6 | 3.00 | 15.00 |
| claude-opus-4-6 | 5.00 | 25.00 |
| claude-opus-4-7 | 5.00 | 25.00 |
| gemini-3-flash-preview | 0.50 | 3.00 |
| gemini-3.1-pro-preview | 2.00 | 12.00 |

The catalog is not static — always re-fetch `$BUILT_IN_FORGE_API_URL/v1/models`
before relying on an ID or price.

Note: `gemini-3-flash-preview` is the model this project's chains route to on the
`manus` provider. At 0.50/3.00 it is ~3.3x the input price and 5x the output price
of gpt-oss-120b. The registry's own note says the balance is paid usage-based —
and on 03 Aug it returned "your account has hit a usage exhausted", so it was
unavailable regardless of price.

## Volume arithmetic (per user per day)

Verified extraction = 2 grounded queries + 1 extraction pass ≈ 6,000 tokens/lead
on the cheap rung. Generate-with-AI used to call provider-side search directly
(≈ 94,000 tokens per product on the outlier sample, ~353,000 at the measured mean);
it now goes through `groundedAnswer` and takes the cheap rung first.

| Scenario | Tokens/day | vs free TPD | Groq paid cost |
|---|---|---|---|
| 100 leads, 1 user (cheap rung) | ~600,000 | 6x over llama-70b's 100k | ~$2.20/day, ~$67/mo |
| 100 leads, 1 user (provider-side, at measured mean) | ~35,300,000 | ~176x over | — |
| 1 Generate-with-AI click on provider-side (measured mean) | ~353,000 | ~1.8x of 120b's 200k | — |

With the pre-filter serving reads, that ~600,000 lands against the 8B model's
500,000 TPD rather than the 70B model's 100,000 — still over, but 1.2x over
instead of 6x, and the 70B pool stays intact as the escalation path. Volume above
that is a search-credit problem before it is a token problem, per the line below.

Tavily free tier is 1,000 credits/month; 100 leads/day at 2 searches each is
6,000/month, so one user exhausts it in ~5 days.
