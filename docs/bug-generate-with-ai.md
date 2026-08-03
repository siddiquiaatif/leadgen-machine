# Bug: "AI returned an unexpected response" on Generate with AI (03 Aug 2026)

## Symptom

`/products` → Generate with AI fails with
`AI returned an unexpected response — please try Generate with AI again.`

## What the diagnostic showed

Reproduced with `scripts/diagnose-product-details.ts`. The extraction chain
fell all the way through to its last rung:

| Rung | Outcome |
|---|---|
| groq / llama-3.3-70b-versatile | skipped — no strict-schema capability |
| groq / openai/gpt-oss-120b | **TPD exhausted** — 197,420 of 200,000 daily tokens used, 33,038 requested, resets in ~3h39m |
| manus / gemini-3-flash-preview | `your account has hit a usage exhausted` |
| openrouter / openai/gpt-oss-20b:free | **served the request** |

The served response came back `finish_reason: "stop"` — not truncated, not an
error. The model simply ignored the `response_format` JSON schema and returned
a markdown table of *suggested field names* for a lead-gen tool, rather than a
JSON object with the six required fields filled in for LoadGo. `parseLLMJson`
correctly returned `null`; there was no JSON anywhere in the reply.

## Root cause

Two independent defects, both required to produce the failure:

1. **The registry claims a capability the free slug does not honour.**
   `openai/gpt-oss-20b:free` is marked `strictSchema: true`, so `adaptRequest`
   accepts it for schema-constrained work. OpenRouter's free tier does not
   enforce structured outputs for this slug; it forwards `response_format` and
   the upstream ignores it. The router's whole purpose is to skip a model that
   cannot satisfy a hard requirement — here it was told the model could, so it
   didn't skip.

2. **A schema violation is treated as unrecoverable.** When the last rung
   returns unparseable content, `generateProductDetails` throws. The chain has
   no notion of "this rung answered, but the answer was the wrong shape", so it
   never retries elsewhere and never repairs. A response that parses to `null`
   is exactly as recoverable as a 500 — it should fail over, not surface.

The Groq TPD exhaustion is the trigger, not the cause. It is also a direct
illustration of the token-budget point from the grounding measurement: the day's
200k allowance was gone by mid-morning, which is what pushed traffic onto an
unreliable last rung.

## Fix

- Stop advertising strict-schema support for OpenRouter free slugs that do not
  enforce it, so they are skipped for schema-constrained tasks instead of
  producing unusable output.
- Treat an unparseable/schema-violating response as a retryable failure inside
  `invokeAI`, so the chain fails over to the next rung rather than returning a
  reply the caller cannot use.
- Surface the real reason in the user-facing error when every rung is exhausted,
  including quota resets, instead of a generic "try again" that will fail again.
## Probe: which free slugs actually honour a strict schema

`scripts/probe-strict-schema.ts`, same schema-constrained prompt against each
OpenRouter free slug (03 Aug 2026):

| Slug | Parsed | Missing fields | Verdict |
|---|---|---|---|
| openai/gpt-oss-20b:free | no (3 runs) | all six | **does not honour** — returns a markdown table every time |
| nvidia/nemotron-3-super-120b-a12b:free | yes, 27.3s | none | honours |
| google/gemma-4-26b-a4b-it:free | yes, 5.2s | none | honours |

The 20B slug failed identically on three separate attempts, so this is
deterministic behaviour for that slug, not a flaky sample. The other two return
clean, complete JSON. `strictSchema` therefore has to be corrected for the 20B
free slug only — the registry is right about the rest.

## Live browser verification — 03 Aug 2026, 09:22 IST

Ran Generate with AI on `/products` in the sandbox preview.

| Run | Product | HTTP | Duration | Outcome |
|---|---|---|---|---|
| Before fix (08:40) | RydLoad | 500 | 138.2s | `AI returned an unexpected response`, thrown at aiEngine.ts:125 |
| After fix (09:22) | LoadGo | 200 | 86.2s | All six fields populated, `foundOnWeb: true` |

The successful response filled description, value proposition and all four ICP
fields, and the research summary carried inline source markers.

Open observation, not a regression: 86.2s exceeds the dialog's "~20–40 seconds"
copy and leaves thin headroom against the 180s Autoscale request timeout in
production. The pre-fix run took 138.2s because it walked the whole chain before
throwing — a run that failed over on a slower day could approach the ceiling.
Worth tracking as its own item.
