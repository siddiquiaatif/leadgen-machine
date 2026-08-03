# Audit: is company lookup ID-anchored and jurisdiction-aware today? (2026-08-04)

Question from the user: does the pipeline query authoritative, ID-anchored,
jurisdiction-specific registries, or does it do broad web search and filter after?

## Answer from the code: BOTH EXIST, as two separate pipelines

There is a real registry pipeline, already built:

- `server/registry/` — 6 live adapters: `indiaAdapter` (IN), `ukAdapter` (GB),
  `franceAdapter` (FR), `norwayAdapter` (NO), `finlandAdapter` (FI),
  `czechAdapter` (CZ). Registered in `server/registry/index.ts` as `ADAPTERS`.
- `server/registry/types.ts` — the adapter contract. Explicit rule at the top:
  "return ONLY what the register actually filed. Never infer, never fill gaps
  from web knowledge." `RegistryEntity` carries `registryNumber`, `vatNumber`,
  `registeredEmail`, `officers[]`, `officerCurrency`, `sourceRegister`,
  `sourceAsOf`, `formerNames`, `suppressed`.
- `server/registry/lookup.ts` (615 lines) — orchestration. Every field is wrapped
  in `ProvenancedField` with provenance `registry` | `derived` | `not_published`.
  Deliberately avoids the word "verified" (`matchWording`), because Companies
  House itself warns its data is not validated.
- `server/registry/provenance.ts` (588 lines) — licence + access metadata for
  **19** jurisdictions, as data, with `requireProvenance` making a missing licence
  a startup failure. Types: `MarketingStatus` (ok/prohibited/partial/unclear,
  where unclear behaves as prohibited), `AccessMode` (live_name_search /
  live_number_only / bulk_only / credentials_required / blocked), `CountBasis`,
  `DataUtility`.
- `server/registry/resolve.ts` + `decisionMaker.ts` — scored entity resolution and
  seniority ranking (excludes auditors, secretaries, nominees, liquidators).
- `server/registryRouter.ts` — tRPC: `availability`, `provenance`, `lookup`,
  `getByNumber`. Jurisdiction enum is exactly `["IN","GB","FR","NO","FI","CZ"]`.

Jurisdiction routing already works the way the user is asking for:
`lookupCompany` = `input.jurisdiction || inferJurisdiction(region) ||
inferJurisdiction(name)`, and if none resolves it returns
`outcome: "jurisdiction_unknown"` and ASKS the user, rather than guessing.
`inferJurisdiction` matches curated city/state/country hint lists per country.
There is **no web-search fallback** anywhere in `lookup.ts` (grepped: no tavily,
no runSearchQueries, no fallback).

## But the separate lead pipeline IS broad web search

`server/aiEngine.ts`, `server/verifiedExtraction.ts`, `server/contactEnrichment.ts`,
`server/placesDiscovery.ts` are the discovery/enrichment path, and that one is
general search (SearXNG self-hosted now) + LLM extraction. So the honest answer
to the user is: registry lookup is ID-anchored and jurisdiction-aware; lead
discovery/enrichment is not, and that is where broad search still lives.

## Access reality per jurisdiction (probed with curl from this sandbox 02 Aug 2026)

Source: `docs/registry-probe-results-2026-08-02.md`. Verbatim findings worth keeping:

**Live keyless name search CONFIRMED WORKING**
- Norway: `https://data.brreg.no/enhetsregisteret/api/enheter?navn=Equinor&size=1` → 200.
  Officers via `/enheter/923609016/roller` (roles incl. `DAGL` = Daglig leder).
  Maskinporten only needed for personal identifiers like birth number.
- Finland: `https://avoindata.prh.fi/opendata-ytj-api/v3/companies?name=Nokia` → 200,
  `businessId.value` e.g. `0194099-3`.
- Czech: POST `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/vyhledat`
  body `{"obchodniJmeno":"Skoda Auto","pocet":1,"start":0}` → 200; fields `ico`,
  `sidlo`, `pravniForma`, `datumVzniku`, `dic` (VAT). Correct base is
  `/ekonomicke-subjekty-v-be/rest/` (old path 404s).
- Denmark: `https://cvrapi.dk/api?search=Novo+Nordisk&country=dk` → 200, includes
  `phone`, `email`, and crucially `protected` (the suppression signal). NOTE:
  third-party mirror of CVR, not official datafordeler — ToS unchecked.
- Singapore: `https://data.gov.sg/api/action/datastore_search?resource_id=<child>&q=DBS+BANK`
  → 200 but full-text `q` matches ANY column, so noisy (query "DBS BANK" returned
  "WOH HENG OIL MILLS"); needs client-side name filtering.
- France: `https://recherche-entreprises.api.gouv.fr/search?q=` — implemented.
- Brazil BY CNPJ ONLY: `https://brasilapi.com.br/api/cnpj/v1/19131243000197` → 200,
  includes `qsa[]` partners with `nome_socio`, `qualificacao_socio`. No name search.

**Number-only (no name search):** Canada
(`https://ised-isde.canada.ca/cc/lgcy/api/corporations/828700` → 200; no name-search
path found), Brazil.

**Credentials required:** Australia ABR needs a free GUID —
`abr.business.gov.au/json/MatchingNames.aspx?name=Telstra` returns
`{"Message":"The GUID entered is not recognised as a Registered Party"}`.
Japan NTA needs a free application id (`/4/name` → 404 without it).
New Zealand `api.business.govt.nz/services/v4/companies?search-term=Xero` → 404,
needs API key.

**Blocked / bulk-only:** Spain `opendata.registradores.org` → WAF "Request
Rejected" from datacentre IPs. Estonia live search → 500; bulk CSV 6.0 MB.
Latvia bulk CSV 34.2 MB. Sweden Bolagsverket = HTML page, must scrape file link.
Netherlands KVK open set = `low_utility` (no company name, no full address).
Belgium CBE = credentials. These need a persistent VM + Postgres, NOT this
Autoscale app (512 MiB RAM, 180 s request cap).

## What the user asked about that does NOT exist yet

- **GLEIF / LEI**: no code. Not in `provenance.ts`'s 19, not an adapter. This is
  the biggest gap relative to their request, and the most attractive one (single
  global keyless API, CC0 licence).
- **US EIN / SEC EDGAR**: no adapter at all. US is absent from the 19.
- **DUNS**: no code. Commercial, paid, not open.
- **GSTIN**: `RegistryEntity.vatNumber` exists and CZ fills `dic`; no Indian GST
  API integration.
- **Germany Handelsregister**: absent from the 19.
- Phone numbers: only Denmark's mirror returns `phone`. Most registers do not
  publish phone/email, which is why `registeredEmail` is documented as
  India-only.

## NEW probes run 04 Aug 2026 from this sandbox

### GLEIF (LEI) — WORKS, keyless, and is the strongest single addition

```
GET https://api.gleif.org/api/v1/lei-records
    ?filter[entity.legalName]=Zoho Corporation Private Limited&page[size]=2
-> HTTP 200, 5,986 B, 2.66 s, 2 records
```

Critically, the LEI record carries the **local registry number**, which makes it a
cross-jurisdiction router rather than just another data source:

```
lei          W38RGI023J3WT1HWRP32
legalName    Siemens Aktiengesellschaft
registeredAs HRB 6684            <-- the German Handelsregister number
registeredAt RA000304            <-- GLEIF's registration-authority code
jurisdiction DE
status       ACTIVE
registration.corroborationLevel FULLY_CORROBORATED
registration.validatedAs        HRB 6684
registration.lastUpdateDate     2025-08-27
registration.nextRenewalDate    2026-10-25
```

Country filter works: `filter[entity.legalAddress.country]=DE` narrowed Siemens to
total=1. `filter[entity.legalName]` behaves as a fuzzy/relevance match, not exact.
Attribute keys: `lei, entity, registration, bic, mic, ocid, qcc, gem, spglobal,
conformityFlag`. Entity keys include `otherNames`, `headquartersAddress`,
`successorEntity`, `eventGroups`.

`/api/v1/fuzzycompletions?field=entity.legalName&q=Zoho` → 200 in 2.5 s but the
completions are near-miss strings ("ZoNo", "ZOHEY", "ZOO 5") — useful for
did-you-mean, not for primary lookup.

Latency 2.5-4 s per call. Licence CC0. No key, no registration.

What GLEIF does NOT have: officers/directors, phone, email. It is an identity and
jurisdiction-routing layer, not a contact source.

### SEC EDGAR — works, but ONLY with a contact User-Agent

```
GET https://www.sec.gov/files/company_tickers.json
  UA "LEADLINE/1.0 (registry probe)"                    -> HTTP 403
GET https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&company=microsoft
    &type=10-K&output=atom
  UA "LeadLine Research contact@leadline.example"        -> HTTP 200, 48,102 B
```

So EDGAR's block is a UA policy (SEC requires a real contact address in the UA),
not an IP block. Coverage caveat: EDGAR only contains SEC **filers** — public
companies and funds. It is not a US company register, so it cannot verify the
typical US private SMB. There is no federal US company registry; incorporation is
per-state (Delaware, California, etc.), each with its own portal, mostly
scrape-only or paid.

### EU VAT (VIES) — works, but validation only, and names are masked

```
POST .../vies/rest-api/ms/DE/vat/129273398   -> HTTP 405 "Request method 'POST' not supported"
GET  https://ec.europa.eu/taxation_customs/vies/rest-api/ms/DE/vat/129273398
  -> HTTP 200, 4.37 s
  {"isValid": true, "userError":"VALID", "name":"---", "address":"---",
   "viesApproximate":{"name":"---","matchName":3,...}}
```

Key limitation: Germany (and several other member states) return `"---"` for name
and address — VIES confirms a VAT number is valid but will not disclose the
registered name. Some states do return names. So VIES is a **confirmation** tool
(does this VAT number exist and is it live) and cannot be used to look a company
up by name. Latency ~4 s. No key. It is also explicitly not for bulk use.

### Germany — no usable open channel from this environment

```
https://www.handelsregister.de/rp_web/welcome.xhtml       -> connection timed out (25 s)
https://db.offeneregister.de/openregister.json?sql=...    -> HTTP 502 Bad Gateway
```

Handelsregister has no public API (it is a paid, session/captcha-driven portal),
and the OffeneRegister community mirror was down. The only reliable German
identifier path found today is **via GLEIF** (`registeredAs: "HRB 6684"`), which
gives the HRB number without touching Handelsregister — but no officers.

### India — what we actually have, for accuracy in the answer

`server/registry/indiaAdapter.ts`: source is `https://api.data.gov.in/resource`,
per-state resources (101 of them), because `mca.gov.in` returns HTTP 403 to all
server-side requests. Two limits documented in the adapter and verified 1 Aug 2026:
1. **No director/officer columns at all** — `officers` is always empty for India.
2. Data is a dated per-state **snapshot, newest 31 Mar 2021** (~5 years stale).
It does uniquely publish `email_addr`, the company's own filed contact email.
No GSTIN integration exists. GST taxpayer search on gst.gov.in is captcha-gated;
third-party GSTIN APIs are paid.
