# Validation run — Nykaa / FSN E-Commerce Ventures Limited

Deliberately a company that had no part in designing the pipeline, so the run tests
generalisation rather than fit to the boAt example.

## Registry identity (GLEIF) — works

| Field | Value |
|---|---|
| LEI | `335800X5BJYC18NHDQ91` |
| Legal name | FSN E-COMMERCE VENTURES LIMITED |
| CIN (`registeredAs`) | `L52600MH2012PLC230136` |
| Status | ACTIVE / ISSUED |
| Registered office | 104 Vasan Udyog Bhavan, Sun Mill Compound, Tulsi Pipe Road, Lower Parel, Mumbai, IN-MH, 400013, IN |
| Corroboration | FULLY_CORROBORATED, updated 2025-11-14 |

One free keyless call returns both the global LEI and the Indian CIN. The `L` prefix
correctly marks a listed company, consistent with the NSE/BSE listing.

Caveat: `legalForm` came back as the raw ELF code `DDKQ` rather than a readable label.
GLEIF returns codes, not names. Needs an ELF lookup before display.

## Bugs this run exposed (all fixed here)

1. **Free-text country hint silently suppressed the record.** GLEIF's country filter
   matches ISO codes only and answers an unmatched value with an empty HTTP 200, not an
   error. `country=India` returned 0 records; `country=IN` returned the right entity.
   A hint meant to disambiguate was instead hiding the answer. Fixed with
   `isoCountryHint`, which returns `undefined` when unsure so the search runs unfiltered.
   `UK` needed a special case: it is not an ISO code (GB is) and is assigned to no country.

2. **CDNs 403 direct requests for robots.txt and sitemap.xml.** Measured: direct fetch
   of `nykaa.com/robots.txt` = 403 Akamai "Access Denied"; the same URL via
   `r.jina.ai` = 200. Files whose entire purpose is bot consumption were unreachable
   for exactly the large companies most likely to be researched. Fixed by falling back
   to Jina Reader.

3. **Jina strips XML tags, so proxied sitemaps parsed as empty.** The reader renders
   XML as markdown `[url](url)` links with no `<loc>` and no `<sitemapindex>`. The
   parser found nothing and reported an empty inventory — a silent failure. Fixed with a
   markdown/bare-URL fallback plus payload-based index inference.
   Also handled Jina's soft-404: it returns HTTP 200 with `Warning: Target URL returned
   error 404` in the body, so status alone cannot be trusted.

4. **Keyword ranking matched product slugs.** `/contact/i` also matches
   `/dp/red-contact-lenses`. Eight contact-lens product pages scored 100 and consumed
   the entire fetch budget; the harvest returned 0 emails and 2 phones, one of which
   (`1490 ( 1328`) is garbage. Fixed by anchoring rules to path segments and rejecting
   product-detail prefixes (`/dp/`, `/p/`, `/item/`...) before scoring.

Bug 4 is the important lesson: discovery surfaced 688 real URLs for boAt and ranked
correctly, but ranking was only ever tested against a site whose contact pages sat under
`/pages/`. On a retailer it inverted completely — and the failure was silent, producing a
confident-looking but empty result.

