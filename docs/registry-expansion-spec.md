# LEADLINE — 19-Registry Expansion Spec

Source: user-supplied build prompt `LEADLINE—BuildPrompt_ExtendIngestiontoAll19VerifiedRegistries.md`
(original at /home/ubuntu/upload/). Every endpoint below was probed by the user with plain curl
on 02 Aug 2026. Reproduced here verbatim in substance so the facts survive context compaction.

## Important deviation from the prompt

The prompt was written for a **standalone Python bulk-ingestion pipeline** (`leadline_pipeline_code.zip`,
`core.py`, `fetchers/*.py`, SQLite `Store`, `Fetcher.run()`). That zip was NOT attached to this session
and does not exist in the sandbox. This project (`leadgen-machine`) is the **web app**, which queries
registers **live per lookup** via `server/registry/*Adapter.ts` implementing the `RegistryAdapter`
contract (`search(query, opts) => RegistryEntity[]`).

So the legal-metadata layer (licence, marketing_status, count_basis, data_utility, licence_url,
attribution, suppression, marketable() gate) is portable and MUST be built here. The 103.5M-record
bulk warehouse is NOT buildable inside this app (Autoscale: 1 vCPU / 512 MiB / 180 s request cap,
~91 GB target storage). Bulk ingestion needs a persistent VM + Postgres.

## The 19 registries

| # | Country | Registry | Entities | Basis | Licence | Officers | Marketing | Refresh |
|---:|---|---|---:|---|---|---|---|---|
| 1 | Brazil | Receita Federal (RFB) — CNPJ | 25,200,000 | active | CC Attribution | yes | OK | monthly |
| 2 | France DONE | RNE / SIRENE | 25,000,000 | cumulative | Licence INPI / Licence Ouverte v2.0 | yes | PROHIBITED | daily |
| 3 | Australia | ASIC + ABR | 11,700,000 | cumulative | CC-BY 3.0 AU | no | unclear | weekly |
| 4 | Czech Republic | CZSO — RES / ARES | 8,107,242 | cumulative | CC-BY 4.0 | no | OK | monthly |
| 5 | Japan | NTA — Corporate Number | 8,000,000 | cumulative | Public Data License 1.0 | no | OK | monthly |
| 6 | United Kingdom DONE | Companies House | 5,479,045 | cumulative | OGL v3.0 | API only | unclear | monthly |
| 7 | Spain | Registro Mercantil | 3,250,000 | active | ODbL 1.0 | yes | unclear | quarterly |
| 8 | India DONE | MCA | 3,146,557 | cumulative | GODL-India | no | unclear | monthly |
| 9 | Netherlands | KVK Business Register | 2,599,668 | active | CC-BY 4.0 | no | OK | daily |
| 10 | Denmark | CVR | 2,154,103 | cumulative | CC-BY 4.0 | yes | partial | daily |
| 11 | Canada | Corporations Canada | 1,555,442 | cumulative | OGL-Canada | API only | OK | daily |
| 12 | Singapore | ACRA | 1,500,000 | cumulative | SG Open Data Licence 1.0 | no | OK | monthly |
| 13 | Sweden | Bolagsverket | 1,219,681 | active | CC0 1.0 | yes | OK | weekly |
| 14 | Norway | Brønnøysundregistrene | 1,200,000 | cumulative | NLOD 2.0 | yes | partial | daily |
| 15 | Belgium | CBE / KBO | 1,170,000 | active | CBE Open Data | no | PROHIBITED | daily |
| 16 | New Zealand | Companies Office | 745,169 | cumulative | Bulk Data Access Agreement | yes | PROHIBITED | monthly |
| 17 | Finland | PRH | 702,435 | active | CC-BY 4.0 | no | PROHIBITED | daily |
| 18 | Latvia | Uzņēmumu reģistrs | 428,000 | cumulative | CC0 1.0 | no | OK | daily |
| 19 | Estonia | e-Äriregister | 350,000 | active | CC-BY 4.0 | yes | PROHIBITED | daily |

Total 103,507,342 entities; ~79M live. Marketable target ~48.6M across the 8 marketing-clean
jurisdictions (BR, CZ, JP, NL, CA, SG, SE, LV) — provably excluding FR, BE, EE, FI, NZ.

## Verified endpoints (curl, no credentials, 02 Aug 2026)

No key, no registration:
```
Norway      https://data.brreg.no/enhetsregisteret/api/enheter/lastned   → 209.6 MB gzip JSON, whole register, one GET
Latvia      https://data.gov.lv/dati/dataset/uz/resource/25e80bf3-f107-4ab4-89ef-251b5b9374e9/download/register.csv → 128.2 MB CSV
Estonia     https://avaandmed.ariregister.rik.ee/sites/default/files/avaandmed/ettevotja_rekvisiidid__lihtandmed.csv.zip → 18.4 MB ZIP
UK          https://download.companieshouse.gov.uk/en_output.html   (7 monthly parts)
France      https://recherche-entreprises.api.gouv.fr/search?q=...   keyless JSON, incl. directors + revenue + VAT
France bulk https://www.data.gouv.fr/api/1/datasets/base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret/
Canada      https://open.canada.ca/data/api/action/package_show?id=0032ce54-c5dd-4b66-99a0-320a7b5e99f2
Australia   https://data.gov.au/data/api/3/action/package_show?id=abn-bulk-extract
Australia   https://data.gov.au/data/api/3/action/package_search?q=ASIC+companies
Singapore   https://api-production.data.gov.sg/v2/public/api/collections/2/metadata
Japan       https://www.houjin-bangou.nta.go.jp/download/zenken/
Czech Rep.  https://csu.gov.cz/produkty/registr-ekonomickych-subjektu-otevrena-data
Sweden      https://bolagsverket.se/apierochoppnadata/hamtaforetagsinformation/nedladdningsbarafiler.2517.html
India       https://mcacdm.nic.in/company-master-details   (CSRF token only)
Denmark     https://datafordeler.dk/dataoversigt/det-centrale-virksomhedsregister-cvr/cvr-fildownload/
Netherlands https://www.kvk.nl/en/ordering-products/kvk-business-register-open-data-set/
Spain       https://opendata.registradores.org/en/
Finland     https://avoindata.prh.fi/en
NewZealand  https://www.companiesoffice.govt.nz/data-services/ways-to-get-our-data/
```

One free registration required:
```
Brazil   https://dados.gov.br/dados/conjuntos-dados/cadastro-nacional-da-pessoa-juridica---cnpj
         API 401 without key; receitafederal direct path 404 (moved). 25.2M records WITH directors
         AND marketing permitted — highest-value single source.
Belgium  https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data
```

Known traps (do not rediscover):
- Czech: `csu.gov.cz/docs/.../res_data.zip` → 404. Scrape real resource link from product page.
- Singapore: legacy `data.gov.sg/api/action/package_show` → 403. Use `api-production.data.gov.sg/v2/...`.
- Brazil: `arquivos.receitafederal.gov.br/CNPJ/dados_abertos_cnpj/` → 404, path moved.
- France: bulk URLs embed rotating month/timestamp — resolve via data.gouv.fr API every run.
- Netherlands: KVK open set is heavily anonymised (no names, no full address; only reg date,
  legal form, activity codes, first 2 postcode digits). Flag `low_utility`.
- India: MCA CDM captcha is client-side only; CSRF token suffices. Modest rates, honest User-Agent.
- Norway: basic company data open, but officer personal identifiers need Maskinporten — take only what is open.

## Non-negotiable rules (architectural invariants)

1. Every record carries its licence — `source_licence` never empty.
2. Preserve `status_raw` verbatim alongside canonical `status`
   (active/dissolved/struck_off/liquidation/dormant/converted/unknown).
3. Fail loudly on schema drift — `expect_columns()`, raise `SchemaDrift` on unmapped status.
4. Never hardcode a bulk URL containing a date/timestamp — resolve at runtime (FR, CZ, DK, SE, UK).
5. Suppression enforced in the fetcher, never the UI: set `suppressed=1`, blank name/address,
   refuse to write officer rows. Must survive CSV export.
6. Officer data is personal data outside the open licences — separate table, `is_personal_data=1`.
7. Idempotency — re-run yields `0 inserted, 0 updated, N unchanged`.
8. Never claim "verified". Defensible wording: "matches the official register as at {snapshot_date}"
   with `source_url`. (Companies House: data "should not be taken to indicate that Companies House
   has verified or validated it in any way.")

## Schema additions required

```sql
marketing_status TEXT   -- 'ok' | 'prohibited' | 'partial' | 'unclear'
count_basis      TEXT   -- 'active' | 'cumulative'
data_utility     TEXT   -- 'full' | 'low_utility'
licence_url      TEXT
attribution      TEXT
```
Set by the fetcher, never inferred downstream. Enforce via `Store.marketable()`:
every prospect-list query path must filter `marketing_status='ok' AND suppressed=0`.

## Build order

- Wave 1 (prove the model, legally unencumbered): Sweden (CC0, officers, marketing OK — zero caveats),
  Latvia (CC0), Estonia, Norway. ~3.2M records; validates suppression + officers + CC0 attribution.
- Wave 2 (marketing-clean volume): Czech 8.1M, Japan 8.0M, Netherlands 2.6M, Canada 1.6M, Singapore 1.5M (~21.8M).
- Wave 3 (large ambiguous, verification only): Australia 11.7M, Spain 3.3M, harden UK + India.
  Tag `marketing_status='unclear'`; write to CH, MCA, ASIC, Registradores for written clarification.
- Wave 4 (registration required): Brazil 25.2M (highest value), Belgium 1.2M.
- Wave 5 (restricted-use enrichment): harden France; add New Zealand, Finland, Belgium as
  verification/enrichment sources architecturally barred from prospect lists.

## Deliverables named in the prompt

1. 19 fetcher modules under `fetchers/`.
2. CLI runner: `python -m leadline run --all`, `--jurisdiction SE`, `--limit`.
3. `MANIFEST.md` — per registry: entities loaded, licence, attribution string, marketing status,
   officers y/n, cadence, snapshot date, resolved source URL.
4. `ATTRIBUTION.md` — every licence's required attribution text for the product footer.
5. Data-quality audit script — per jurisdiction row count, fill rates, status distribution,
   live/dissolved ratio, suppressed count, SchemaDrift events.
6. Scheduling plan matching each registry's cadence.
7. Tests: idempotency, suppression (no officers when suppressed), licence completeness,
   marketing enforcement.

## Success criteria

- All 19 run to completion; zero empty `source_licence`; zero officers on suppressed companies;
  re-run 100% unchanged; MANIFEST + ATTRIBUTION complete; `marketable()` ≈ 48.6M and provably
  excludes FR, BE, EE, FI, NZ; storage ~91 GB at 882 bytes/record; move to Postgres beyond ~20M rows.

## The one thing to get right (user's words)

> The number that determines whether LEADLINE is sellable is not 103.5 million — it is the
> 48.6 million records you may lawfully use for outbound, and the per-field provenance that lets
> you prove where each one came from. Build the legal metadata with the same rigour as the data itself.
