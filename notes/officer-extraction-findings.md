# Can the pipeline fetch management names, and keep them current?

Probed 2026-08-08 against nykaa.com, boat-lifestyle.com, zoho.com.

## 1. Current code state

- `contactHarvest.ts` has **no people extraction at all** — only emails, phones,
  registry IDs. The 4 keyword hits are prose in comments (DIN warnings).
- `VerifiedExtract.people: VerifiedPerson[]` exists and is LLM-only:
  ```ts
  interface VerifiedPerson {
    name; title;
    role: "founder" | "current" | "both";
    since: string;      // appointment/incorporation year when known
    emails; phones; linkedinUrl; source;
  }
  ```
- A dedicated `people_pass` schema exists (verifiedExtraction.ts:588) because the
  model kept returning `people` as a semicolon-joined string.
- `dedupePeople` merges founder+current into role "both"; ordering puts "both"
  first, then current, then founders.
- Prompt already warns: DIN is 8 digits, never emit DIN/CIN as a phone.
- Search queries used: `"{name} {where} directors founder incorporated"` and
  `"{name} zaubacorp tofler mca directors"`.
- **So: people are extracted, but only by the LLM reading whatever pages were
  fetched. There is no deterministic officer path and no registry officer call.**

## 2. Board pages ARE reachable — but only on some sites

| Company | `/board-of-directors` | Result |
|---|---|---|
| Nykaa | HIT, 2,921 bytes | **11 directors with exact titles** |
| boAt | soft-404 (28,767 bytes, Title: 404 Not Found) | no |
| Zoho | soft-404 (1,055 bytes, Title: Zoho - Page Not Found) | no |

Nykaa `/board-of-directors` full officer list (verbatim, 2026-08-08):
- Falguni Nayar — Executive Chairperson, Managing Director and Chief Executive Officer
- Sanjay Nayar — Non-Executive Director
- Adwaita Nayar — Executive Director
- Anchit Nayar — Executive Director
- Dipak Gupta — Independent Director
- Anita Ramachandran — Independent Director
- Milan Khakhar — Non-Executive Director
- Santosh Desai — Independent Director
- Pradeep Parameswaran — Independent Director
- Seshashayee Sridhara — Independent Director
- Milind Sarwate — Independent Director

Also on Nykaa IR page: `Dr. Chetan Sharma — Company Secretary & Compliance Officer`.

`/leadership`, `/our-team`, `/team`, `/management`, `/pages/leadership`,
`/company/leadership` → all soft-404 on all three companies.

## 3. CRITICAL: soft-404 detection is required

boAt returns **28.7 KB with `Title: 404 Not Found`** for every guessed path. That is
far above the 400-char MIN_USEFUL_PAGE guard, so the pipeline treats it as a real page
and hands it to the LLM/harvester as if it were content. This is a live false-positive
source, not a theoretical one — a guessed board page would inject a whole 404 shell
into the grounding set.

Detection signal: `Title:` matching `/404|not found|page not found/i`.

## 4. Currency ("must be up to date") — the hard part

`since` exists but nothing verifies currency. Sources ranked by freshness:
- **Company's own board page** — current by construction (Nykaa's matches its FY26
  filings). Best source when it exists.
- **GLEIF** — has `lastUpdateDate` but **carries no officer data at all**, so it
  cannot date a directorship.
- **MCA/aggregators** — carry appointment AND cessation dates, but ET's boAt record
  still showed a stale CIN + an unrelated company's email, so freshness is unreliable.
- **LLM from scraped text** — no date awareness; will happily report a resigned
  director found in a 2019 news article.

Implication: currency cannot be asserted from scraped prose. It needs either a
first-party board page (dated by the site) or a registry with explicit cessation
dates. Otherwise the honest output is "as stated on <source>, retrieved <date>".

## 5. Recommended additions

1. Seed officer paths: `/board-of-directors`, `/leadership`, `/our-team`, `/team`,
   `/management`, `/investor-relations/board-of-directors`, `/about/leadership`.
   Cheap: one seed slot, one meaning ("people").
2. Add soft-404 rejection in `jinaFetch` via the `Title:` line — fixes a real
   false-positive class affecting every guessed path on boAt.
3. Add a deterministic officer harvester: on a board page the pattern is
   `Name\nTitle` lines, and titles come from a closed vocabulary (Chairperson,
   Managing Director, Independent Director, CEO/CFO/CTO, Company Secretary).
   Recall-only, LLM still judges.
4. Record `retrievedAt` + source per person, and only claim "current" when the
   source is a first-party board page or a registry with cessation dates.
