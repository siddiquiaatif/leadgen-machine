# GLEIF suffix-stripped retry — measured evidence

Probe run 2026-08-08, `probe-gleif.mts`, live GLEIF API.

## Root cause

GLEIF's `filter[entity.legalName]` is effectively exact. A stored lead name
often carries the legal form the company had **when it was first captured**.
Ather converted from "Private Limited" to "Limited" at its 2025 IPO, so:

| Query | GLEIF outcome |
|---|---|
| `Ather Energy Private Limited` | `no_lei` (before fix) |
| `Ather Energy` | resolved immediately |

The base name is stable; only the legal form drifts. Stripping the suffix
recovers the match without guessing at renames.

## After the fix

`Ather Energy Private Limited` → **resolved**
- legalName `ATHER ENERGY LIMITED`
- LEI `335800SZ7EUDQVUICH52`
- registeredAs (CIN) `L40100KA2013PLC093769`
- explanation states it matched on "Ather Energy" after setting the legal form aside

The CIN matches the one hand-verified during the earlier boAt/Ather research,
so the officer chain can now run for this lead.

## Strip behaviour (unit-checked)

| Input | Output |
|---|---|
| `Ather Energy Private Limited` | `Ather Energy` |
| `Zomato Limited` | `Zomato` |
| `Tata Consultancy Services Limited` | `Tata Consultancy Services` |
| `Acme, Inc.` | `Acme, Inc` |
| `Nykaa` | undefined (nothing stripped) |
| `Limitless Ventures` | undefined (no false "Limited" match) |

`Limitless` proves the word-boundary guard works — a substring match would
have mangled it.

## Known limitation, not a regression

`Zomato Limited` returns **ambiguous**: 4 entities, no clear winner. This is
correct and deliberate — the company renamed to **Eternal Limited**, so no
GLEIF record carries "Zomato" as its legal name any more. Suffix stripping
cannot fix a *rename*; only the ambiguity shortlist or the harvested-CIN
fallback can. Zomato is covered by the CIN fallback (validated earlier:
CIN `L93030DL2010PLC198141` → 8 filed officers), so it still resolves —
just by the other route.

Retry is applied only on `no_lei`, never on `ambiguous`: stripping widens the
search, so it could only make a crowded result set worse.
