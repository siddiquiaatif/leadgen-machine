# Wiring map for the hybrid pipeline (read from code, 08 Aug 2026)

## Interfaces I must match

`server/selfHostedAi.ts:850`
```ts
export interface PageBody { url: string; title: string; text: string }
```
- `fetchPageText(url)` (line 862) — plain `fetch` with a desktop UA, NOT Jina.
  Rejects non-HTML content types, rejects text < 200 chars, and returns
  `text: selectRelevantText(text, PAGE_TEXT_LIMIT)` — i.e. **already truncated**.
  This is where full text is lost. Fix: add a `fullText` field carrying the
  untruncated `text` for the harvester, leave `text` as-is for the prompt.
- `fetchTopPages(results, limit)` (line 908) — over-fetches `limit*2` candidates,
  ranks by `pageFetchPriority(url)`, returns `PageBody[]`.
- `formatPageBodies(pages)` (line 924) — renders `[PAGE n]` blocks for the prompt.

`server/localAiJson.ts:194` — `groundWithPages(queries, nameHint, snippetLimit, pageLimit)`
returns `GroundingResult & { pages: PageBody[]; pageText: string }`.

`server/contactHarvest.ts`
```ts
export interface HarvestedValue { value: string; source: string }
export interface HarvestResult { emails: HarvestedValue[]; phones: HarvestedValue[]; registryIds: HarvestedValue[] }
export interface HarvestInput { url: string; content: string }
export function harvestContacts(pages: HarvestInput[]): HarvestResult
```
- `isUsefulPhone(raw, hasContext)` at line 158 ALREADY rejects: repeated digits,
  1234567890, and 12+ digit runs starting 16/17 without `+`/grouping (epoch ms).
  **Gap**: 10-digit epoch-second-ish runs like `1684827062` and dates like
  `28102025` still pass when context words are nearby. Need an explicit
  timestamp/date guard.

`server/registry/gleif.ts`
- `resolveViaGleif(name, { country? }): Promise<GleifResolution>`
- `GleifResolution { outcome: "resolved"|"ambiguous"|"no_lei"|"unavailable";
   explanation; record?: GleifRecord; candidates: GleifRecord[]; attribution;
   coverageCaveat }`
- `GleifRecord { lei, legalName, country?, jurisdictionRaw?, registeredAs?,
   registrationAuthorityId?, legalAddress?, city?, region?, postalCode?,
   entityStatus?, registrationStatus?, corroborationLevel, lastUpdated?, legalForm? }`
- `registeredAs` is the national register number — for India this is the CIN.

`server/verifiedExtraction.ts`
- `VerifiedExtract` has: companyDomain, legalName, profile{industry,location,companySize},
  people, companyEmails, companyPhones, summary, stats{...}, extractedAt.
  **No identifier field exists** — must add `registryIdentity`.
- Harvester merge point is at **line ~724**:
  ```ts
  const harvested = harvestContacts((grounding?.pages ?? []).map(pb => ({ url: pb.url, content: pb.text })));
  ```
  `pb.text` is the truncated text — switch to `pb.fullText ?? pb.text`.
- Grounding call is at line ~531 (`groundWithPages`).
- Email candidates merged at ~730, phones at ~735, then verified via
  `toVerifiedEmail` / `toVerifiedPhone` with `mapWithConcurrency`.

## New module already built

`server/sitemapDiscovery.ts` — `discoverContactPages(website, limit)`,
`parseRobotsSitemaps`, `parseSitemapXml`, `scoreContactLikelihood`.
17 tests pass in `sitemapDiscovery.test.ts`.

## Measured evidence driving these changes

- boAt IR page = 33,784 chars; corporate phones sit mid-document, so both
  head-only AND head+tail truncation miss them.
- Zero-LLM probe: 53 phone candidates, ~4 real (8% precision) — timestamps like
  `1684827062`, `1763545192`; `28102025` is a date.
- Emails ~40% precision: partner domains (planetadobebe.com.br, rameshcorp.com,
  nibit.ae, nexuscom.lk) harvested from the warranty page are real but not boAt's.
- GLEIF returned LEI 254900MSGKZJLRYIE608, registeredAs U52300MH2013PLC249758,
  FULLY_CORROBORATED, lastUpdate 2026-05-05.
- All free search endpoints blocked; `r.jina.ai/<url>` direct fetch still works.
