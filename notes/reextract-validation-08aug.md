# Re-extract validation, 08 Aug 2026 (post GLEIF suffix retry)

Ran the real `runVerifiedExtraction` path (the same function the UI button calls),
not a bespoke reimplementation, so these results are the product's behaviour.

## Ather Energy Private Limited (lead 870008) — PASS

GLEIF now resolves where it previously returned zero records, and the CIN chain
fired end to end:

- CIN `L40100KA2013PLC093769`, filed-officer source `tofler.in/company/L40100KA2013PLC093769`
- **7 officers at `registry_filing` tier, each with a DIN and tenure**, including
  Tarun Sanjay Mehta (Whole-time Director, DIN 06392463, 13 years) and
  Swapnil Babanlal Jain (Whole-time Director, DIN 06682759, 13 years)
- Phones: `+91 8066465757` and `+91-7676600900`, both `verified`
- Emails: `customercare@atherenergy.com`, `info@atherenergy.com`, both `risky`
- 11 people total: 7 registry-filed + 4 `model` tier, correctly tiered apart

This is the outcome the suffix retry was built for. Before the fix the officer list
was model-only director names; now the statutory register supplies them with DINs.

### Two things worth flagging rather than glossing

1. ~~`identifiers: []` means the CIN is not surfaced to the UI.~~ **Not a defect —
   my harness printed a field that does not exist.** `VerifiedExtract` has no
   top-level `identifiers` key; identifiers live on `registry.registeredAs` and
   `registry.harvestedIds`. Checked the stored row directly:
   `registeredAs = "L40100KA2013PLC093769"`, `lei = "335800SZ7EUDQVUICH52"`,
   `source = "GLEIF"`. `LeadDetailPage` renders `registry.registeredAs` as
   "Register no.", so the CIN does display. The empty array was an artefact of my
   own throwaway script, not the product.

   `harvestedIds` is NULL, which is correct here: GLEIF answered, so the CIN came
   from the register rather than from page text.
2. The model tier duplicates two registry officers under informal names
   ("Tarun Mehta" vs filed "Tarun Sanjay Mehta"). `dedupePeople` matches on exact
   name, so a shortened first name survives as a separate row. The user sees the
   same director twice at two different tiers.

## Zomato Limited (lead 870005) — FAILED, not a pipeline defect

`FAILED after 413.1s: verifiedExtraction.people: OpenRouter rate-limited (429) after 3 retries`

The ladder behaved exactly as designed: Groq could not serve, it fell to OpenRouter,
which returned 429 through all three backoff waits (10s/20s/40s). This is provider
quota exhaustion — the same condition the run above consumed budget toward — not a
retrieval or registry problem. Retrying later, or with a tenant key, should clear it.

Note the failure mode this exposes: the people pass is a hard dependency, so a
rate-limited LLM discards the registry and harvest work already completed in that
run (Ather's officers came from Tofler and needed no model at all). Recorded for
follow-up — the deterministic results should be able to persist without the LLM leg.
