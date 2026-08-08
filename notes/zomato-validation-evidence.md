# Zomato retrieval validation — measured evidence

Live run, 08 Aug 2026, elapsed 14.9s, no LLM involved.

## Corporate host move (the root cause)

`https://www.zomato.com/investor-relations` → **HTTP 301** →
`https://www.eternal.com/investor-relations`

Zomato Limited renamed to **Eternal Limited** in 2025 and moved its corporate site to a
different registrable domain. The lead's stored website is `zomato.com`, so every
first-party path was joined to the consumer host, which serves an app-download shell.

Detected shape: `{from, to, origin: "https://www.eternal.com", domain: "eternal.com", status: 301}`

## Pages retrieved after following the move

| Path | Chars |
|---|---|
| `/investor-relations` | 7,390 |
| `/contact-us` | 2,182 |
| `/about` | 2,177 |
| `/investor-relations/corporate-governance` | 2,211 |

## Harvested contacts (deterministic, no LLM)

Emails: `shareholders@eternal.com`, `companysecretary@eternal.com`, `cfo@eternal.com`,
`info@eternal.com`, and `delhi@in.mpms.mufg.com` — correctly flagged **external**
(MUFG Intime is the share registrar, not Eternal).

Phones: `+91 124 426 8565`, `+91 11 40592373`, `+91 11 49411000`

Registry ID: `CIN L93030DL2010PLC198141`

Before these fixes the same lead produced "No phone passed validation" and "No address
found", with all people sourced from Wikipedia.

## Wikipedia phone false positives (now rejected)

Four strings previously harvested as phone numbers from the Wikipedia page, all of them
digits embedded in URLs or citation identifiers: `75219105`, `0013-0389` (an ISSN,
visible in the screenshot under the lead's contact field), `1705399424`, and similar.
The screenshot the user supplied showed `0013-0389` rendered as a contact value.

## Defect found during validation

The harvester emits identifiers label-inline (`CIN L930...`), not as `{kind, value}`.
The fallback validated the raw string, so every candidate failed the CIN shape check on
the `CIN ` prefix and the fallback never fired. Fixed by stripping the label first.

## After the prefix fix — filed officers resolve

`CIN L93030DL2010PLC198141` → Tofler `status=ok`, **9 filed officers**, total run 11.1s:

| Name | Designation | DIN |
|---|---|---|
| Deepinder Goyal | Managing Director | 02613583 |
| Deepinder Goyal | CEO | — |
| Akshant Goyal | CFO | — |
| Sandhya Sethia | Company Secretary | — |
| Sanjeev Bikhchandani | Nominee Director | 00065640 |
| Sutapa Banerjee | Director | 02844650 |
| Kaushik Dutta | Director | 03328890 |
| Namita Gupta | Director | 07337772 |
| Aparna Popat Ved | Director | 08661466 |

Note the screenshot showed **"Deepinder Goyal — Chief Technology Officer"**, which is
wrong: he is MD and CEO. That title came from a model reading a Wikipedia page. The
filed record carries the statutory designation instead.

Also note the filing lists **Pankaj Chaddah nowhere** — he left Zomato in 2018. The old
output showed him as "Founder & current". A statutory register records departures; a
Wikipedia history section does not, which is the whole reason the filed tier exists.
