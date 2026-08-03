# GLEIF pre-resolution layer — verified facts and design

## Verified GLEIF API behaviour (probed 03-04 Aug 2026 from sandbox)

Base: `https://api.gleif.org/api/v1/lei-records`
No API key. Licence CC0. ~2.7M entities (financial-market-obligated entities skew).

Working call (brackets MUST be URL-encoded as %5B / %5D):
```
GET https://api.gleif.org/api/v1/lei-records
    ?filter%5Bentity.legalName%5D=Siemens+Aktiengesellschaft
    &filter%5Bentity.legalAddress.country%5D=DE
    &page%5Bsize%5D=10
-> HTTP 200 in ~2.5-4.0 s
```

Response shape (JSON:API):
```
data[].id                                    = LEI (20 chars)
data[].attributes.entity.legalName.name
data[].attributes.entity.legalAddress.{addressLines[],city,region,postalCode,country}
data[].attributes.entity.registeredAs        = LOCAL REGISTRY NUMBER e.g. "HRB 6684"
data[].attributes.entity.registeredAt.id     = registration authority code e.g. "RA000304"
data[].attributes.entity.jurisdiction        = "DE" (may be subdivision e.g. "US-DE")
data[].attributes.entity.status              = ACTIVE | INACTIVE
data[].attributes.entity.legalForm.id
data[].attributes.registration.status        = ISSUED | LAPSED | RETIRED | ANNULLED ...
data[].attributes.registration.corroborationLevel
       = FULLY_CORROBORATED | PARTIALLY_CORROBORATED | ENTITY_SUPPLIED_ONLY
data[].attributes.registration.lastUpdateDate
```

Verified example: Siemens AG -> LEI `W38RGI023J3WT1HWRP32`, `registeredAs "HRB 6684"`,
`registeredAt.id RA000304`, jurisdiction DE, ACTIVE, FULLY_CORROBORATED,
lastUpdateDate 2025-08-27.

Rate limits: GLEIF documents throttling and returns HTTP 429; no key means the
limit is per-IP. Requires exponential backoff. Also honour `Retry-After`.

## What GLEIF does NOT provide
- No officers/directors (so never a decision-maker source)
- No phone, no email
- SMB coverage is poor; it is a large/mid-cap overlay

## Design decisions
1. GLEIF is NOT a `RegistryAdapter` — it has no `Jurisdiction` and returns no
   officers. It is a separate *resolver* module returning a `GleifResolution`.
2. Provenance: needs its own source distinct from national registers.
   `requireProvenance()` is keyed on `ProvJurisdiction` (19 national codes), so
   GLEIF needs a separate provenance record + a new `Provenance` value
   (`"global_id_registry"`) so a GLEIF-derived field can never be labelled as
   coming from Companies House etc.
3. Routing: name -> GLEIF -> {jurisdiction, registeredAs}. If jurisdiction has a
   live adapter, search by `registeredAs` number first, fall back to name.
4. If jurisdiction has NO live adapter: new outcome `identified_no_register`,
   explanation "identified via LEI; national register not searchable". NEVER a
   silent web-search fallback.
5. GLEIF jurisdiction may be a subdivision like `US-DE` -> take first 2 chars for
   country routing.

## Free-credential registries (for the user to register)
- **Australia ABR**: https://api.gov.au/ (ABR Web Services) — register at
  https://abr.business.gov.au/Documentation/WebServiceRegistration — request a
  **GUID** for "ABR Web Services / ABN Lookup". Env: `ABR_GUID`.
  Current probe returns "The GUID entered is not recognised as a Registered Party".
- **Japan NTA Houjin-Bangou**: https://www.houjin-bangou.nta.go.jp/webapi/ —
  apply for an **application ID** (アプリケーションID). Env: `NTA_APP_ID`.
- **New Zealand NZBN**: https://api.business.govt.nz/ — register a developer
  account, subscribe to the NZBN API, receive an **API key** (subscription key).
  Env: `NZBN_API_KEY`.

## Live resolver probe (04 Aug 2026)

| Query | Outcome | Latency |
|---|---|---|
| Siemens Aktiengesellschaft (no country) | ambiguous (2) | 5.0s |
| Siemens Aktiengesellschaft [DE] | resolved -> LEI W38RGI023J3WT1HWRP32, HRB 6684 | 3.0s |
| Infosys Limited [IN] | ambiguous (10 raw) | 1.1s |
| Barclays Bank PLC [GB] | ambiguous (2) | 0.9s |
| Nonexistent Fictional Widgets Ltd | no_lei | 0.7s |

### Important finding: GLEIF's legalName filter is FUZZY, not exact
`filter[entity.legalName]=Infosys Limited` returns "PERFECT INFOSYS PRIVATE LIMITED",
"SALSAN INFOSYS PRIVATE LIMITED", "KVR INFOSYS PRIVATE LIMITED" etc — it is a
token match, not an exact-name match. All 10 come back ACTIVE/ISSUED/
FULLY_CORROBORATED, so the registry-quality signals are IDENTICAL across them and
cannot break the tie. Result: everything looks "ambiguous" even when there is an
obvious exact match ("INFOSYS LIMITED", the first row).

Fix: score must include NAME SIMILARITY using the existing
`normalizeCompanyName()` from ./types (which already strips "private limited",
"plc" etc). Exact normalised equality must dominate the registry signals.
- "Infosys Limited" -> normalised "infosys"; "INFOSYS LIMITED" -> "infosys" => exact
- "PERFECT INFOSYS PRIVATE LIMITED" -> "perfect infosys" => not exact
Barclays case is a genuine ambiguity: "BARCLAYS BANK PLC" -> "barclays bank" is an
exact normalised hit while "BARCLAYS BANK UK PLC" -> "barclays bank uk" is not, so
exact-match dominance resolves that correctly too.

### After adding name similarity (verified live, 04 Aug 2026)
| Query | Before | After |
|---|---|---|
| Infosys Limited [IN] | ambiguous (10) | resolved -> INFOSYS LIMITED, L85110KA1981PLC013115 |
| Barclays Bank PLC [GB] | ambiguous (2) | resolved -> BARCLAYS BANK PLC, 01026167 |
Both now pick the exact normalised name and hand a real CIN / company number to the
national adapter. Non-matches ("Nonexistent Fictional Widgets") still return no_lei,
and a weak best match still returns ambiguous (nameSimilarity >= 50 gate).

## Adapter audit: can each live adapter be queried BY NUMBER? (04 Aug 2026)

GLEIF's whole value is handing a national registry number to the adapter, so this
audit decides whether the by-number route is real or wishful.

| J | Adapter branch | Verdict |
|---|---|---|
| FI | `search()` detects `^\d{7}-\d$` and switches to `?businessId=` | YES, deliberate |
| CZ | `search()` detects `^\d{8}$` (ICO) and switches endpoint | YES, deliberate |
| GB | `/search/companies?q=` only, then hydrates `/company/{number}` | PARTIAL — number passed as `q` reaches CH search, but `isRelevantUkHit()` filters hits by NAME tokens and would drop them |
| FR | `q=` free-text search only, no SIREN branch | PARTIAL — API accepts SIREN in `q`, unverified here |
| NO | `?navn=<name>` only, no `organisasjonsnummer` branch | NO |
| IN | `filters[company_name]` uppercase variants only, no CIN branch | NO |

Design consequence: routing by number must NOT be assumed to work. The wiring
must attempt the number route only where the adapter supports it, and otherwise
fall back to the GLEIF-confirmed LEGAL NAME (which is still a big win over the
user's raw input — GLEIF gives the exact filed name, e.g. user types "Infosys"
and GLEIF returns "INFOSYS LIMITED"). Also pass the GLEIF city/region as the
region hint, which narrows India's per-state snapshot files.

## By-number probes (04 Aug 2026)

- FR: `GET recherche-entreprises.api.gouv.fr/search?q=552032534` -> total_results 1,
  `552032534 | DANONE`. A bare SIREN in `q` works, so France CAN be routed by number.
- GB: `GET /search/companies?q=01026167` -> total 1, `01026167 | BARCLAYS BANK PLC`;
  `GET /company/01026167` -> 200. So Companies House accepts the number in `q`;
  the only blocker was our own `isRelevantUkHit()` name filter, which must be
  bypassed when the query IS the company number.

Conclusion: number routing is real for GB, FR, FI, CZ. IN and NO remain name-only,
so for those two GLEIF contributes the exact filed legal name + region hint instead.

## Implementation state (04 Aug 2026)

DONE:
- server/registry/gleif.ts — client + nameSimilarity scoring (live-verified).
- server/registry/provenance.ts — added isProvJurisdiction(), registerGapReason(),
  countryLabel(), EXTRA_COUNTRY_NAMES. GLEIF_PROVENANCE / corroborationWording /
  gleifMarketingBasis already existed.
- server/registry/registryNumber.ts — NEW. NUMBER_SEARCHABLE map (GB/FR/FI/CZ true,
  IN/NO false), normalizeRegistryNumber() per-country reshaping,
  numberRouteBlockedReason().
- server/registry/ukAdapter.ts — number query bypasses isRelevantUkHit().
- server/registry/franceAdapter.ts — comment documenting probed SIREN-in-q.
- server/registry/resolve.ts — ResolveInput.expectedRegistryNumber + identifier
  short-circuit in resolveEntity() (identifier beats name score).
- server/registry/lookup.ts — added "global_id_registry" Provenance value,
  GleifView interface + toGleifView(), LookupResult.gleif, new outcome
  "identified_no_register".

TODO next:
1. lookupCompany(): insert GLEIF pre-resolution step. Order:
   explicit jurisdiction/region hint -> adapter (unchanged) ; when jurisdiction
   cannot be inferred OR when consultGleif is on, call resolveViaGleif first.
   - GLEIF resolved + country has live adapter -> route by number if
     isNumberSearchable && normalizeRegistryNumber, else by GLEIF legal name +
     city as region hint; pass expectedRegistryNumber to resolveEntity.
   - GLEIF resolved + country NOT live -> outcome "identified_no_register",
     explanation uses registerGapReason(country). NEVER fall back to web search.
   - GLEIF ambiguous -> keep candidates in gleif.candidates, do not pick.
   - GLEIF unavailable/no_lei -> carry on with existing name-based path.
2. registryRouter.ts — no shape change needed (lookup returns LookupResult), but
   consider a `skipGleif` input flag.
3. CompanyLookupPage.tsx — ProvenanceChip needs a "global_id_registry" case
   (lines ~114-122); outcome banner (~521-536) needs identified_no_register;
   add a GLEIF identity card showing LEI, corroborationWording, attribution.
4. Tests in server/registry/lookup.test.ts + new gleif.test.ts.

Free-credential registry links to deliver to user (step 4 of their request):
- AU ABR GUID: https://api.gov.au/service/abn-lookup / register at
  https://abr.business.gov.au/Tools/WebServices — request "ABN Lookup web services"
  GUID (they call it an AUSkey/GUID for a Registered Party).
- JP NTA app ID: https://www.houjin-bangou.nta.go.jp/webapi/ — "Web-API 利用申請"
  free application ID (アプリケーションID).
- NZ Companies Office API key: https://api.business.govt.nz/api/ — register a
  developer account, subscribe to "Companies Office Companies Register API".
(Verify each URL before delivering.)

## End-to-end lookupCompany probe (04 Aug 2026) — all 5 paths behave

| Case | outcome | gleif.routing.mode | Result |
|---|---|---|---|
| Barclays Bank PLC [GB] | matched | number | 01026167 via CH, identity from identifier |
| Danone [FR] | matched | number | 552032534 via Sirene |
| Infosys Limited [IN] | matched | name | numberUnusableReason explains CIN cannot be searched |
| Siemens AG (no jurisdiction) | identified_no_register | not_attempted | honest DE gap message, no web-search fallback |
| Nonexistent Fictional Widgets Ltd [GB] | no_match | not_attempted | GLEIF no_lei, old path preserved |

BUG FOUND: on the identifier short-circuit, matchScore is 10 (GB) / 10 (FR) while the
name route shows 100. Cause: the identifier path returns scoreCandidate()'s NAME-based
score, but the adapter was queried by NUMBER so `query` is the number and nameOverlap is
~0. The number is a stronger signal than any name score, yet it displays as a weak match.
Fix: on an identifier match the score must not be the name score — force it to 100 (or
carry a separate matchBasis) so the UI cannot show "10" for the strongest possible match.

## Score fix verified (04 Aug 2026)
- Barclays Bank PLC [GB]: outcome=matched basis=registry_number score=100,
  reasons no longer contain a contradictory "Legal name differs..." line.
- Infosys Limited [IN]: outcome=matched basis=name_similarity score=100.
matchBasis now flows through BOTH the live and cached match return paths in lookup.ts.

## Remaining: UI (phase 3)
File: client/src/pages/CompanyLookupPage.tsx
- ProvenanceChip: add "global_id_registry" case, visually distinct from "registry"
  (registry = authoritative; global_id_registry = identifier registry, NOT a register).
- Outcome banner: add "identified_no_register" case, wording
  "identified via LEI; national register not searchable".
- New GLEIF card: LEI, filed legal name, jurisdiction label, local registry number,
  corroborationWording, lastUpdated, attribution + licence link (CC0), coverageCaveat.
- When gleif.outcome === "ambiguous": render gleif.candidates so the user picks;
  never auto-select.
- Show gleif.routing.detail and routing.numberUnusableReason so the user can see
  whether the register was asked by number or by name.
- Keep the registry/enrichment boundary: GLEIF block must be visually separate from
  the register profile block and must never sit inside it.
