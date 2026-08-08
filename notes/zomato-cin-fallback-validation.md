# Zomato: GLEIF name miss rescued by harvested CIN

Measured 2026-08-08 against live sources.

## The defect the user reported

Extracting "Zomato Limited" produced no phones and no emails. Every person came from
`en.wikipedia.org/wiki/Zomato`, and the row header showed `0013-0389` as a phone — an
ISSN scraped from a Wikipedia citation.

## Root causes found (four, compounding)

1. **Cross-host corporate move.** `www.zomato.com/investor-relations` 301-redirects to
   `www.eternal.com`. The company renamed to Eternal Limited in 2025. Retrieval treated
   only `zomato.com` as first-party, so the corporate host holding the real contacts was
   never fetched.
2. **GLEIF is name-keyed.** `resolveViaGleif("Zomato Limited", country=IN)` returns
   **no record**, because the register now holds the entity under Eternal Limited.
   Confirmed by direct probe.
3. **Wikipedia citation artefacts passed the phone guard.** Four strings harvested as
   phones were all positional false positives: `75219105` (an `articleshow/` URL id),
   `0013-0389` (an ISSN following its label), `77553-2017-05-24` and `355909-2022-12-10`
   (news slugs ending id-date).
4. **Low-value 200 pages.** `www.zomato.com/contact` returns HTTP 200 with 901 chars and
   no contact data at all — it passes the size guard while carrying nothing.

## The CIN fallback, validated

Zomato's CIN `L93030DL2010PLC198141` is printed on its own investor pages. Because a CIN
is the register's primary key, it needs no name agreement:

```
name path  : gleif by name -> no record
CIN path   : source "MCA filing (via Tofler)", legalForm Public, 9 officers
```

Officers returned (name | designation | DIN | tenure):

| Name | Designation | DIN | Tenure |
|---|---|---|---|
| Deepinder Goyal | Managing Director | 02613583 | 17 years |
| Deepinder Goyal | CEO | — | 5 years |
| Akshant Goyal | CFO | — | 6 years |
| Sanjeev Bikhchandani | Nominee Director | 00065640 | 8 years |
| Kaushik Dutta | Director | 03328890 | 5 years |
| Sutapa Banerjee | Director | 02844650 | 5 years |
| Namita Gupta | Director | 07337772 | 5 years |
| Sandhya Sethia | Company Secretary | — | 8 years |

Note this **corrects the UI's previous claim**: the row header said Deepinder Goyal was
"Chief Technology Officer". Filing data records him as Managing Director and CEO.

`identityFromCin` deliberately returns a thinner block than the GLEIF path — no LEI, no
corroboration level, and `source` names the filing mirror rather than the global
register — because that is all this path actually establishes.
