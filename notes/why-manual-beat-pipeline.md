# Why the manual boAt research beat the pipeline

Code-verified gap analysis, 08 Aug 2026. Every claim below was checked against
the current source, not recalled.

## Gap 1 — CONTACT_PATHS has no investor-relations or subdomain candidates
`hostedSearch.ts:79` CONTACT_PATHS = /contact, /contact-us, /contact/, /about,
/about-us, /imprint, /impressum, /legal. `buildCompanyUrls` only ever joins these
to `new URL(website).origin`, so every fetch stays on the apex host.
Grep for `support.|investor|ir\.|subdomain` across hostedSearch.ts,
contactEnrichment.ts and verifiedExtraction.ts returns nothing.

boAt's corporate phones are on /pages/investor-relations; the helpline is on
support.boat-lifestyle.com. Neither is reachable. Cost: all 4 phone numbers.

## Gap 2 — the registry stack is built but orphaned from extraction
21 adapters exist under server/registry/ including gleif.ts, indiaAdapter.ts,
ukAdapter.ts, secEdgarAdapter.ts. Non-test importers of ./registry are only:
- leadgenRouter.ts:59 → `registryAvailability` (a status badge, line 1191)
- registryRouter.ts → lookupCompany / lookupByRegistryNumber

registryRouter exposes 4 procedures (availability, provenance, lookup,
getByNumber) as a *separate user-facing surface*. Grep of verifiedExtraction.ts
for gleif|resolveEntity|LEI finds only two prose mentions in prompt text.

So Extract Verified never calls GLEIF or any national register. It asks an LLM to
read scraped pages. The LEI, the MCA-validated CIN, the legal form and the
registered address I obtained in ONE keyless GLEIF call are all sitting behind
code the extraction path does not import. This is the single biggest gap.

## Gap 3 — retrieval budget is 9 fetches, 5 kept
`fetchFirstLive`: WAVE=3, MAX_ATTEMPTS=9, want=RESULTS_PER_QUERY=5
(selfHostedAi.ts:140). urls = 8 contact paths + origin + wikipedia = 10, sliced
to 9 — Wikipedia is cut off entirely when a website exists.

Adding paths is not free: each new candidate must displace an existing one or the
cap must rise. This is why Gap 1 cannot be fixed by simply appending paths.

## Gap 4 — content budget is 5,200 chars per page
HEAD_BUDGET=2600 + TAIL_BUDGET=2600. head+tail is a genuine improvement over the
old head-only slice(0,3000) and is what recovered Ather's footer. But boAt's
investor-relations content is mid-document, in neither head nor tail. Even if the
URL were fetched, the phones could land in the discarded middle.

## Gap 5 — deliverability is correct but only runs post-hoc
deliverability.ts is genuinely good: resolveMx (line 314), null-MX detection,
SPF/DMARC, detectProvider matching aspmx→google_workspace (line 297), role-address
detection, and a deliberate ceiling of `plausible` for DNS-only evidence.
verifiedExtraction.ts:224 merges the verdict via getOrAssess.

The gap is ordering, not capability: MX is consulted to *grade an email already
found*, never to decide whether a domain's mail is alive. Good news — my "judge
by MX not page content" finding is already half-implemented. It just needs to
gate retrieval, not annotate output.

## Gap 6 — no former-identifier field
Nothing stores a previous CIN. boAt's PTC→PLC change is why Economic Times still
serves the old number with a Goregaon address and secretarial@kores-india.com
(an unrelated company). Without former_cin the pipeline cannot recognise a stale
match as stale.

## The honest summary
The pipeline is a single-strategy scraper: guess ~9 apex-domain URLs, keep 5,
truncate each to 5.2k chars, hand to an LLM. My manual run used four independent
strategies — first-party multi-host retrieval, authoritative registry APIs, DNS,
and cross-source conflict adjudication. Three of those four are either absent or
wired to a different surface.

Nothing here is a bug. It is unfinished integration: the registry stack was built
as its own feature and never joined to extraction.
