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

## India — MCA (live UI, verifies snapshot + no-director honesty)

Query: `Kohler India Corporation Private Limited` / `Delhi` (auto-detected IN).
Result: MATCH 100, CIN U31101DL1999PTC330570.

All three honesty behaviours render correctly:
1. **Staleness warning:** "This record is from a register snapshot about 5 years old
   (2021-03-31). Details may have changed since." Plus cache disclosure: "Served from our
   stored copy of the register, fetched 8/1/2026, 9:39:43 PM. Use RE-CHECK for a live call."
2. **No-director notice:** DECISION-MAKER = NONE ESTABLISHED — "The Indian company master
   data published by MCA contains no director names, so no decision-maker can be
   registry-verified here."
3. **Marketing gate fires:** OUTBOUND USE = **DO NOT MARKET** — "GODL-India permits
   commercial reuse, but MCA publishes registered email addresses without consent to
   marketing, and India's DPDP Act 2023 constrains use of personal contact data."
   Note this is the correct outcome even though a registered email IS present
   (infoindia@kohler.com) — presence of an address does not imply permission to mail it.

Registered email is additionally qualified: "Filed with the register by the company
itself. It is a company inbox, not a named person's mailbox."

Fields correctly marked NOT PUBLISHED for India: postcode, employee band, revenue, VAT.

## Lead detail — email evidence chip wording

Page checked live: `/leads/270010` (Becton Dickinson India Pvt Ltd), 14 web-found emails and
15 phones rendered with per-item source attribution ("Official Website", "MCA/ZaubaCorp
Records", "bdbiosciences.com - India Contact", …).

Code path confirmed in `client/src/pages/LeadDetailPage.tsx`: emails render through
`EmailEvidenceChip` only (line 227) and phones through `StatusChip` only (line 254). The word
"Verified" cannot appear on an email chip — `EmailEvidenceChip` emits exactly one of five
labels, none of which claims verification without proof:

| Chip label | Condition | Claim made |
| --- | --- | --- |
| Send confirmed | `grade = confirmed_deliverable` (real delivered send) | Actual send proof |
| Bounced | hard bounce via Resend webhook, or suppressed | Actual send proof |
| Mailbox confirmed | receiving server confirmed the mailbox | SMTP RCPT proof |
| Domain OK | DNS/MX only | Tooltip: "the domain accepts mail, but this mailbox itself was not confirmed" |
| Catch-all | domain accepts everything | Tooltip: "nothing specific can be proven about this one" |
| Invalid | syntax/domain failure | Negative claim only |

Role addresses additionally carry a `shared inbox` marker ("deliverable, but not a
decision-maker's own address") and suppressed addresses print "Suppressed — sending to this
address is blocked". The residual `StatusChip` "Verified"/"Risky" wording applies to phone
numbers, where the claim is numbering-plan validity rather than reachability.

Conclusion: the honest-wording requirement holds — no email is labelled Verified on DNS
evidence alone.

## Analytics — Email Deliverability panel reconciliation

Panel read live at `/analytics`:

| Panel tile | Value shown | Store query | DB value |
| --- | --- | --- | --- |
| Proven Deliverable | 0 | `sendGrade = 'confirmed_deliverable'` | 0 |
| Proven Invalid | 0 | `sendGrade = 'confirmed_invalid'` | 0 |
| Suppressed | 0 | `suppressed = 1` | 0 |
| Domain Checked Only | 7 | `sendGrade IS NULL` | 7 |

Direct check: `SELECT COUNT(*) total, COUNT(sendGrade) graded, SUM(suppressed), SUM(sendGrade IS NULL)`
on `email_deliverability` returns `total=7 graded=0 suppressed=0 assessedOnly=7`, which matches
the panel exactly. The four tiles partition the table (0 + 0 + 7 = 7 rows, suppression being an
overlay flag rather than a fifth bucket).

The panel's explanatory copy is also accurate for this environment: "Mailbox-level SMTP probing
is blocked on this host, so an address starts as 'domain checked only' and is upgraded to proven
once a delivery or bounce comes back from your actual outreach." With one outreach email sent so
far and no Resend webhook event yet recorded, zero proven rows is the expected state — not a
missing-data bug.
