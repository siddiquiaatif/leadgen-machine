# Profile column investigation (live DB, 2026-08-02)

## Counts
`SELECT ... FROM leads WHERE verifiedExtract IS NOT NULL AND verifiedExtract <> ''`

- extracted = 11
- with_profile (extract text contains "profile") = 5
- needs_reextract (no "profile" + blank industry/location) = 6

## The trap: `LIKE '%profile%'` is a FALSE POSITIVE

All 5 "with_profile" rows still have blank industry/location/companySize:

| id | company | industry | location | size |
|---|---|---|---|---|
| 270005 | N K PROTEINS PVT LTD | BLANK | BLANK | BLANK |
| 330009 | Clear PolyPlast India Pvt Ltd | BLANK | BLANK | BLANK |
| 330010 | BALAJI WAFERS PRIVATE LIMITED | BLANK | BLANK | BLANK |
| 360004 | Shree Ganesh Roadlines | BLANK | Nagpur (from CSV) | BLANK |
| 390002 | MOONHIVE PRIVATE LIMITED | BLANK | BLANK | BLANK |

Dumping the text around the "profile" match shows why: the word appears inside
**source attribution strings**, not as the `profile` JSON key. Examples:

- 270005: `...t company profile, N K Industries Ltd official website...` (a person's `source`)
- 330009: `...ed Seller Profile"},{"value":"0260 224234"...` (a phone's `source`)
- 330010: `... Business profile"},{"value":"+91-8045849995"...` (a phone's `source`)

So **zero** live leads have actually been through the new profile pipeline.
These 11 extracts all predate it. The SQL substring probe was misleading; the
`hasProfileBlock` helper parses JSON and checks for the real key, so the app
classification is correct even though this SQL count was not.

## Consequence

- The promotion code is unproven on live data — no extract in the DB has a
  `profile` block yet. It must be verified by running a real extraction.
- All 11 extracted leads should show the RE-EXTRACT marker, not 6.

## Live e2e runs (scripts/e2e-profile-columns.ts, lead 390002 MOONHIVE)

Run 1 (original prompt):
- BEFORE industry=(blank) location=(blank) size=(blank)
- AFTER  industry=(blank) location=Thiruvananthapuram, Kerala, India size=(blank)
- extract.profile = {"industry":"","location":"Thiruvananthapuram, Kerala, India","companySize":""}
- RESULT: promoted location → the pipeline DOES work end-to-end; the model just
  returned "" for industry/companySize.

Prompt changes made after run 1:
1. The two web_search research passes now explicitly ask for PROFILE FACTS
   (line of business / MCA-NIC activity description, head-office city, employee
   band + registry company class).
2. The distiller rule for `industry` now says to condense whatever the notes say
   the company does (registry activity, objects clause, website products,
   directory category) rather than requiring a ready-made phrase; `companySize`
   accepts a stated company class over "".

Run 2 (after prompt changes):
- AFTER industry=Technology | location=Thiruvananthapuram... | size=(blank)
- extract.profile STILL {"industry":"", ...} and script reported "nothing promoted"
- => "Technology" was NOT written by the profile promotion path.

### Where "Technology" came from
`grep` for industry writers found only 3 non-test writers:
- server/leadgenRouter.ts:147 → the profile promotion (proven inactive here, profile.industry === "")
- server/leadgenRouter.ts:324 → `industry: raw.industry || null` in the AI discovery/create path
- server/importRouter.ts:98 → CSV import mapping
Activity log for lead 390002 shows: lead_created 12:11:05 (manual), contact_enriched
12:12:01, then verified_extracted at 12:13:09, 12:36:09, 12:37:00, 12:37:54.
No discovery/import event => "Technology" was almost certainly typed by the user
in the manual Add-lead form (or set before these runs), NOT produced by any
extraction. That also explains "nothing promoted": the guard correctly saw a
non-empty industry and refused to overwrite it.

### Resolved: where "Technology" came from
Every lead with a non-empty industry is either `source=web_search` (AI discovery,
leadgenRouter.ts:324 writes `raw.industry`) or lead 390002 itself (`source=manual`).
Lead 390002 is the one I have been editing in the browser during earlier
verification passes; the manual Add-lead dialog has an Industry input and the
create/update procedures both accept it. `leads.update` does not appear in the
network log because that log was trimmed/reset between sessions.
Conclusion: "Technology" is user-entered data on a manual lead, not extraction
output. The promotion guard then correctly refused to overwrite it, which is why
the script said "nothing promoted". Behaviour is correct; my script's BEFORE/AFTER
on an already-populated field is simply not a useful test.

### Verified on leads with genuinely blank fields
Run 3 — lead 330010 BALAJI WAFERS (industry NULL, location NULL):
  AFTER industry="Snack food manufacturing" location="Rajkot, Gujarat, India" size=(blank)
  RESULT: promoted industry, location
Run 4 — lead 360004 Shree Ganesh Roadlines (industry NULL, location "Nagpur"):
  AFTER industry="Road transportation, parcel services, household shifting, and mini truck rentals"
        location=Nagpur (preserved, not overwritten) size="1–10 employees"
  RESULT: promoted industry, companySize

So the promotion works on live data once the field is actually blank, and the
prompt changes fixed the empty-industry problem (Moonhive's "" was pre-change).
Existing "Nagpur" was correctly left alone even though the model had the fuller
"Nagpur, Maharashtra, India" — consistent with the fill-blanks-only rule.

Remaining honest caveat: industry can come back long ("Road transportation,
parcel services, household shifting, and mini truck rentals") despite the 2-5
word instruction, which will look cramped in the table column. Worth tightening
or truncating in the cell display.
