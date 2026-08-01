# Wave 1 live UI test — Norway, Finland, Czech Republic (02 Aug 2026)

Tested through the actual Registry Lookup page in a browser, authenticated as the owner.

## Norway — PASS (after one bug fix)

Query: `Equinor ASA` / `Stavanger`, register auto-detected.

First attempt FAILED: `Norway registry search failed: HTTP 400` — the adapter sent an
unsupported `kommune` parameter. Fixed to `forretningsadresse.kommune` (see
registry-probe-results doc). Second attempt returned a full verified record:

| Field | Value returned |
|---|---|
| Legal name | EQUINOR ASA |
| Org number | 923609016 |
| Match score | 100 |
| Status | active — "No bankruptcy, liquidation or deletion flag set" |
| Incorporated | 1972-09-18 |
| Registered office | Forusbeen 50 4035 STAVANGER |
| Activity codes | NACE 06.100, 06.200, 19.200 (verbatim Norwegian descriptions) |
| Employees | 21,393 employees (filed) — exact count, not a band |
| VAT | NO923609016MVA |

**Former-name chain worked** — 4 historical names with from/to timestamps:
Den norske stats oljeselskap a.s → STATOIL ASA → STATOILHYDRO ASA → STATOIL ASA → (current).
This is the feature that lets a stale CSV name still match.

**Officers worked via `/roller`:** decision-maker Anders Opedal, role "Daglig leder"
(managing director), plus 5 current board members with verbatim Norwegian roles
(Styrets leder / Styremedlem). Marked "Current appointment on the official register;
resigned officers are excluded."

**Outbound-use panel rendered as designed:** badge MARKETABLE, licence linked to
NLOD 2.0 with the caveat text ("officer personal identifiers require Maskinporten
authorisation… sole proprietorships may be marketing-restricted"), and the attribution
line "Source: Brønnøysundregistrene, Enhetsregisteret (Norway), NLOD 2.0."

**Honest negatives shown, not hidden:** paid-up capital, revenue and registered email
all rendered as NOT PUBLISHED with a per-field reason, plus a "what this register does
not publish" block. A staleness warning correctly appeared because the Brreg entity
payload carries no as-of date.

## Finland — PASS, and the marketing gate fired correctly

Query: `Nokia Oyj` / `Espoo`, register auto-detected.

| Field | Value returned |
|---|---|
| Legal name | Nokia Oyj |
| Business ID | 0112038-9 |
| Match score | 100 |
| Status | Registered (status=2) |
| Incorporated | 1896-12-19 |
| Registered office | Karakaari 7, 02610, ESPOO |
| Activity code | TOIMI4 70100 — Activities of head offices |
| Register as-of | 2026-06-08 |

**The most important result of this whole build:** the outbound-use badge reads
**DO NOT MARKET**, with the explanation "PRH's open-data terms bar use of the business
information service for direct marketing, notwithstanding the CC BY licence on the
dataset itself. Verification and enrichment only."

This is the `marketable()` gate doing exactly what it was built for. A naive
implementation would look at the CC BY 4.0 licence, conclude "open licence, therefore
free to market", and expose the user to a Finnish regulator. The licence and the
permitted *use* are two different questions, and the model keeps them apart. The licence
chip still renders CC BY 4.0 with attribution "Finnish Patent and Registration Office
(PRH) / YTJ, CC BY 4.0" — correct, because attribution is still owed for verification use.

**Officers: NONE ESTABLISHED**, with the reason stated plainly — "The Finnish PRH open
data publishes no officer or director names at all, so no decision-maker can be
registry-sourced." No invented contact, no LinkedIn-scraped guess.

**Former names: 14 returned**, including `Oy Nokia Ab (1966-06-10 → 1997-08-31)`.
Note a data-quality artefact worth knowing: PRH returns many parallel/auxiliary trade
names with no end date, which render as "→ present" (Nokia Networks, Vertu, etc.).
These are genuine parallel trade names in the source, not a mapping bug — but they mean
Finnish "former names" are noisier than Norway's clean sequential chain.

**Staleness surfaced:** "This record is about 1 months old (2026-06-08)." (Minor copy
nit: "1 months" should be "1 month".)

## Czech Republic — ARES (live UI)

Query: `ŠKODA AUTO a.s.` / `Mladá Boleslav` (register auto-detected)

Result: **MATCH 100**, Škoda Auto a.s., IČO 00177041, as of 2026-07-31.

- Outbound use: **MARKETABLE** — "CC BY 4.0 permits commercial reuse with attribution; no marketing carve-out."
- Licence chip: CC BY 4.0; attribution "Source: ARES, Ministry of Finance of the Czech Republic, CC BY 4.0."
- Incorporated 1990-11-20; office `tř. Václava Klementa 869, Mladá Boleslav II, 29301 Mladá Boleslav`;
  region `Mladá Boleslav, Středočeský kraj`; postcode 29301.
- NACE codes: 29100, 45200, 471, 47740, 69200, 702.
- **VAT returned: CZ00177041** — only one of the three new registers publishing VAT.
- Officers: NONE ESTABLISHED, correctly explained (ARES economic-subjects publishes no
  officer names; they sit in the separate court register).

### Defects found during this test

1. **Country detection missed Czech cities.** `Mladá Boleslav` fell through to
   "COUNTRY NOT ESTABLISHED", and that message still named only India/UK/France.
   Fixed: added ~25 Czech city/region hints, and the message is now generated from the
   adapter table so it can never drift as registers are added.
2. **STATUS row leaked the raw ARES payload** — a 16-key dump
   (`stavZdrojeRos=AKTIVNI, ... stavZdrojeSd=ZANIKLY, ...`). Unreadable, and it mixes
   ACTIVE with ZANIKLY (expired) sub-source states so it reads as self-contradictory.
   Needs mapping to a plain status string. **Still open.**

### Czech status fix verified in UI (re-run 2026-08-02)

STATUS now reads:
`Active (register of economic subjects, commercial register, statistical register, trade register, VAT register)`

No `stavZdroje*` keys, no ZANIKLY next to an active headline. Three regression tests
pin this in `server/registryProvenance.test.ts`. Full suite: 390 passed.
