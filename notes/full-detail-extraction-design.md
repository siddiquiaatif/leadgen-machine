# Integration design — extraction that reaches the manual depth

Author: Manus AI. Date: 08 Aug 2026.
Every interface named below was read in source, not assumed.

## Framing: what actually has to change

The manual boAt run used four independent evidence strategies. The pipeline has
one and a half. The gap is not model quality — it is that three strategies are
either absent or wired to a different surface.

| Strategy | Manual run | Pipeline today |
|---|---|---|
| Multi-host first-party retrieval | investor-relations, support subdomain, careers, policies | apex domain, 8 fixed paths |
| Authoritative registry API | GLEIF + MCA aggregators | built, not imported by extraction |
| DNS / MX corroboration | decided which emails were live | grades emails after the fact |
| Cross-source conflict adjudication | rejected 6 contaminated facts | none — no conflict concept |

So the design has four workstreams, ordered by value per unit of risk.

---

## Stage A — Registry-first identity resolution (highest value)

**What exists.** `registry/gleif.ts` exports `resolveViaGleif(name, {country})`
returning `GleifResolution` with `outcome: "resolved"|"ambiguous"|"no_lei"|"unavailable"`,
a `GleifRecord`, plus mandatory `attribution` and `coverageCaveat` strings.
`registry/lookup.ts` exports `lookupCompany(input: LookupInput): LookupResult`,
and `LookupInput` already has a `useGleif` flag that **defaults to true** and a
`jurisdiction` override. `LookupResult` carries `outcome`, `profile`
(`CompanyProfileView`), `gleif?: GleifView`, `matchBasis`, `candidates[]`,
`fromCache`, and `unavailableRegisters[]`.

**What is missing.** `verifiedExtraction.ts` imports none of it. Its only
registry awareness is prompt prose at lines 474 and 651 telling the model what a
CIN looks like.

**Design.** Insert a resolution step *before* the LLM pass in
`extractVerifiedInfo` (line 500):

1. Call `lookupCompany({ companyName: lead.company, region: lead.location })`.
   Leave `useGleif` at its default so GLEIF establishes jurisdiction when the
   region hint is weak.
2. Branch on `outcome`:
   - `matched` → treat `profile` fields as **registry-grade facts**.
   - `identified_no_register` → keep the GLEIF identity (LEI, legal name,
     jurisdiction, address) and say so; this is the honest path the type was
     designed for.
   - `needs_review` → store `candidates[]` and surface a chooser rather than
     silently picking the top score.
   - `no_match` / `unavailable` / `jurisdiction_unknown` → proceed to scraping
     exactly as today. **Extraction must never fail because a register missed.**
3. Pass resolved facts into the LLM prompt as *given context*, not as something
   to find. This shrinks the model's job to contact discovery and narrative.

**Precedence rule, and why it must be absolute.** Registry field beats harvested
field beats model field. `types.ts` already encodes the discipline in its header
comment ("return ONLY what the register actually filed... leave it undefined so
the UI can say 'not published'"). The extraction merge must honour the same rule:
a scraped legal name never overwrites a registry legal name.

**Cost.** One or two HTTP calls, cached — `lookup.ts` already has `cacheEntity`
and returns `fromCache`. No LLM tokens. This is the cheapest stage and the one
that would have delivered the LEI, CIN, legal form and registered address for
boAt.

---

## Stage B — Surface a registry/identifier block on the extract

`VerifiedExtract` currently has `companyDomain`, `legalName`, `profile`
(industry/location/companySize), `people`, `companyEmails`, `companyPhones`,
`summary`, `stats`, `extractedAt`. There is nowhere to put an identifier.

Worth noting: `contactHarvest.ts` **already extracts** registry IDs — line 275
pushes `CIN ...`, 281 `VAT ...`, 289 `LEI ...` — and `registryIds` is returned at
line 293 but **consumed by nothing**. The harvester is finding identifiers today
and the pipeline discards them.

Add to `VerifiedExtract`:

```ts
registry: {
  legalName?: string;
  jurisdiction?: string;
  identifiers: { kind: "CIN"|"LEI"|"VAT"|"EIN"|"GSTIN"|"other";
                 value: string;
                 register: string;     // "GLEIF" | "MCA" | "page:<url>"
                 basis: "registry"|"harvested" }[];
  formerIdentifiers: { kind: string; value: string }[];
  registeredAddress?: string;
  incorporationDate?: string;
  status?: string;
  sourceAsOf?: string;
  attribution?: string;   // GLEIF requires verbatim attribution
  caveats: string[];      // coverageCaveat, freshnessWarning, registerLimitations
}
```

`formerIdentifiers` is what fixes the boAt PTC→PLC problem: with the previous CIN
stored, a stale aggregator match is *recognised* rather than reported as a
conflict. `lookup.ts` already exports `freshnessWarning` and
`registerLimitations` to populate `caveats` — reuse, do not reinvent.

---

## Stage C — Multi-host retrieval within a fixed budget

**Constraint that shapes everything.** `fetchFirstLive` has `WAVE = 3`,
`MAX_ATTEMPTS = 9`, `want = RESULTS_PER_QUERY = 5`. `buildCompanyUrls` already
emits 8 contact paths + origin + Wikipedia = 10 candidates, sliced to 9 — so
Wikipedia is *already* dropped whenever a website exists. **The budget is full.
Appending paths silently displaces others.**

So this stage is a scheduling change, not a list change.

1. **Tier the candidates instead of ordering them flatly.**
   - Tier 1 (always): `/contact`, `/contact-us`, `/about`
   - Tier 2 (jurisdiction-aware): `/imprint`, `/impressum` only when the resolved
     jurisdiction is EU/DE. For an Indian entity these two are near-certain 404s
     and currently consume two of nine attempts. Stage A gives us the
     jurisdiction to make this decision.
   - Tier 3 (entity-type-aware): `/pages/investor-relations`, `/investors`,
     `/investor-relations` — added when the company is a public/listed or
     IPO-stage entity, which `RegistryEntity.status` and the registry class
     indicate. This is the tier that would have caught boAt's phones.
   - Tier 4: origin, then `support.<domain>`, `ir.<domain>`.
2. **Raise `MAX_ATTEMPTS` to ~14 and `want` to 7.** Jina has no hard rate limit
   and waves are already concurrent, so wall-clock cost is roughly one extra
   wave (~2-4s), not 5 extra round-trips.
3. **Subdomain probing** needs a new helper — no subdomain logic exists anywhere
   today (verified by grep). Cheap: derive `support.`/`ir.` from the registrable
   domain, probe only in Tier 4 so it never displaces a Tier 1 page.

**A caveat I should flag rather than bury.** Even with the right URL fetched,
`HEAD_BUDGET + TAIL_BUDGET = 5,200` chars can miss mid-document content — boAt's
IR phones sit in neither head nor tail. Head+tail was the right fix for footers
(it recovered Ather) but it is not sufficient here. Options: raise the budget for
Tier 3 pages specifically, or run `harvestContacts` against the **full** fetched
text before truncation and truncate only what goes to the model. The second is
strictly better and nearly free — regex does not care about token cost, and it
decouples harvest recall from prompt budget. Recommend that.

---

## Stage D — MX-gated mail viability, and conflict adjudication

**MX is already built.** `deliverability.ts` does real `dns.resolveMx` (line 314),
null-MX detection (319), SPF (344), DMARC (351), and `detectProvider` maps
`aspmx`→`google_workspace` (297). `verifiedExtraction.ts:224` merges the verdict
via `getOrAssess`. The deliberate ceiling of `plausible` for DNS-only evidence is
correct and should stay.

The change is ordering: resolve the domain's MX **once, early**, and use it to
decide whether corporate-domain addresses are worth keeping — rather than only
grading addresses already found. For boAt this is the difference between
discarding six corporate emails (parked homepage) and keeping them (live Google
Workspace MX).

**Conflict adjudication is genuinely new.** Today the merge concatenates
candidates and dedupes. It has no notion of two sources disagreeing. Minimum
viable version:
- When registry and page disagree on legal name/address, keep registry, record
  the variant, do not discard silently.
- When a candidate's domain differs from the resolved corporate domain, mark it
  third-party rather than promoting it (this is what would have caught
  `secretarial@kores-india.com`).
- Treat numeric-capital-style fields as as-of-dated, never absolute (the
  Rs 11.3 lakh paid-up-capital gap between aggregators was a snapshot artefact).

---

## What I deliberately would NOT do

- **Not scrape MCA aggregators** (Tofler/InstaFinancials/TheCompanyCheck). I used
  them manually for cross-checking, but they are ToS-restricted, unstable to
  parse, and mutually inconsistent. GLEIF plus the existing `indiaAdapter` is the
  defensible path.
- **Not add SMTP RCPT probing.** The `plausible` ceiling exists for good reason;
  catch-all domains make acceptance weak proof, and probing invites blocklisting.
- **Not fabricate the financial detail.** My boAt financials came from IPO/RHP
  coverage. That is fine for a one-off report, but a pipeline that scrapes news
  for revenue figures will produce confident wrong numbers. Registry-filed
  `reportedRevenue` and `paidUpCapital` only.

---

## Sequencing and honest expectations

| Stage | Effort | Value | Risk |
|---|---|---|---|
| A — registry-first resolution | Medium | Very high | Low — code exists, additive, falls back |
| B — identifier block on extract | Low | High | Low — schema + UI additive; unblocks discarded harvest |
| C — tiered multi-host retrieval | Medium | High | Medium — budget tuning affects latency |
| D — MX gating + conflicts | Medium | Medium-high | Medium — precedence bugs could suppress good data |

Do A and B together: A produces identifiers, B is where they land, and B alone
also rescues the `registryIds` the harvester already finds and throws away.

**What this will and will not achieve.** A+B+C should reliably deliver
identifiers, legal name, registered address, status, incorporation date, and
substantially more first-party contacts — the boAt LEI/CIN/GSTIN and the IR
phones are all in reach. What it will *not* reproduce is the judgement layer:
deciding that Economic Times was contaminated, or that 471 EPFO employees needs a
caveat. Stage D approximates the mechanical half of that. The interpretive half
is not something I would claim a pipeline does.
