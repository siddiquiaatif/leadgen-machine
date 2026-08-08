# Re-extract bulk action — design note

## Why a second staleness predicate

`needsProfileRefresh` (existing) detects extracts predating the **profile block**
— blank Industry/Location/Size columns.

`needsRegistryRefresh` (new) detects extracts predating the **registry pipeline**
— the deterministic layer added over this session:

- sitemap page discovery (reaches `/investor-relations`, `/board-of-directors`)
- cross-host corporate redirect following (zomato.com → eternal.com)
- GLEIF identity pass (LEI → CIN)
- MCA-filing officers via Tofler (DIN, designation, tenure)
- full-text contact harvest (not head+tail truncated)
- URL/citation phone guard, dotted-phone recall, soft-404 + contact-signal triage

Marker key: `registry`. Written on **every** current-pipeline extract, including
ones where no register had a record. So absence dates the extract rather than
describing the company.

## Thinness gate

Stale = predates registry block AND (`totals.phones === 0` OR `totals.emails === 0`
OR `totals.people === 0`).

Reads `totals`, not the display arrays — arrays are capped at `SUMMARY_LIMIT = 2`.

Rationale: an old extract already carrying a full contact set gains little from a
~40s re-run. An extract carrying the registry block is never stale — if it came
back empty, nothing was publishable.

## Ground truth for validation (measured live this session)

Zomato Limited / renamed **Eternal Limited**, CIN `L93030DL2010PLC198141`:
- corporate site moved to eternal.com; zomato.com 301s corporate paths
- `/contact-us` 302s to a Portuguese page; `/contact` is a 901-byte support shell
- old extract: 2 Wikipedia founders, 0 phones, 0 emails; `0013-0389` was a
  citation fragment mis-read as a phone
- via CIN fallback → Tofler: 11 filed officers with DIN + designation + tenure

boAt / Imagine Marketing Limited, CIN `U52300MH2013PLC249758`,
LEI `254900MSGKZJLRYIE608`, GSTIN `27AADCI3821M1ZF` — 10 filed officers.

Nykaa / FSN E-Commerce Ventures — 13 filed officers, 3.1s.
