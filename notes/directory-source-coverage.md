# Are the old version's directory/registry sources still used? (measured)

Question: does the current integration run parallel search-grounded passes over
IndiaMART, Justdial, TradeIndia, Sulekha, Google Business, Facebook/Instagram
(contacts) and LinkedIn, MCA/Zauba/Tofler (management)?

## Grep results — what the code actually names

| Source | Referenced in current code? | Where |
|---|---|---|
| Justdial | Yes — query text only | `contactEnrichment.ts:157` |
| IndiaMART | Yes — query text only | `contactEnrichment.ts:157` |
| TradeIndia | Yes — query text only | `contactEnrichment.ts:157` |
| LinkedIn | Yes — query text only | `contactEnrichment.ts:158` |
| Sulekha | **No** | — |
| Google Business | **No** | — |
| Facebook / Instagram | **No** | — |
| MCA | Only via `registry/indiaAdapter.ts` (not called by extraction) | — |
| Zauba | **No** | — |
| Tofler | **No** | — |

So four of the ten survive, and only as words inside a search query string —
not as targeted adapters.

`contactResearchQueries` (contactEnrichment.ts:147) has exactly one caller
(line 257). Six queries, one of which is the directory line and one the
LinkedIn line. This is a single sequential enrichment pass, not the old
three-parallel-pass decomposition.

## Does the search leg still work? Partly — and the failure is silent

`searchViaJina` (hostedSearch.ts:343) wraps `bing.com/search` in Jina Reader.
Probed live 2026-08-08:

- Query `Nykaa contact email phone` → HTTP 200, 10,301 bytes,
  **7 organic result headings parsed**. Works.
- Query `Nykaa justdial indiamart tradeindia listing` → HTTP 200, 4,142 bytes,
  **0 headings parsed**, though the body clearly contains results.

Cause of the 0: on the second response Bing rendered results as a numbered
list, so the heading sits at `2.   ## [Title](url)` rather than at the start of
the line. The parser's regex is anchored with `^#{1,3}\s+\[`, so every result
is discarded. The function returns `[]` and the caller cannot distinguish
"no results exist" from "parser failed" — the exact silent-degradation shape
worth avoiding.

Correction to an earlier claim of mine: I previously reported r.jina.ai search
wrapping as 403 blocked. It is not blocked today — it returns 200 with real
results. The earlier probe must have hit a transient block or rate limit. The
honest statement is that this path is **unreliable and unmetered, not dead**.

## Verdict

No, the old multi-source design is not reproduced. What exists is one
enrichment pass whose query strings mention four directories, feeding a
markdown parser that drops results whenever Bing changes list formatting.
The registry adapters that would replace Zauba/Tofler/MCA exist but are still
not wired into extraction (only GLEIF is, via `registryIdentity`).

## Worth fixing, in order

1. **Parser robustness** — un-anchor the heading regex so numbered-list results
   are parsed. Cheap, and directly restores lost recall.
2. **Distinguish empty from broken** — return a discriminated result so a parse
   failure is logged rather than looking like a legitimate zero.
3. **Targeted directory fetches** — for Indian leads, fetch the directory
   listing URL directly via Jina Reader rather than hoping a search surfaces it,
   the same way sitemap discovery replaced URL guessing.
4. Sulekha / Google Business / social pages: only worth adding if measurement
   shows they carry contacts the first-party pages lack.
