# Bug: phone number hidden in contact details

User report: "In the contact details the phone number searched is getting hidden"

Findings so far:
- LeadDetailPage.tsx (lines ~225-242): "Contact details" card renders dl rows for
  Email, Phone, LinkedIn, Website, Industry, Size, Location.
  Row: `<div className="flex gap-2"><dt ... w-20 shrink-0 ...>{k}</dt><dd className="break-all">{v || "—"}</dd></div>`
  → dd has break-all but flex parent has template min-width:0 default; should wrap, but
    values render as plain text (no tel: link). Possible issue: template customizes `.flex`
    to min-w-0; the dd may be clipped? Needs visual verification with a lead having a phone.
- LeadsPage.tsx leads table (lines ~548-606): NO phone/email column at all.
  Columns: checkbox, Company, Contact (contactName + jobTitle, hidden below md), Industry,
  Location, Rating, Score, Stage, Source. Discovered phone numbers only visible in CSV
  export or lead detail page → user likely means phone not visible in the leads list.
- Likely fix: (a) show phone/email under Contact cell in leads table, (b) ensure
  LeadDetailPage phone row displays fully (add tel: link, wrapping).
- todo.md has bug item under "## Bug fixes" (unchecked).
- Current checkpoint: ad400ac5. Tests: 64 passing. Dev server running.
- Old stale esbuild error about leadgenRouter.ts:399 in devserver.log is from Jul 25 — stale, ignore.

Screenshot findings (2026-07-30):
- LeadDetailPage /leads/90008: phone +91 87999 81684 DISPLAYS FINE in Contact details card.
- LeadsPage /leads: table has NO phone (or email) column at all → discovered phone numbers
  are "hidden" in the list view. This is the real user complaint.
- Fix plan: add phone + email under the Contact cell in the leads table (with tel:/mailto:
  links), so searched/discovered phone numbers are visible in the list. Also make phone
  clickable tel: link on LeadDetailPage for consistency.
