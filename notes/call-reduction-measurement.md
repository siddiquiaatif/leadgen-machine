# What each per-lead LLM call actually contributes

Measured 08 Aug 2026 by reading the prompts, schemas and call sites rather than
guessing from names. Four calls per fully-processed lead:
`researchAndScoreLead`, `contactEnrichment`, `verifiedExtraction.people`,
`verifiedExtraction.profile`.

## Finding 1 — enrichment and extraction duplicate both retrieval and classification

`contactEnrichment.enrichLeadContacts` runs its own `groundWithSearch` over
`contactResearchQueries(lead)` (6 queries), then makes one LLM call asking for
**emails, phones, management, summary**.

`verifiedExtraction.extractVerifiedInfo` then runs `groundWithSearch` again over
`verifiedResearchQueries(lead)` (6 more queries), and asks for **people** (pass 1)
and **company emails/phones/profile** (pass 2).

The query sets overlap substantially — both ask for contact email/phone, both ask
for founders/directors, both ask for the LinkedIn company page:

| Intent | Enrichment query | Extraction query |
|---|---|---|
| contact channels | `{name} {where} contact email phone` | `{domain} contact email phone` |
| people | `{name} {where} owner founder director proprietor` | `{name} {where} directors founder incorporated` |
| LinkedIn | `{name} linkedin company` | `{name} linkedin` |

So the same pages are fetched twice and the same facts are classified twice, by
the same model, from the same evidence. Enrichment's output is then passed into
extraction as `priorFindings` — i.e. extraction is *told* what enrichment found
and asked to find it again.

This is the real waste, and it is larger than the profile call: it is one full
grounding pass plus one full LLM call per lead.

## Finding 2 — the profile call is NOT purely redundant

I expected to delete this one. Reading it, that would lose data.

`verifiedExtraction.profile` returns `companyDomain`, `legalName`, `industry`,
`location`, `companySize`, `companyEmails`, `companyPhones`, `summary`.

What the deterministic layers already supply:

| Field | Deterministic source | Covered? |
|---|---|---|
| legalName | GLEIF `legalName` | Yes — registry already takes precedence |
| location | GLEIF registered address / Tofler registered details | Mostly (registered office, not head office) |
| companySize | Tofler company class (e.g. "Private limited company") | Partly — no employee band |
| companyDomain | not derivable deterministically | No |
| industry | not in GLEIF/Tofler output today | No |
| companyEmails/Phones | contactHarvest (regex over full page text) | Largely yes |
| summary | prose — model only | No |

So a blanket skip would drop `industry`, `companyDomain` and `summary`. The
honest reduction is conditional, not unconditional.

## Conclusion — what to actually cut

Cut the duplicate, not the distinct work:

1. **Merge enrichment into extraction's grounding.** When extraction runs
   immediately after enrichment (which `runFullEnrichAndExtract` guarantees for
   every entry point), the second grounding pass is re-fetching pages the first
   pass already has. Reuse the evidence.
2. **Drop the separate `contactEnrichment` LLM call** in the combined path. Its
   three output fields (emails, phones, management) are a strict subset of what
   the two extraction passes already produce, and the deterministic harvester —
   which is what actually finds most contacts now — does not need it at all.
3. **Keep the profile call**, but skip it when the registry block already
   supplies legalName + location + companySize AND the harvester has already
   found company emails/phones — i.e. when only `industry`/`summary` would be
   new. That is a judgement call about value per token, so it should be measured
   on real leads rather than assumed.

Expected: 4 calls -> 2 or 3 per lead. On Groq's ~200k tokens/day that moves
throughput from ~17 leads/day toward ~34, and it multiplies with any rung added
later.

Constraint carried forward: this is a cost fix, not a quality trade. Validate
field-by-field against stored extracts for Ather, Nykaa and boAt before accepting.

## Implementation log

### Done: duplicate enrichment call removed from the combined path

`enrichLeadContacts(lead, { deterministicOnly })` added. When set, the harvester
still runs (free, and it is what finds most contacts) but the LLM classification
pass is skipped and the summary says so explicitly rather than leaving an empty
string, which previously meant "search found nothing".

`runContactEnrichment(userId, leadId, deterministicOnly = false)` threads it, and
`runFullEnrichAndExtract` passes `true` — that is the function every bulk and
single entry point funnels through, so the saving applies everywhere extraction
follows enrichment. A standalone "Find contact info" click still passes false,
because there no extraction follows and the model pass is the only thing that can
attribute a title to a name.

### Profile-pass gate: ordering problem found

The profile call sits at line ~967, but the data that would justify skipping it is
only available much later:

- `gleifIdentity` / `registryBase` — awaited at line ~1156
- full `harvested` contacts — line ~1238

So a "skip if registry already covers it" gate cannot be evaluated where the call
currently is without moving the registry await earlier. The registry promise is
*started* before grounding (line ~817), so awaiting it before the profile pass
costs no extra wall-clock time — by then it has almost always resolved. That is
the change to make: settle the registry earlier, then gate.

What the gate must require before skipping (all of):
- `registryBase.legalName` present (covers legalName)
- `registryBase.legalAddress` present (covers location)
- `registryBase.legalForm` present (covers companySize as company class)
- harvested emails or phones already found (covers companyEmails/Phones)

Even then `industry`, `companyDomain` and `summary` are lost, so the honest gate
is narrower than "registry exists". Decision: gate on the above AND fall back to
`lead.industry` when already known — a lead imported with an industry column does
not need a model to restate it.

## Live validation — Ather (lead 870008), 08 Aug

Ran the real extraction path. The gate fired: no `verifiedExtraction.profile` call
was made, and the run still produced a complete profile plus 7 registry-filed
officers with DINs. The people pass was independently rate-limited (Groq unable to
serve, OpenRouter 429 through all three backoff waits) and the graceful-degradation
path held — the run returned filings and a phone instead of failing outright.

Result:
```
legalName     : ATHER ENERGY LIMITED
companyDomain : atherenergy.com
industry      : Electric Vehicle Manufacturing
location      : 3rd FLOOR, TOWER D, IBC KNOWLEDGE PARK, ... 560029, IN
companySize   : DDKQ          <-- DEFECT
registry      : GLEIF LEI=335800SZ7EUDQVUICH52 reg=L40100KA2013PLC093769 form=DDKQ
people        : 7 (all registry_filing, all with DIN)
companyPhones : +91 8066465757
companyEmails : (none)         <-- DEFECT
```

### Defect 1: `companySize` shows "DDKQ"

GLEIF returns `legalForm` as an **ELF code** (ISO 20275 Entity Legal Form), not a
human string. `DDKQ` is the code for an Indian public limited company. The gate
substitutes it directly into `companySize`, so the UI now displays a four-letter
code where it used to show "Public limited company".

This is a real regression introduced by the reduction, and it is worse than the
old model output for this field. Needs an ELF code -> label mapping for at least
the common Indian and US/EU forms, with the raw code passed through unmapped
rather than shown when unknown.

### Defect 2: `companyEmails` empty despite the gate requiring a harvested contact

The gate requires `preHarvest.emails.length > 0 || preHarvest.phones.length > 0`.
It passed on the phone alone, then substituted **empty arrays** for both emails and
phones — discarding the harvested phone that satisfied the gate in the first place.
The `+91 8066465757` above survived only because the later full harvest re-added it.

So the substitution block is wrong: it should carry `preHarvest` emails and phones
through, not blank them. On a lead whose contacts come only from the profile pass
region this would silently lose them.

## Both defects fixed (08 Aug)

### ELF code mapping — generated from GLEIF, not memory

`server/registry/elfCodes.ts` maps ISO 20275 ELF codes to labels. Authoritative
source, verified live:

- Single code: `GET https://api.gleif.org/api/v1/entity-legal-forms/{CODE}`
  with `Accept: application/vnd.api+json` → 200, label at
  `data.attributes.names[].localName` (+ `countryCode`, `status`).
- Full list: `?page[size]=200&page[number]=N`, 18 pages, 3,599 total / **3,448 ACTV**.
  Note: `filter[country]=IN` HANGS; `filter[countryCode]=IN` works. URL-encode the
  brackets (`%5B` / `%5D`) or curl drops them.

I wrote the map from memory first and checked it against the API. **Over half was
wrong**, which is the whole reason this note exists:

| Code | I claimed | GLEIF says |
|---|---|---|
| DDKQ | Public limited company (IN) | Public Limited Company (IN) — correct |
| AZFE | Aktiengesellschaft (DE) | **Eingetragene Genossenschaft** (a cooperative) |
| 6QQB | Kommanditgesellschaft (DE) | **Aktiengesellschaft** |
| MVII | Partnership firm (IN) | **Company limited by shares (CH)** |
| CDOV | General partnership (US) | **International Business Corporation (AG)** |
| HZEH | Incorporated (US) | Limited Liability Company (US) |
| 8XG5, UPSS, QFHK, 1WGO, L9VG, TZ3O, T5LR, 9G4W, BDZM, 4RB5, 3JZW, P0S7, B5PP, I3KY, DR8Q | various | **do not exist / not those countries** |
| KHR8 | Public sector undertaking (IN) | **404 — no such code** |

Real Indian codes (33 ACTV) include: DDKQ Public Limited Company, I47Z One Person
Company, A0PS Partnership Firm, 36YD Unlimited Company, 4QIE Sole Proprietorship,
9ME5 Non profit company, DW2W Company Limited by Guarantee, 2DVA Cooperative
Society, KJ0B Insurance Company, NFPC Non-Banking Finance Company.

File is generated and filtered to 17 jurisdictions (1,564 codes). Mapping happens at
the single GLEIF→RegistryIdentity boundary (`legalForm: displayLegalForm(r.legalForm)`),
so the extract, the lead-detail card and the clipboard export all get labels without
each knowing GLEIF speaks in codes. Unknown code-shaped values render as
"Registry legal form code XXXX" rather than being passed off as a legal form.

### Harvested contacts now carried through

The gate's substitution block maps `preHarvest.emails` / `preHarvest.phones` into
`companyEmails` / `companyPhones` instead of empty arrays.

Tests: `elfCodes.test.ts` (9) + `callReduction.test.ts` (10, incl. two new
regression cases). 19 pass.
