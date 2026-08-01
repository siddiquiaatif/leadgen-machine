# Live endpoint probes from THIS sandbox — 02 Aug 2026

Purpose: the user's build prompt lists **bulk-download** endpoints (for a Python warehouse pipeline).
This app needs **per-company live name search**. These probes establish which of the 19 jurisdictions
actually expose a keyless live search API usable inside a 180 s request budget, versus which are
bulk-only (and therefore need a separate persistent-VM pipeline).

All probed with plain `curl`, no credentials, UA `LEADLINE/1.0 (registry probe)`.

## Live per-company name search CONFIRMED WORKING (keyless)

| Country | Endpoint | Result |
|---|---|---|
| Norway | `https://data.brreg.no/enhetsregisteret/api/enheter?navn=Equinor&size=1` | 200, 3,535 B JSON |
| Norway officers | `https://data.brreg.no/enhetsregisteret/api/enheter/923609016/roller` | 200 — `rollegrupper[]`, e.g. `{"type":{"kode":"DAGL","beskrivelse":"Daglig leder"}}`, has `sistEndret`. Officer names ARE in the open role endpoint (Maskinporten only needed for personal identifiers like birth no.) |
| Finland | `https://avoindata.prh.fi/opendata-ytj-api/v3/companies?name=Nokia` | 200, 208 KB — `{"totalResults":988,"companies":[{"businessId":{"value":"0194099-3","registrationDate":"1978-06-09"},"names":[{"name":"...","type":"1","registrationDate":"...","endDate":"..."}]}]}` |
| Czech Republic | POST `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/vyhledat` body `{"obchodniJmeno":"Skoda Auto","pocet":1,"start":0}` | 200 — `pocetCelkem:12`, rich record: `ico`, `obchodniJmeno`, `sidlo{textovaAdresa,psc,nazevObce,nazevKraje}`, `pravniForma`, `datumVzniku`, `dic` (VAT), `datumAktualizace` |
| Czech by IČO | GET `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/00177041` | 200 |
| Singapore | `https://data.gov.sg/api/action/datastore_search?resource_id=<child>&q=DBS+BANK&limit=1` | 200 with records. NOTE: full-text `q` matches ANY column so results are noisy (query "DBS BANK" returned "WOH HENG OIL MILLS"); needs client-side name filtering |
| Denmark | `https://cvrapi.dk/api?search=Novo+Nordisk&country=dk` | 200 — `{"vat":24256790,"name":"NOVO NORDISK A/S","address":"Novo Alle 1","zipcode":"2880","city":"Bagsværd","protected":false,"phone":"44448888","email":null,...}`. **`protected` flag = the suppression signal.** Third-party mirror of CVR, not the official datafordeler endpoint — attribution/ToS must be checked before production use |
| Brazil (by CNPJ only) | `https://brasilapi.com.br/api/cnpj/v1/19131243000197` | 200 — includes `qsa[]` partners with `nome_socio`, `qualificacao_socio` ("Presidente"), `faixa_etaria`, masked CPF. **No name search** — CNPJ number required. Third-party mirror of RFB |
| France (existing) | `https://recherche-entreprises.api.gouv.fr/search?q=` | already implemented and live |

## Bulk-only confirmed reachable (NOT usable for live per-company lookup in-app)

| Country | Endpoint | Result |
|---|---|---|
| Estonia | `https://avaandmed.ariregister.rik.ee/sites/default/files/avaandmed/ettevotja_rekvisiidid__lihtandmed.csv.zip` | 200, 6.0 MB downloaded (prompt said 18.4 MB — may be partial/changed) |
| Latvia | `https://data.gov.lv/dati/dataset/uz/resource/25e80bf3-f107-4ab4-89ef-251b5b9374e9/download/register.csv` | 200, **34.2 MB** CSV. Header verified: `regcode;sepa;name;name_before_quotes;name_in_quotes;name_after_quotes;without_quotes;regtype;regtype_text;type;type_text;registered;terminated;closed;address;index;addressid;region;city;atvk;reregistration_term` |
| Latvia metadata | `https://data.gov.lv/dati/api/3/action/package_show?id=uz` | 200 (resolves rotating resource URLs) |
| Canada | `https://open.canada.ca/data/api/action/package_show?id=0032ce54-c5dd-4b66-99a0-320a7b5e99f2` | 200. Title "Federal Corporations", licence "Open Government Licence - Canada" `https://open.canada.ca/en/open-government-licence-canada`. Resources: `https://d4bf66bykfyaf.cloudfront.net/corporations-active-cbca-en.csv`, `-active-non-cbca-en.csv`, `-inactive-or-dissolved-cbca-en.csv`, `-inactive-or-dissolved-non-cbca-en.csv` |
| Canada by corp number | `https://ised-isde.canada.ca/cc/lgcy/api/corporations/828700` | 200 — full record with `corporationId`, `act`, `status` ("Inactive - Amalgamated"), `corporationNames[]` incl. `nameType`/`current`/effective dates. **Number required; no name-search path found** (`/api/search`, `/api/fedCorpSearch`, `/api/corporations/search` all 302 or "could not find corporation search") |
| Sweden | `https://bolagsverket.se/apierochoppnadata/hamtaforetagsinformation/nedladdningsbarafiler.2517.html` | 200 HTML (45 KB) — must scrape real file link |
| Singapore collection | `https://api-production.data.gov.sg/v2/public/api/collections/2/metadata` | 200 — "ACRA Information on Corporate Entities". `childDatasets`: `d_af2042c77ffaf0db5d75561ce9ef5688`, `d_0cc5f52a1f298b916f317800251057f3`, `d_4e3db8955fdcda6f9944097bef3d2724`, `d_1cd970d8351b42be4a308d628a6dd9d3`, `d_e97e8e7fc55b85a38babf66b0fa46b73`, `d_df7d2d661c0c11a7c367c9ee4bf896c1`. Field list per dataset includes `uen`, `entity_name`, `entity_status_description`, `registration_incorporation_date`, `primary_ssic_code/description`, `no_of_officers`, address parts, former names, audit firms |

## FAILED / BLOCKED from this sandbox

| Country | What was tried | Result |
|---|---|---|
| Japan | `api.houjin-bangou.nta.go.jp/4/name?...`, `/4/num?...` | **404 both.** NTA API requires a free application ID (`id=` param); test value rejected. `info.gbiz.go.jp/hojin/Search` → 405 |
| Spain | `https://opendata.registradores.org/en/` | **Request Rejected** by WAF (support ID returned). Blocked from datacentre IPs |
| Australia | `https://abr.business.gov.au/json/MatchingNames.aspx?name=Telstra` | 200 but `{"Message":"The GUID entered is not recognised as a Registered Party","Names":[]}` — **free GUID registration required**. `abr.business.gov.au/ABN/View?abn=` returns HTML (scrape-only) |
| New Zealand | `https://api.business.govt.nz/services/v4/companies?search-term=Xero` | **404** — needs registered API key |
| Czech (old path) | `csu.gov.cz/docs/.../res_data.zip` | 404 as the prompt warned; also `ares.gov.cz/ekonomicke-subjekty/rest/...` (without `-v-be`) → 404/405. **Correct base is `/ekonomicke-subjekty-v-be/rest/`** |
| Estonia live search | `https://ariregister.rik.ee/eng/api` | 500 |

## Consequences for implementation

1. **Live-searchable now, no key: NO, FI, CZ, DK(mirror), SG(noisy), FR(done), GB(done), IN(done).**
   That is a realistic Wave 1 for THIS app: Norway, Finland, Czech Republic — all three official
   government endpoints, keyless, name-searchable, and Norway + Finland even publish officer roles.
2. **Number-only lookup (no name search): Canada, Brazil.** Usable as verification adapters when the
   user already has a corporation number / CNPJ, not as name-search adapters.
3. **Registration required: Australia (GUID), Japan (NTA app id), New Zealand (API key), Brazil official.**
   Cannot be built until the user obtains credentials.
4. **Blocked/bulk-only: Estonia, Latvia, Sweden, Netherlands, Belgium, Spain.** These are CSV/ZIP dumps.
   Ingesting them requires a persistent VM + Postgres, NOT this Autoscale web app
   (512 MiB RAM, 180 s request cap — a 34 MB CSV per lookup is not viable, and the 91 GB target is far
   beyond the app's storage model).
5. Sweden is the prompt's "zero-caveat" Wave 1 choice, but it is **bulk-only** — so it cannot be the
   first adapter in this app. Norway/Finland/Czech replace it as the true first wave here.

## Norway municipality filter — correction found during UI testing (02 Aug 2026)

The first live UI lookup (`Equinor ASA` / `Stavanger`) failed with
`Norway registry search failed: HTTP 400`. Cause: `kommune` is not a valid query
parameter. The API is explicit about it:

```
{"status":400,"feilmelding":"Feilaktig forespørsel",
 "valideringsfeil":[{"feilmelding":"'kommune' er ikke et støttet parameter",
 "parametere":["navn","size","kommune"]}]}
```

Probed alternatives against `?navn=Equinor&size=3` — all HTTP 200:

| Parameter | Total hits |
|---|---|
| `kommunenummer=1103` | 84 (numeric municipality code) |
| `forretningsadresse.kommune=STAVANGER` | 82 |
| `forretningsadresse.poststed=STAVANGER` | 82 |
| `postadresse.poststed=STAVANGER` | 66 |

Chosen: `forretningsadresse.kommune` for free-text city input (business address is
the correct one to filter on), falling back to `kommunenummer` when the input is
numeric. This is exactly the class of bug that only a live UI test surfaces — the
adapter unit tests mapped payloads correctly and never built the query string.
