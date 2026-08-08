# Extraction quality investigation

## User report
Extraction returns only a director/management name (sometimes not even that) while
contact data is plainly visible on the company's own website. User asks for deep
web research / scraping so visible data cannot be missed.

## Ground truth: evidence supplied by the user

### Ather Energy (screenshot of their site footer)
All of this is in the page footer, in plain text:
- Registered office: "Ather Energy Limited (formerly known as Ather Energy Private Limited),
  3rd Floor, Tower D, IBC Knowledge Park, #4/1, Bannerghatta Main Road, Bangalore, Karnataka 560029, India"
- Tel: "+91-7676600900"
- Contact person: "Manager - Customer Services"
- Support email: "customercare@atherenergy.com"
- CIN: "L40100KA2013PLC093769"

### Freshworks (screen recording of freshworks.com/contact/)
General contact line: "+1 (855) 747 6767 | sales@freshworks.com"
Global locations section lists 12 offices with addresses and phones, including:
- HQ San Mateo CA, 2950 S. Delaware Street Suite 201, San Mateo CA 94403, +1 855 747 6767
- Chennai India, Global Infocity Block B, 40 MGR Road, Chennai 600 096, +91 44 6667 8040
- Bangalore India, Campus 32 5th floor RMZ EcoWorld ... Bengaluru 560103, +91 44 6667 8040
- Hyderabad India, Sky Two Wing A 13th floor ... Telangana 500032, +91 44 6667 8072
- London UK, 79 Hatton Garden, London EC1N 8JS, +44 8081 688 824
- Berlin, Neue Grünstraße 17, 10179 Berlin, +49 305 884 9246
- Sydney, 135 King St Suite 2126, Sydney NSW 2000, +61 1800 861 302
- Utrecht, Stationsplein 32, 3511 ED Utrecht, +31 85 001 3362
- Paris, Freshworks SAS, 32 Avenue de l'Opéra 2nd Floor, 75002 Paris
Footer email: "sales@freshworks.com"

### Registry Lookup screenshot (leadg.manus.space/lookup)
Searching "Freshworks Inc." shows:
- "NO VERIFIED MATCH — The official register returned no company for this name."
- But GLEIF DID resolve it: LEI 254900ULRGCUEIK0K191, legal name FRESHWORKS INC.,
  local registry number 4861858, jurisdiction US-DE,
  legal address "C/O HARVARD BUSINESS SERVICES, INC., 16192 COASTAL HWY, LEWES, US-DE, 19958, US"

## Implication
The data is not hidden, gated, or JS-rendered — it is static text in footers and on
/contact pages. So the failure is in retrieval and/or prompt handling, not in the
availability of the data. Key suspicion order:
1. Retrieval never fetches the company's own /contact or /about page.
2. Page text is truncated before the footer (footers are last in the DOM, so a
   head-biased character cap removes exactly the region that holds this data).
3. The extraction prompt is contact-person centric, so multi-office and generic
   support addresses are discarded as "not a person".

## Database evidence (what extraction ACTUALLY stored)

Ather Energy, lead 870008, verifiedExtractStatus = done, payload 961 chars:
- people: Tarun Mehta (CEO), Saurabh Kumar (CTO) — both sourced from
  `https://en.wikipedia.org/wiki/Ather_Energy`
- companyEmails: []   companyPhones: []
- summary literally says: "The company's details could not be found in the provided
  search results due to error 404 pages from Wikipedia and Datanyze."

Freshworks, lead 870010, verifiedExtractStatus = done, payload 548 chars:
- people: []   companyEmails: []   companyPhones: []
- summary: "No further details about its location, size, or leadership were
  available in the provided notes."

## ROOT CAUSE — CONFIRMED

The model behaved correctly. It was never shown the data.

Both summaries name their sources, and the sources are all THIRD PARTY:
Wikipedia, Datanyze, Tracxn — several of which 404'd. Neither payload cites
atherenergy.com or freshworks.com. The company's OWN WEBSITE was never fetched,
even though `website` is populated on both lead rows
(https://atherenergy.com, https://freshworks.com).

So retrieval is doing "search the web for mentions of this company" when it should
be doing "read this company's own contact page". Everything the user showed me —
Ather's footer phone/email/CIN, Freshworks' 12 office phones — lives on the
companies' own sites, which is exactly the one source the pipeline skips.

Corollary: this also explains why the model returns only director names. Wikipedia
infoboxes carry founders and CEOs but never support emails or office phones. The
pipeline was, in effect, a Wikipedia summariser.

## Fix direction
1. When `lead.website` is known, fetch that domain's own contact-bearing pages
   FIRST and hand that text to the model as primary evidence.
2. Try the conventional contact paths (/contact, /contact-us, /about, /imprint,
   /legal, /privacy) — footers and imprints are where registered address, CIN and
   support mailboxes live.
3. Never truncate a page from the head only; footers are last in the DOM, so a
   head-biased character cap deletes precisely the target region. Keep head AND tail.
4. Harvest emails/phones deterministically with regex over the fetched text, so a
   visible `customercare@atherenergy.com` cannot be lost to model judgement.

## Retrieval layer: exact defects in server/hostedSearch.ts

`buildCompanyUrls(companyName, website)` (line 94) returns, in order:
1. `website` — but ONLY the bare homepage, e.g. `https://atherenergy.com`
2. `https://en.wikipedia.org/wiki/<Name_With_Underscores>`
3. `https://www.datanyze.com/companies/<slug>`
4. `https://tracxn.com/d/companies/<slug>`

### Defect A — no contact pages are ever requested
Only the homepage is fetched from the company's own domain. `/contact`, `/contact-us`,
`/about`, `/imprint`, `/legal` are never tried. Ather's phone/email/CIN are in the
FOOTER, and Freshworks' 12 office phones are on `/contact/` — neither is reachable
from the homepage URL alone.

### Defect B — head-biased truncation deletes footers
`jinaFetch` line 76: `.slice(0, 3000)` keeps only the FIRST 3000 characters.
Footers are last in the DOM, so on any real homepage the 3000-char window ends long
before the footer. This is why Ather's footer data was invisible even though the
homepage WAS fetched. Head-only truncation removes precisely the target region.

### Defect C — dead third-party slugs crowd out the real source
`hostedSearch` line 128 caps the batch at `urls.slice(0, 3)`, and
`groundCompanyViaJina` line 149 at `slice(0, 4)`. Datanyze/Tracxn slug guesses 404
(confirmed in the stored Ather summary), so 2 of 3-4 slots are wasted on failures
while the company's own contact pages are never in the list at all.

### Defect D — no deterministic harvest
Emails/phones are left entirely to LLM judgement over truncated text. A literal
`customercare@atherenergy.com` in the fetched markdown can still be dropped. A regex
pass over the raw text would make visible contacts impossible to miss.

## Status

### Wiring complete (verified)

Both harvest call sites compile and the full suite passes (70 files, 1183 tests):

- `server/verifiedExtraction.ts:724` — harvests from `grounding.pages`
- `server/contactEnrichment.ts:337` — harvests from `grounding.all`

Retrieval rebuild in `server/hostedSearch.ts` as shipped:

- `CONTACT_PATHS` (line 71): `/contact`, `/contact-us`, `/contact/`, `/about`,
  `/about-us`, `/imprint`, `/impressum`, `/legal`. The imprint entries matter for
  EU entities, where law requires registered name/address/phone/company number
  on that exact page.
- `headAndTail()` (line 86): keeps `HEAD_BUDGET` 2600 + `TAIL_BUDGET` 2600 chars,
  dropping the middle. This replaced the `.slice(0, 3000)` that was deleting
  every footer.
- `MIN_USEFUL_PAGE` = 400: pages shorter than this are treated as failed fetches
  so a block page cannot consume a result slot.

### Remaining

Re-run extraction on the Ather lead (870008) through the live app and confirm the
stored payload now contains the footer email/phone/CIN, then checkpoint.
Phases 1-3 complete. Retrieval rewritten. Next: deterministic harvest (Defect D).

## Live probe against atherenergy.com (2026-08-08) — DIAGNOSIS MEASURED

Ran Jina Reader directly against Ather's real paths from the sandbox. Every claim above
is now measured rather than inferred.

| Path | Page chars | Emails found | Phones | CIN | First email at char |
|---|---|---|---|---|---|
| /contact | 171,231 | customercare@atherenergy.com | +91 8066465757, +91-7676600900 | L40100KA2013PLC093769 | **170,154** |
| /contact-us | 170,387 | info@, customercare@ | +91-7676600900 | same | 11,262 |
| /contact/ | 171,233 | customercare@ | 2 phones | same | 170,156 |
| /about | 176,778 | customercare@ | +91-7676600900 | same | **175,701** |
| /about-us | 170,377 | info@, customercare@ | +91-7676600900 | same | 11,256 |
| / (homepage) | **1,537** | none | none | none | — |

### Three decisive findings

1. **The old `.slice(0, 3000)` was mathematically incapable of working.** On `/contact` the
   first email sits at char 170,154 of 171,231 — about 1,077 chars from the END. The old
   head-only window kept chars 0–3,000. It could never contain the contact block. This is
   the single largest cause of the thin results.
2. **The homepage is nearly empty (1,537 chars) and holds NO contact data.** The old code
   fetched ONLY the homepage from the company domain, so even with perfect truncation it
   would have found nothing. Fetching contact paths is mandatory, not an optimisation.
3. **All five contact/about paths return 200 and every one carries the CIN.** The data is
   abundant once the right URL is requested — the model was never the bottleneck.

### Consequences for the implemented fix
- `TAIL_BUDGET = 2600` comfortably captures the /contact footer (email 1,077 chars from end). Adequate.
- Wave-based fetching is justified: `/contact-us` and `/contact` BOTH exist here, but on most
  sites only one variant does, so a fixed slice would burn its budget on 404s.
- Deterministic regex harvest is clearly worthwhile: emails, phones and the CIN are trivially
  machine-detectable in this text and should not depend on model attention.

## Harvester probe (live, real sites) — 2026-08-08

Ran `harvestContacts` over real fetched pages: Ather homepage (178,636 chars via the
new retrieval path) and Freshworks `/company/contact/` (12,131 chars).

**It recovered exactly the data the user pointed at — all five previously missing:**

| Field | Value | Source |
|---|---|---|
| Email | `customercare@atherenergy.com` | atherenergy.com |
| Email | `sales@freshworks.com` | freshworks.com/company/contact/ |
| Phone | `+91-7676600900` | atherenergy.com |
| Phone | `+1 (855) 747 6767` | freshworks.com/company/contact/ |
| CIN | `L40100KA2013PLC093769` | atherenergy.com |

**However 4 of 7 harvested phones are false positives and must be filtered:**

- `849713309` — bare 9-digit run, no country code, no separators
- `2-8996-3528316` — malformed grouping, not a dialable pattern
- `1786189294951`, `1786189295239` — **Unix ms timestamps** (1786189294951 ≈ 2026-08-08),
  harvested from inline analytics/JSON payloads in the page markdown
- `34.34.225.1` — an **IP address**, matched because `.` was accepted as a separator

Required hardening of `PHONE_RE` / `tidyPhone` in `server/contactHarvest.ts`:
1. Reject any candidate containing `.` as a digit separator (kills IPs)
2. Require a leading `+` OR a plausible separator pattern; reject long unbroken digit runs
   (kills epoch timestamps and bare digit strings)
3. Specifically reject 12–14 digit unbroken runs beginning `16`/`17` (epoch-ms range)
4. Require >= 7 significant digits and <= 15 (E.164 ceiling)

## Harvester probe run 2 — after hardening (REGRESSION, 2026-08-08)

Fetched sizes via `r.jina.ai`:

| URL | Chars |
|---|---|
| `https://atherenergy.com` | 178,511 |
| `https://www.atherenergy.com/contact-us` | 170,387 |
| `https://www.freshworks.com/contact/` | **155** (blocked/JS-only this run) |

Harvest output: `emails: []`, `phones: []`, `identifiers: undefined`.

This is a regression against probe run 1, which recovered
`customercare@atherenergy.com`, `+91-7676600900` and the CIN from the same site.
Two distinct faults:

1. **Phone filters over-corrected.** The true positive `+91-7676600900` is now
   rejected along with the false positives. Prime suspect: the dot-separator
   reject being applied to the raw surrounding match rather than to the
   normalised candidate.
2. **Emails AND identifiers now return empty**, which the phone hardening
   should not have touched. `identifiers: undefined` is the tell — the probe
   prints `out.identifiers`, so if the real return key differs the whole
   object shape is not what the probe assumes. Verify the actual returned keys
   before touching any more regex.

Next action: print `Object.keys(out)` and grep the fetched text for
`customercare@` to separate "regex failed" from "wrong return shape".
Note `freshworks.com/contact/` returned 155 chars this run vs 12,131 previously
for `/company/contact/` — retrieval must tolerate per-run blocking.

### Cause of probe run 2 regression: THE PROBE, not the harvester

`harvestContacts` takes `HarvestInput[]` where the text field is named
**`content`**, and the first statement of the page loop is:

```ts
if (!page?.content) continue;
```

The probe passed `{ url, text }`. So `page.content` was `undefined` on every
page, every page was skipped, and all three arrays came back empty. The
`identifiers: undefined` line confirmed it — the real key is `registryIds`,
so the probe was printing a field that does not exist.

Conclusion: the phone hardening is NOT proven broken. Probe run 2 measured
nothing at all. Probe corrected to pass `content` and to print `registryIds`;
it now also asserts the ground-truth strings are present in the fetched text so
a genuine regex failure can be told apart from a retrieval failure.

Lesson worth keeping: the harvester's silent-skip guard makes a field-name
mismatch look exactly like a total extraction failure. Any future caller must be
checked against `HarvestInput` before concluding the regexes are at fault.
### Probe run 3 (corrected probe) — FIX PROVEN

All three values the LLM pass previously missed are now recovered from Ather:

| Value | Recovered | Source page |
|---|---|---|
| `customercare@atherenergy.com` | yes | atherenergy.com |
| `info@atherenergy.com` | yes | /contact-us (new page, was never fetched before) |
| `+91-7676600900` | yes | atherenergy.com |
| `CIN L40100KA2013PLC093769` | yes | atherenergy.com |

Zero false positives this run: the IPv4, epoch-timestamp and bare-digit-run
filters held while still admitting the real number.

**The truncation defect is now quantified beyond doubt.** Ground-truth character
offsets in the fetched text:

| Needle | Offset | Page length |
|---|---|---|
| `7676600900` | 177,347 | 178,511 |
| `customercare@` | 177,442 | 178,511 |
| `L40100KA2013PLC093769` | 177,615 | 178,511 |

Every value sits beyond character 177,000 — i.e. in the last 1% of the page.
The old `.slice(0, 3000)` head-only window ended at character 3,000, roughly
**174,000 characters short** of the data. No prompt change could ever have fixed
this; the text was simply not in the model's input. Footer-preserving truncation
is the load-bearing fix.

### Remaining caveat: Freshworks retrieval is unstable

`freshworks.com/contact/` returned 12,131 chars on run 1 but only 120 chars on
runs 2 and 3 — the site (or Jina's egress) is intermittently blocking. So
Freshworks' 12 office phones are unverifiable right now, through no fault of the
harvester. This argues for two things in the wiring step:
     1. try several contact paths and keep whichever returns substantive text
     2. treat a suspiciously short page (<400 chars) as a failed fetch, not as an
        empty-but-valid page, so it does not consume a result slot

## Wiring point for the harvester (confirmed by reading verifiedExtraction.ts)

In `extractVerifiedInfo` (`server/verifiedExtraction.ts`):

- `grounding = await groundWithPages(...)` returns `{ pageText, snippets }`.
  `grounding.pageText` is the concatenated fetched page bodies — this is the
  text the harvester scans. NOTE the harvester's input field is named
  `content` (see `HarvestInput`), not `text`; passing the wrong key makes it
  silently return empty (this already cost one wasted probe run).
- The candidate merge point already fuses two sources:
  ```ts
  const emailCandidates = [...(raw.companyEmails || []), ...(enrichment?.emails || [])];
  const phoneCandidates = [...(raw.companyPhones || []), ...(enrichment?.phones || [])];
  ```
  Harvest output becomes a THIRD source appended here. Everything downstream
  (dedupe by lowercased value, `toVerifiedEmail` / `toVerifiedPhone`, the
  candidate cap) then applies unchanged — so harvested values inherit the
  existing live verification rather than bypassing it.
- Candidate elements are `{ value, source }`. Harvested values must carry the
  URL they were found on as `source`, so provenance stays honest.
- Do NOT inject harvested values into `raw.companyEmails` — that would
  misattribute machine-found values to the model. Append separately.
## aiEngine.ts:509 esbuild error — CONFIRMED STALE (do not chase)

`tsc --noEmit` reports 0 errors and line 509 is ordinary sentiment-label code
with no `*` on it. The devserver console line is an old cached transform error
replayed in tool output. Restarting the server clears it. Ignore it.
