# Registry & officer data actually imported — status as at 02 Aug 2026

Counted from the live `company_entities` and `company_officers` tables.
Every row below was fetched from a real government register during yesterday's
(01 Aug) verification runs. Nothing here is seeded or mocked.

## Headline

- **24 verified company records** cached across **5 jurisdictions**
- **97 officer records**, all from **2 jurisdictions** (UK and Norway)
- **19 of 24 companies have zero officers** — because their register does not
  publish director names, not because the import failed

## Company records by jurisdiction

| Jurisdiction | Register | Companies | Officers imported | Officers published by register? |
|---|---|---|---|---|
| GB — United Kingdom | Companies House | 2 | 53 | Yes |
| NO — Norway | Brønnøysundregistrene (Enhetsregisteret) | 5 | 44 | Yes |
| IN — India | MCA Company Master Data via data.gov.in | 11 | 0 | No — no director names in the dataset |
| CZ — Czech Republic | ARES (Ministry of Finance) | 5 | 0 | No — keyless endpoint omits officers |
| FI — Finland | PRH / BIS v3 | 1 | 0 | No — keyless endpoint omits officers |
| **Total** | | **24** | **97** | |

## Officer records in detail

| Jurisdiction | Officers | Current | Resigned | Corporate officers | Ranked as decision-makers | Have a role title |
|---|---|---|---|---|---|---|
| GB (Companies House) | 53 | 23 | 30 | 0 | 46 | 53 |
| NO (Brønnøysund) | 44 | 44 | 0 | 3 | 44 | 44 |
| **Total** | **97** | **67** | **30** | **3** | **90** | **97** |

The UK figure is the only one carrying resignations, because Companies House
publishes officer history; the resigned 30 are retained deliberately so the
decision-maker picker can exclude them rather than guess.

## Per-company officer counts

| Jurisdiction | Company | Registry number | Officers |
|---|---|---|---|
| GB | MONZO BANK LIMITED | 09446231 | 30 (9 current) |
| GB | MONZO BANK HOLDING GROUP LIMITED | 14785367 | 23 (14 current) |
| NO | EQUINOR PENSJON | 959733600 | 22 (all current) |
| NO | EQUINOR ASA | 923609016 | 15 (all current) |
| NO | EQUINOR STORBAND | 983908179 | 7 (all current) |
| NO | EQUINOR TEATERFORENING | 985418624 | 0 |
| NO | EQUINOR TOASTMASTERS | 932699141 | 0 |
| IN | 11 companies (AKG Exim, Satyawati Packaging, BGS Hygiene, HW Wellness, Kohler India, M&S Reliance India, Paragon Poly Films, Infra Fine Foods, Clear Polyplast, Balaji Wafers, Mapro Foods) | various CINs | 0 each |
| CZ | 5 companies (Škoda Auto a.s. + 4 related entities) | various IČO | 0 each |
| FI | Nokia Oyj | 0112038-9 | 0 |

## What this means

- Officer coverage is **strong where the register publishes officers** (UK, Norway)
  and **structurally zero elsewhere**. The two Equinor entities with 0 officers are
  small associations whose /roller response carried no listed roles.
- India contributes the most companies (11) but no officers at all, so Indian
  lookups return "decision-maker: NONE ESTABLISHED". That is the register's
  limitation, correctly surfaced rather than filled with a guess.
- India is the only jurisdiction supplying a **registered email** (all 11 have one).
  UK, Norway, Czechia and Finland publish none.

## Adapters wired vs jurisdictions declared

Six adapters are live in code: **IN, GB, FR, NO, FI, CZ**. France is implemented
but has produced no cached records yet — it has not been exercised with a real
lookup. The wider provenance table declares 19 jurisdictions in total; the
remaining 13 are documented as bulk-only or credential-blocked and are not
queryable live.
