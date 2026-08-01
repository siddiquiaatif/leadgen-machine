# Registry Manifest — 19 Official Company Registers

This manifest records, for every register in the programme, the licence it is published
under, whether that licence permits outbound marketing, and whether it can be queried
from this application at all. It is generated from `server/registry/provenance.ts`,
which is the single source of truth enforced at runtime by `requireProvenance()`.

Two numbers matter and they are not the same number. The registers publish roughly
**103.5 million** entity records in total. The subset that clears the licence gate is
roughly **52.0 million** — and that figure needs two qualifications before anyone
quotes it.

First, it includes the two `partial` registers, Denmark (2.2M) and Norway (1.2M), which
are usable only record-by-record after their suppression flags are honoured. Excluding
them leaves about **48.6 million** from unambiguously `ok` registers. Second, the Dutch
portion (2.6M) is so heavily anonymised — no company name, no full address — that it is
legally clean but of little commercial use, which is why it is tagged `low_utility`.

Quoting 103.5M as addressable market would be misleading, which is why both the total
and the gated subset are reported everywhere the counts appear.

## Marketing status

`ok` means a named licence permits commercial reuse and the register imposes no
marketing carve-out. `prohibited` and `unclear` both fail closed at
`isMarketable()` — ambiguity is treated as refusal, not as permission.

`partial` is the one nuanced case: the licence permits outbound, but the register
publishes a per-record suppression flag that must be checked first. So `isMarketable()`
returns false for Denmark and Norway at *registry* level, while
`isRecordMarketable(j, suppressed)` admits an individual record from them once it is
confirmed unflagged. Any path that builds a prospect list must use the per-record form.

| Jur | Register | Licence | Marketing | Entities | Basis |
|---|---|---|---|---|---|
| BR | Receita Federal — CNPJ | CC BY | ok | 25.2M | cumulative |
| FR | INSEE Sirene / RNE | Licence Ouverte v2.0 | prohibited | 25.0M | cumulative |
| AU | ASIC / ABR | CC BY 3.0 AU | unclear | 11.7M | cumulative |
| CZ | ARES (CZSO) | CC BY 4.0 | ok | 8.1M | cumulative |
| JP | NTA Corporate Number | Japan Public Data 1.0 | ok | 8.0M | cumulative |
| GB | Companies House | OGL v3.0 | unclear | 5.5M | cumulative |
| ES | Registro Mercantil | ODbL 1.0 | unclear | 3.3M | active |
| IN | MCA | GODL-India | unclear | 3.1M | cumulative |
| NL | KVK Handelsregister | CC BY 4.0 | ok (low utility) | 2.6M | active |
| DK | CVR | CC BY 4.0 | partial | 2.2M | cumulative |
| CA | Corporations Canada | OGL-Canada | ok | 1.6M | cumulative |
| SG | ACRA via data.gov.sg | SG Open Data v1.0 | ok | 1.5M | cumulative |
| SE | Bolagsverket | CC0 1.0 | ok | 1.2M | active |
| NO | Brønnøysundregistrene | NLOD 2.0 | partial | 1.2M | cumulative |
| BE | CBE / KBO | CBE Open Data | prohibited | 1.2M | active |
| NZ | Companies Office | Bulk Data Agreement | prohibited | 745K | cumulative |
| FI | PRH / YTJ | CC BY 4.0 | prohibited | 702K | active |
| LV | Uzņēmumu reģistrs | CC0 1.0 | ok | 428K | cumulative |
| EE | e-Äriregister (RIK) | CC BY 4.0 | prohibited | 350K | active |

Note the pattern worth internalising: **a permissive dataset licence does not imply
permission to market.** Finland publishes under CC BY 4.0 yet PRH's own terms bar use
of the business information service for direct marketing. France, Belgium, Estonia and
New Zealand are the same shape. The licence governs the *data*; the register's terms
govern the *use*.

Two registers support per-record suppression that must be honoured regardless of the
registry-level verdict: Denmark's *Reklamebeskyttelse* advertising protection and
France's opposition register. A record carrying such a flag is blocked by
`isRecordMarketable()` even where the registry itself is `ok`.

## What can actually be queried here

This application answers one company at a time inside a 180-second request on a
512 MiB container. That constraint, not licence, is what determines whether a register
can back a live lookup.

| Access mode | Registers | Meaning |
|---|---|---|
| `live_name_search` | IN, GB, FR, **NO**, **FI**, **CZ** | Adapter shipped; searchable by name now |
| `live_number_only` | BR, CA | Keyless lookup works, but only by registration number |
| `bulk_only` | SE, NL, DK, SG, LV, EE | Published as downloads only; needs a warehouse, not a request |
| `credentials_required` | AU, JP, NZ, BE | Free registration needed before any query |
| `blocked` | ES | WAF rejects datacentre IPs outright |

Every non-`live_name_search` entry carries an `accessNote` in the source recording the
exact probe result, and a test asserts that note exists. The findings behind them are
in `docs/registry-probe-results-2026-08-02.md`.

### Verified during this build (2026-08-02, from this sandbox)

- **Norway** — name search plus a separate `/roller` endpoint returning real role data
  (`DAGL`, "Daglig leder"). Officer personal identifiers need Maskinporten, so only
  openly published roles are taken.
- **Finland** — PRH v3 returned 988 hits for "Nokia" with full name history including
  end dates. No officers are published at all.
- **Czech Republic** — the path in the original brief 404s. The working base is
  `/ekonomicke-subjekty-v-be/rest/`, returning IČO, address, legal form and VAT.
- **Sweden** — CC0 1.0 and the cleanest licence in the programme, but download-only.
  It cannot be a live adapter here despite being the most legally attractive source.

## Field coverage

Only Brazil, France, the UK, Denmark, Canada, Sweden, Norway, New Zealand and Estonia
publish officer data. Finland, the Czech Republic, India, Australia, Japan, the
Netherlands, Singapore and Belgium publish none, so no decision-maker can be
registry-sourced for those jurisdictions and the UI says so rather than inferring one.

No register in the programme publishes officer email addresses or phone numbers. India
publishes a company-filed inbox, which is a real filed address but not a named person's
mailbox, and it is labelled as such.
