# Renamed-entity officer recovery — measured findings, 09 Aug 2026

## The reported symptom

The Zomato Limited lead showed `MANAGEMENT — No named person found` while the
register held nine filed officers. The extraction reported SUCCESS, not failure:
`verifiedExtractStatus = done`, no error, `degraded` unset. Nothing in the UI or
the logs indicated a problem, which is why it needed measurement rather than
inspection.

## Root cause: two defects in series

### 1. GLEIF name search returns the SUBSIDIARIES, not the parent

The parent renamed from Zomato Limited to **Eternal Limited** in 2025. No LEI
record carries "Zomato" as its legal name any more — only its subsidiaries do:

| Query | Outcome |
|---|---|
| `Zomato Limited` (stored name) | **ambiguous** — 4 records, all subsidiaries (Zomato Entertainment / Payments / Hyperpure / Foods), parent absent |
| `Eternal Limited` (filed name) | **resolved** → LEI `335800T4VOF9ETHF8W59`, CIN `L93030DL2010PLC198141` |

The adapter correctly refuses to pick one of four candidates and returns
`ambiguous`, so the chain stopped. The suffix-stripped retry added earlier cannot
help: the problem is not the suffix. This behaviour is CORRECT and was left
intact — choosing a subsidiary would attach the wrong CIN to the parent and
present it as a registry fact, which is worse than returning nothing.

### 2. The rename was undetectable because the move hid behind a www hop

`corporateHostRedirect` existed to catch exactly this, and did not fire. The
stored website is `https://zomato.com` with no `www`, and the measured chain is:

```
zomato.com/investor-relations      --301-->  www.zomato.com/investor-relations   (same registrable domain)
www.zomato.com/investor-relations  --301-->  www.eternal.com/investor-relations  (the actual move)
```

The prober was single-hop, so it saw only the www canonicalisation, correctly
classified it as "not a host move", and stopped one step short of the answer.

## Fixes

1. **`corporateHostRedirect.ts`** — follows same-domain canonicalisation hops
   (bounded: 3 hops per path) before classifying, so a genuine cross-host move
   sitting behind a www or trailing-slash redirect is still found. Only the FIRST
   cross-host destination is accepted; following further would let any host hand
   us an arbitrary domain. 302s are still ignored, since a temporary redirect
   makes no claim about permanent location (this is what keeps locale routing,
   e.g. `/pt/`, from being imported as a corporate identity).
2. **`registry/nameFromDomain.ts` (new)** — derives candidate legal names from the
   corporate domain (`eternal.com` → `Eternal`, `Eternal Limited`, …) and, crucially,
   `domainAgreesWithName` suppresses the extra register request entirely when the
   domain already matches the stored name. Measured: `nykaa.com` vs "Nykaa E-Retail
   Limited" agrees, so no extra request; `eternal.com` vs "Zomato Limited" disagrees,
   which is the only case worth a second lookup.
3. **`verifiedExtraction.ts`** — the corporate-host probe is awaited BEFORE registry
   resolution (it is an input, not a parallel enhancement) and its domain is passed in.

## A retraction worth recording

I reported "filedOfficers: 0" from the pipeline and hypothesised Tofler rate
limiting, then an extraction-wide timeout truncating the registry promise (a
debugging agent independently rated the timeout theory "high confidence").
**Both were wrong.** Instrumenting the real function showed the officer hop
running and returning 9 every time:

```
[TRACE] resolveRegistryIdentity return: name=ETERNAL LIMITED cin=L93030DL2010PLC198141 officers=9
[TRACE] merge: gleifIdentity=ETERNAL LIMITED officersOnEarly=9 earlyCin=- registryBaseOfficers=9
```

My probe had printed `out.registry.filedOfficers`, but the extract does not carry
officers at that path — they are merged into `people`. The measurement was broken,
not the code. Worth recording because a broken probe and a broken pipeline produce
identical output, and I acted on the wrong one first.

## Third defect, found only by reading the persisted rows

MCA files Deepinder Goyal TWICE: as Managing Director (DIN `02613583`) and as CEO
(no DIN — the CEO capacity is not a directorship). The two rows merged, the CEO row
arrived last, and the surviving row kept the CEO title but **dropped the DIN**. He
rendered without the strongest identifier the register supplies while less senior
directors kept theirs, which reads as though his was never filed.

`dedupePeople` now (a) keeps a DIN from whichever merged row carries one, and
(b) ratchets `evidence` toward the strongest tier instead of taking whatever
arrived last — previously a registry filing merging into a model guess could be
downgraded to `model` purely by loop position.

## Measured results after the fixes

All four re-run through `runVerifiedExtraction` (the router path the UI calls), so
these are persisted rows, not harness output:

| Lead | People before | People after | Notes |
|---|---|---|---|
| Zomato Limited | 0 | **9** (8 `registry_filing`) | Eternal Limited, CIN L93030DL2010PLC198141, 3 verified phones |
| Nykaa E-Retail | 0 | **6** | 1 verified phone |
| Zoho Corporation | 0 | **9** | CIN U40100TN2010PTC075961 |
| boAt / Imagine Marketing | 0 | **10** | 3 verified phones |

Persisted officer list for Zomato, read back from the DB:

| Person | Title | Evidence | DIN |
|---|---|---|---|
| Deepinder Goyal | Managing Director / CEO | registry_filing | 02613583 |
| Sutapa Banerjee | Director | registry_filing | 02844650 |
| Kaushik Dutta | Director | registry_filing | 03328890 |
| Sanjeev Bikhchandani | Nominee Director | registry_filing | 00065640 |
| Namita Gupta | Director | registry_filing | 07337772 |
| Aparna Popat Ved | Director | registry_filing | 08661466 |
| Sandhya Sethia | Company Secretary | registry_filing | — (not a directorship) |
| Akshant Goyal | CFO | registry_filing | — (not a directorship) |
| Pankaj Chaddah | Founder | model | — |

Pankaj Chaddah is correctly tiered `model`: he co-founded Zomato but left in 2018,
so he appears in no current filing. The tier is doing its job — the row is visibly
an assertion rather than a registry fact.

## Open issue: the registry leg is INTERMITTENT under pipeline load (09 Aug, ongoing)

After the fixes above, a repeat run of the SAME lead returned only 2 people, both
`model` tier, with `registry` NULL and `degraded` unset. So the chain is not
deterministic under the full pipeline, even though every component answers
reliably in isolation.

Measured in isolation, three consecutive runs each (so this is not a one-off):

| Component | Result |
|---|---|
| `findCorporateHostMove("https://zomato.com")` | `eternal.com` on 3/3 runs (8.4s, 13.7s, 8.8s) |
| `resolveRegistryIdentity(... "eternal.com")` | ETERNAL LIMITED, CIN L93030DL2010PLC198141, **9 officers** (16.8s) |
| `fetchToflerByCin(L93030DL2010PLC198141)` | `status: ok`, 9 officers, 3/3 runs, sub-second |

GLEIF candidate-name burst, run back-to-back to check for throttling — no 429s,
no degradation across five sequential calls:

| Query | Outcome | Time |
|---|---|---|
| `Zomato Limited` | ambiguous | 8.9s |
| `Eternal` | resolved (ETERNAL LIMITED) | 7.1s |
| `Eternal Limited` | resolved | 5.3s |
| `Eternal Private Limited` | ambiguous | 4.2s |
| `Eternal Corporation` | resolved | 8.3s |

### Why this is a latency-accumulation problem, not a logic problem

The registry leg is a SEQUENTIAL chain, and each hop is slow against these hosts:

```
corporate-host probe (~8-14s, awaited BEFORE the registry promise starts)
  -> GLEIF stored name        (~9s, returns `ambiguous`)
  -> GLEIF candidate #1..#n   (~5-8s EACH, up to 4 candidates)
  -> Tofler by CIN            (~1s)
```

Worst case that is ~45-50s of strictly serial work. `GLEIF_TIMEOUT_MS` is 15s per
request with retries, and `resolveRegistryIdentity` wraps everything in
`try { ... } catch { return undefined }` — so ANY timeout inside that chain
silently yields `undefined`, which is indistinguishable from "no registry record
exists". That is why the run reported success with `degraded` unset: the failure
has no channel to surface through.

Run-to-run variance in the Zomato research leg is large (117s, 147s), consistent
with the whole box being contended for outbound sockets; the registry chain simply
loses that race some of the time.

### The design faults this exposes (to fix next)

1. **Silent catch.** `resolveRegistryIdentity` cannot distinguish "no record" from
   "we were too slow". Both return `undefined`, so a transport failure is presented
   to the user as a finding about the company. It needs a discriminated outcome, and
   a transport failure must set `degraded` rather than reporting clean success.
2. **The candidate loop is serial and unbounded in cost.** Four candidate names at
   5-8s each is the single largest contributor. The candidates are independent, so
   they should be raced concurrently and the first `resolved` taken.
3. **The host probe is awaited before anything else starts.** It adds 8-14s to the
   critical path ahead of the registry promise, when only the CANDIDATE step needs it.
4. **No caching.** `company_entities` exists; a resolved LEI/CIN for a company is
   stable for months and should never be re-fetched per extraction.

Not yet fixed. Recorded here so the intermittency is not mistaken for the earlier
(now genuinely fixed) rename defect.

## Cost note

Zomato takes ~126s, of which ~117s is retrieval (research), not the model. The other
three complete in 18–48s. The outlier is the cross-host probing plus a large sitemap,
not LLM time.
