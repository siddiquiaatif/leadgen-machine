# How does Zauba Corp source its data?

Researched 02 Aug 2026 from Zauba Corp's own FAQ and Terms, MCA's published
access channels, and OpenCorporates' register assessment for India.

## What Zauba themselves say

Their FAQ is deliberately vague but revealing. Verbatim:

> "Zauba Corp provides details of all Limited companies and their directors.
> **We use publicly available data sources and/or API's to extract company data**
> and group it together in a logical way."

> "The information on Zauba Corp is all a matter of public record, and is sourced
> from the **official registers, and from published government data**. We aim to
> be an accurate copy of this and other records."

Note the phrasing: "extract", "and/or APIs", "aim to be an accurate copy". This is
the language of a scraping-plus-aggregation operation, not a licensed data feed.
Nowhere do they name a commercial agreement with MCA, because there isn't a
public bulk-licence product to name.

## The four channels MCA actually exposes

| Channel | Contains | Access | Officers? |
|---|---|---|---|
| **View Company/LLP Master Data** (V3 portal) | CIN, status, incorporation, registered office, capital, email, **directors, signatories, charges** | Free, **no login**, but **CAPTCHA-gated**, one company at a time | **Yes** |
| **View Director Master Data** (by DIN) | Director status, all companies the person is attached to | Free, CAPTCHA-gated, per-DIN | Yes |
| **View Public Documents** | Filed financials, annual returns, PDFs | **Paid fee**, per document, login required | Yes (in filings) |
| **data.gov.in Company Master Data** — what we use | CIN, name, status, class, capital, registered office, **filed email** | Free API key, machine-readable | **No** |

This is the crux. The MCA portal *does* publish directors for free. The
machine-readable open-data catalogue does *not*. Zauba works the portal;
we work the catalogue.

## So how do they get 2M+ companies with directors?

By industrial-scale scraping of the CAPTCHA-gated V3 portal, then storing the
result and selling reports on top. Corroborating evidence:

- **Their own Terms forbid exactly what they do to MCA.** They prohibit any
  "scraper, robot, bot, spider, data mining" tool against zaubacorp.com, and
  restrict content to "personal and non-commercial use". A company whose supply
  chain was a clean licensed feed would not need to be so defensive about its own
  copy.
- **They claim the data as property**: "The Content is the exclusive property of
  Zauba Corp or its licensors, protected by copyright." That is a claim over the
  *compilation*, not the underlying facts.
- **OpenCorporates scores India 0/30 on Licensing and 0/20 on "Data Freely
  Available"**, while giving 20/20 for "Freely Searchable" and only 5/10 for
  Directors. Translation: you may look, you may not take. Anyone holding bulk
  Indian director data acquired it outside a licence.
- **Zauba's origin was customs data.** "Zauba" began by publishing Indian import/
  export shipment records — the same playbook of scraping a government
  disclosure system and repackaging it. Zauba Corp was the corporate-registry
  sequel.
- They also **charge for company reports** (non-refundable, contact them above
  20 reports), i.e. they monetise a compilation of free public records.

## Why we cannot simply copy their approach

Three hard blockers, in order of severity:

1. **The CAPTCHA is the licence boundary.** MCA put a human-verification gate on
   the director-bearing endpoint. Programmatically defeating it is
   circumvention of an access control — not merely a ToS breach. Our
   `provenance.ts` model exists precisely to record lawful basis per field; a
   scraped director name has no lawful basis to record.
2. **GODL-India covers the open-data catalogue, not the portal.** Our Indian
   records are defensible today *because* they come from data.gov.in under
   GODL-India, which permits reuse. That permission does not extend to the V3
   portal.
3. **DPDP Act 2023 applies to director personal data.** A director's name and
   address are personal data. Public availability is not consent for marketing
   use — the same reason all 9 CSV matches carry DO NOT MARKET.

## The honest conclusion

**Zauba's completeness on Indian directors is a licensing and ethics arbitrage,
not a technical advantage.** They scrape a CAPTCHA-protected government portal at
scale and sell the compilation. The data we lack is not data we failed to find;
it is data we declined to take. Our "NONE ESTABLISHED" for Indian directors is
the correct output of a system that records provenance, given the only lawful
Indian source we have publishes no names.

That is a real product gap — but the fix is a lawful channel, not a scraper.

## Lawful ways to close the India officer gap

Ranked by defensibility:

1. **Licence a downstream provider that carries the legal risk contractually** —
   Tofler, Probe42, SignalX and CRIF sell MCA-derived company+director data with
   an API and a contract. Cost, but clean provenance and a named licensor.
2. **Per-company paid public-document retrieval** for genuinely high-value
   targets only. Fee-bearing, human-initiated, unambiguously permitted.
3. **Source the decision-maker outside the register** — the existing
   Find Contact Info enrichment path, labelled as inferred rather than
   registry-verified, which the provenance model already supports.
4. **Ask the prospect.** For a short ICP list, a compliant first-touch that
   confirms the right contact beats scraped data on both accuracy and legality.

Do **not**: automate the MCA V3 portal, buy scraped dumps of unclear origin, or
re-publish Zauba/Tofler content — their Terms prohibit derivative storage, and
that would import their risk onto us.

## Suggested next steps

- Price Probe42 and Tofler API access; compare against the value of Indian
  officer data in the current pipeline.
- Until then, keep the Indian officer field honestly empty and surface
  "this register does not publish director names" in the lookup UI.
- Revisit the stale 2021-03-31 MCA snapshot, which is a bigger practical problem
  than the missing directors.
