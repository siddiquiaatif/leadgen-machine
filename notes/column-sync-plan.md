# Blank columns + table/detail sync — investigation

## Blank columns

The leads table renders these cells:

| Column | Source |
|---|---|
| Industry | `lead.industry` |
| Location | `lead.location` |
| Rating | `extractRating(lead.sourceDetail)` — regex over a Places string |

Verified extraction (`runVerifiedExtraction`, leadgenRouter.ts:112) promotes only
`email`, `phone`, `contactName`, `jobTitle`, `website` into the lead row.
`VerifiedExtract` (verifiedExtraction.ts:66) has no industry/location/size field
at all — the LLM is never asked for them, so nothing can populate those columns.

So the blank Industry/Location cells are NOT a sync bug: the data is never
collected. Leads that do show a location got it from CSV import or Places
discovery.

Rating is Places-only by design (a Google Places rating). Manual/CSV leads have
no Google listing, so "—" is honest there — do NOT invent a rating.

## Fix direction

1. Ask the extraction LLM for `industry`, `location` (HQ city/region) and
   `companySize`, add them to `RawExtract` + `VerifiedExtract`.
2. Promote them into empty lead fields in `runVerifiedExtraction`, same
   "only fill blanks, never overwrite user data" rule as email/phone.
3. Registry lookups already carry real region/activity data — prefer that over
   the LLM when a registry match exists.

## Sync

Both views read the same DB row, so there is no divergent-write bug. The problem
is *staleness*, and it is asymmetric:

| | Query | Polls while extracting? | Invalidates the other view? |
|---|---|---|---|
| Table (`LeadsPage`) | `leads.list` | **No** | n/a (list is what it reads) |
| Detail (`LeadDetailPage`) | `leads.get` + `leads.list` | Yes, 4s | Yes — `invalidateAll()` hits `leads.list` |

Consequences:

1. **Table → detail**: table starts extraction, invalidates `leads.list` once
   (immediately, while status is still `extracting`), then never polls. The row
   stays stale until a manual reload. If the detail page is open in another tab
   it polls itself, so detail eventually updates — hence "extracted from the
   table doesn't show up".
2. **Detail → table**: `invalidateAll()` does invalidate `leads.list`, but
   React Query only refetches *active* queries; the leads table is unmounted
   while you sit on the detail page. It is marked stale and refetches on
   remount — unless the cached data is still considered fresh, in which case
   you see the old row.

Fix: give `leads.list` the same status-driven polling the detail page has, so
any in-flight extraction (started from either view, or by the bulk queue)
converges on both pages without a manual refresh.

## What was implemented

Columns:
- `VerifiedExtract.profile` (industry / location / companySize) added to the
  type, LLM system prompt and JSON schema.
- `cleanProfileValue()` drops model non-answers ("Unknown", "N/A", "—") so a
  blank cell stays honestly blank instead of showing the word "Unknown".
- `runVerifiedExtraction` promotes profile fields into empty lead columns only,
  matching the existing never-overwrite rule for email/phone/contactName.
- Rating deliberately left as-is: it is a Google Places rating, so "—" on a
  CSV/manual lead is correct and must not be invented.

Sync:
- `leads.list` now polls every 4s while any row is `enriching` / `extracting` /
  `researching`, and uses `refetchOnMount: "always"`.
- Table-initiated bulk actions also invalidate `leads.get` (the detail cache).
- `BulkJobProgress` invalidates both caches each time a job's `processed`
  count advances, so rows fill in batch by batch.

## Live-data check (why the fix alone is not enough)

131 leads total:
- industry: 84 NULL, 15 empty string, 32 set
- location: 11 NULL, 15 empty string, 105 set
- 11 leads already have a `verifiedExtract`, and ALL 11 still have a blank
  industry (7 also blank location, 11 blank company size)

So the code fix only helps leads extracted from now on. The 11 already-extracted
leads keep blank columns forever unless they are extracted again, and the user
has no way to know that — from the UI they look "done".

Two consequences to handle:
1. Empty string vs NULL: the fill guard is `!lead.industry`, which is falsy for
   both, so that part is already correct. Worth a regression test since `''`
   is real in this DB.
2. Stale extracts need a visible, honest re-extract path rather than a silent
   backfill. Do NOT invent values via SQL — an UPDATE cannot know a company's
   industry. The re-extract must go through the same verified pipeline.
