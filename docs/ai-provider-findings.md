# AI provider findings (verified live, Aug 2026)

Externally gathered facts backing the Feature 30 registry. Recorded because the
registry's rate limits and slug names are only as trustworthy as the date they
were checked.

## Verified live from this sandbox

| Provider | Key env | Status |
|---|---|---|
| Groq | `GROQ_API_KEY` | Working. `llama-3.3-70b-versatile` ~1.9s, `openai/gpt-oss-120b` ~0.6s. |
| OpenRouter | `OPENROUTER_API_KEY` | Working after re-paste. First key returned `401 User not found`. |
| Manus built-in | `BUILT_IN_FORGE_API_KEY` | **Quota exhausted** — `HTTP 412 {"code":9,"message":"your account has hit a usage exhausted"}` as of 2026-08-03 07:0x. |
| Cerebras | `CEREBRAS_API_KEY` | Not configured. Not a free tier: $5 trial credits need a verified card and expire in 30 days. |

## OpenRouter free slugs

Source: `GET https://openrouter.ai/api/v1/models`, filtered to `:free`. 14 free
slugs existed at time of check. Smoke-tested with a one-word prompt:

| Slug | Latency | Structured outputs | Result |
|---|---|---|---|
| `openai/gpt-oss-20b:free` | ~3-8s | yes | 200 |
| `nvidia/nemotron-3-super-120b-a12b:free` | ~1-27s | yes | 200 |
| `google/gemma-4-26b-a4b-it:free` | ~1s | yes | 200 |
| `nvidia/nemotron-nano-9b-v2:free` | ~1.9s | yes | 200 (not registered) |

**Retired slug:** `meta-llama/llama-3.3-70b-instruct:free` now returns
`404 "This model is unavailable for free. The paid version is available now"`.
It was in the registry as the extraction fallback and would never have fired.
Replaced with the three slugs above.

## Gotcha: reasoning models and `max_tokens`

`openai/gpt-oss-20b:free` and the Nemotron slugs spend the token budget on hidden
reasoning tokens before emitting content. At `max_tokens: 16` the response is
`finish_reason: "length"` with `content: null` and the text sitting in
`message.reasoning` — which looks exactly like a broken model. Any short-output
call to these models needs headroom (300 was sufficient for a one-word answer).

## Deliberately excluded providers

Gemini and Mistral both operate large free tiers that train on submitted data.
This pipeline processes third-party names, phone numbers and email addresses
belonging to people who never consented to that, so the quota gain is not worth
the exposure. Both are absent from the registry by choice, not oversight.

## OpenRouter's web plugin is billed even on `:free` models (verified 2026-08-03)

Spotted from the OpenRouter dashboard "Spend By Model" panel: `gpt-oss-20b`
showed $0.02 while every other free slug showed $0.00. `GET /api/v1/credits`
confirmed real spend against a zero balance:
`{"total_credits":0,"total_usage":0.015}`.

Isolated with two controlled calls — identical free slug, identical prompt, the
only difference being the plugin block (per-generation figures from
`GET /api/v1/generation?id=...`):

| Request | native tokens (prompt/completion) | total_cost |
|---|---|---|
| `openai/gpt-oss-20b:free`, no plugin | 78 / 100 | **$0.000** |
| `openai/gpt-oss-20b:free`, `plugins:[{id:"web",max_results:3}]` | 802 / 100 | **$0.005** |

Conclusions:
- The `:free` suffix is honest — inference on the slug really is $0, and
  `upstream_inference_cost` is 0 in both rows.
- OpenRouter's **web search is a separately billed service**, roughly
  $0.005/call at `max_results: 3`, charged regardless of how free the underlying
  model is. The inflated prompt token count in the second row is the injected
  search context.

Design consequence: OpenRouter must NOT sit in a chain that requires web search.
It would be reached exactly when Groq's daily tokens are gone — i.e. during
heavy runs — spending ~$0.015/lead (three research passes) on an account with no
balance. It stays only in the non-search chains (extraction, scoring, outreach),
where it is genuinely $0.

Groq's `browser_search`, by contrast, is included in the free tier and metered
against the same 200k token/day budget rather than billed separately.

## Self-hosting open models: considered and rejected (2026-08-03)

The models in use (gpt-oss-20b/120b, Llama 3.3, Gemma, Nemotron) are already
open-weight and free; Groq and OpenRouter supply only the GPU inference, so
there is no licensing premium being paid. Running them in-project is blocked by
the deployment target: Autoscale gives 1 vCPU / 512 MiB / no GPU / 180s request
timeout / scale-to-zero, while a 4-bit 7B needs ~4-5 GB resident and would
exceed the timeout generating on shared CPU. Self-hosting would trade a $0 quota
problem for paid infrastructure plus lower extraction faithfulness. Revisit only
if a persistent GPU VM comes into scope.

## Tavily search API — verified shape (2026-08-03)

Endpoint `POST https://api.tavily.com/search`, `authorization: Bearer tvly-…`.
Verified with a single live probe (1 credit) so the unit tests can assert against
this recorded shape instead of spending the free allowance.

Request fields used: `query`, `max_results`, `search_depth` (`basic` = 1 credit,
`advanced` = 2), `include_answer` (`"advanced"` yields a synthesised answer).

Response top-level keys: `query`, `follow_up_questions`, `answer`, `images`,
`results`, `response_time`, `request_id`. Each entry in `results` carries `url`,
`title`, `content`, `score`.

Free tier: 1,000 credits/month, no card required. `basic` is the default in
`server/tavilySearch.ts`; `advanced` must be opted into explicitly.

## Why grounding is an interface, not a provider capability

Groq searches *inside* its inference loop; Tavily is retrieve-then-prompt. These
are structurally different operations with different cost curves, so
`server/webGrounding.ts` models "answer this query with web grounding" as the
interface and lets each rung fulfil it its own way, reporting tokens and credits
separately. Folding Tavily into the provider registry would have hidden the
retrieval step inside the request adapter and made the difference unmeasurable.

Hypothesis to measure rather than assume: provider-side search re-feeds results
through the model on each cycle, so one stuffed Tavily prompt may cost far fewer
tokens. If that holds, the cheap rung belongs ABOVE the expensive one in normal
operation — not merely as a backstop after Groq's daily budget is spent.

## Measured: the hypothesis held, by a wider margin than expected (2026-08-03)

`scripts/compare-grounding.ts`, same query ("Who founded Balaji Wafers, who are
its current directors, and the official website?"), each rung run in isolation:

| Rung | tokens | credits | ms | citations | served by |
|---|---|---|---|---|---|
| provider-side | **90,775** | 0 | 18,642 | 1 | groq/gpt-oss-120b |
| retrieve-then-prompt | **2,026** | 1 | 4,816 | 5 | groq/llama-3.3-70b |

**44.8x the tokens, 3.9x the latency, for the same eight directors** — and later
metering showed even this understated the gap: over 33 recorded calls provider-side
averaged **353,097** tokens (worst **830,809**), making 90,775 a cheap outlier and
the true multiple far wider. See `provider-observations-2026-08-03.md`. Both rungs
named the identical current board and both found the Virani brothers as
founders. The token figure explains itself in the provider-side trace: the model
visited ZaubaCorp, Tofler, TheCompanyCheck (blocked), QuickCompany and Wikipedia,
re-reading page text through the context window at each step.

Where they differ is honesty about conflict. Provider-side asserted a single
founding year (1974). Retrieve-then-prompt reported that its sources disagreed —
1974, 1972 and 1982 — and said the official website was absent from the sources
rather than supplying one. For a pipeline whose whole claim is *verified* data,
surfacing source conflict is the more useful behaviour, and inventing nothing to
fill a gap is exactly what the distiller downstream needs.

Cost consequence at Groq's 200k tokens/day: on this sample provider-side supported
roughly **two research passes per day** org-wide — and at the later measured mean of
353,097 tokens, **not even one**; retrieve-then-prompt supports ~98, bounded instead
by Tavily's 1,000 credits/month. That is the difference between a demo and a working
pipeline, so the chain order in `webGrounding.ts` was inverted: retrieve-then-prompt
is now the primary rung, and provider-side was subsequently removed from the
automatic chain altogether — it runs only when a caller passes `allowProviderSide`
for a query where iterative reformulation genuinely earns its cost.

Caveat on generality: this is one query on a company with good registry
coverage. The provider-side rung's advantage should appear on questions needing
query reformulation, which this was not.
