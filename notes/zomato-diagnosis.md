# Zomato Limited extraction failure — diagnosis (08 Aug 2026)

## What the app produced (lead 870005, extracted 2026-08-08 15:19:43)
- website stored: `https://zomato.com`
- people: Deepinder Goyal (CEO & MD), Pankaj Chaddah — BOTH `evidence: "model"`, both sourced
  `https://en.wikipedia.org/wiki/Zomato`
- companyEmails: `[]`
- companyPhones: one entry `0013-0389`, status `risky`, source Wikipedia
- No registry block, no filed officers

`0013-0389` is not a phone number. It is almost certainly a fragment of a Wikipedia
reference/ISSN-style string. It reached the UI as "risky" rather than being rejected.

## Root cause: the company renamed and the corporate site moved
Zomato Limited renamed to **Eternal Limited**. Corporate content now lives on
`eternal.com`, not `zomato.com`. Measured redirects (direct curl, UA spoofed):

| URL | Status | Redirect target |
|---|---|---|
| `https://www.zomato.com/contact` | 200 | — (consumer support form, 901 bytes via Jina) |
| `https://www.zomato.com/contact-us` | 302 | `https://www.zomato.com/pt/contact-us` (Portuguese locale!) |
| `https://www.zomato.com/about` | 301 | `http://www.zomato.com/who-we-are` |
| `https://www.zomato.com/investor-relations` | 301 | **`https://www.eternal.com/investor-relations`** |

So every corporate path we guess either 301/302s off-host or lands on a consumer page.
`/contact` returns 200 but is only 901 bytes of markdown — a support form with zero
emails and zero phones. Under the 400-char guard it passes as "useful" while carrying
nothing.

## What was actually available (eternal.com/investor-relations, 2,360 bytes via Jina)
All verified by line context in the fetched markdown:

- `shareholders@eternal.com` — line 40, "Reach out to us by emailing at ..."
- `+91 124 426 8565` — lines 56, 68, 86 (repeated; corporate/registrar contact)
- `+91 11 40592373` — lines 56, 68, 86 (paired with the above)
- `+91 11 49411000` — line 76
- **CIN `L93030DL2010PLC198141`** — line 82

Note the IR page also contains epoch artefacts (`1743054624`, `1743575398`, `1749210333`,
`06381821743054462`) — same class of noise as the boAt IR page, so the timestamp guards
matter here too.

## Why no registry data
GLEIF was queried for `Zomato Limited`; the stored extract has no registry block, so it
returned nothing usable under the old name. The CIN is discoverable from the eternal.com
IR page by regex, which would have chained into the Tofler officer pass — but we never
fetched that page.

(GLEIF API probe returned non-JSON in this shell run, so the "renamed entity" hypothesis
for GLEIF specifically is UNVERIFIED. Retry needed before asserting it.)

## Defects to fix
1. **Cross-host redirects are not followed into discovery.** A 301 from a corporate path to
   another domain is a strong signal that the corporate site moved. We should follow it and
   treat the target host as an additional first-party host.
2. **Locale redirect pollution.** `/contact-us` → `/pt/contact-us` means we fetch a
   Portuguese page. Should prefer/force the canonical or `en` locale.
3. **A 200 page with zero contacts and zero officers is not "useful."** The 400-char guard
   passes a 901-byte support form. Consider a contact-density check rather than length alone.
4. **`0013-0389` should never have been surfaced.** Wikipedia-derived reference fragments
   need rejecting; also low-value: no phone should be accepted from Wikipedia at all.
5. **Officers came only from Wikipedia with `evidence: "model"`.** Pankaj Chaddah left
   Zomato in 2018 — presenting him as a founder without a cessation-aware source is exactly
   the currency problem the registry tier exists to solve.
