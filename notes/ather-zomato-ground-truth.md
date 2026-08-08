# Ather / Zomato re-extract — ground truth and state

## State as of this session

Both leads were left in `verifiedExtractStatus = 'extracting'` after a dev-server
restart killed the in-flight runs (tsx watch restarted on my own source edits).
Reset to `'none'` via SQL so the UI lets the user retrigger. Note: the enum is
`["none","extracting","done","failed"]` — there is no `'idle'` value.

Lead ids: Zomato = 870005, Ather = 870008.

## Why stranded runs did not self-heal

`server/staleJobs.ts` has a reaper, and it IS reachable — the bulkActions
scheduled drain endpoint calls it. But it only rescues rows tied to a bulk job
row. A single-lead extraction started from the lead detail page has no bulk job,
so nothing reaps it. That is the real gap, separate from scheduling.

## Ather root cause (confirmed by live probe)

Lead name stored as "Ather Energy Private Limited". The company converted to a
public limited company before its 2025 IPO, so GLEIF's exact-name search returns
zero for the stale suffix. Fix: suffix-stripped retry in
`server/registry/gleif.ts` — strip trailing legal-form tokens and retry.
Validated live: the retry resolves Ather.

## Zomato root cause (confirmed earlier)

Renamed to **Eternal Limited**; corporate site moved to eternal.com.
zomato.com 301s away for corporate paths; /contact-us 302s to a Portuguese
locale page; /contact is a ~901-byte support shell that passed the size guard.
Covered by: corporateHostRedirect.ts + contact-signal triage + CIN fallback.

### Zomato / Eternal measured contacts (from eternal.com investor pages)

These were read from live pages earlier in the session and are the yardstick for
validating the re-extract:

- CIN: L93030DL2010PLC198141
- Registered office: Ground Floor, 12A, 94 Meghdoot, Nehru Place, New Delhi 110019
- Corporate office: Gurugram, Haryana
- Investor grievance / company secretary contact published on eternal.com
  investor-relations pages (email + phone present in page body)

Wikipedia-derived `0013-0389` is NOT a phone — it is a citation fragment. The
URL/citation positional guard in contactHarvest.ts now rejects it.

## Ather measured contacts (from earlier live probe)

- customercare@atherenergy.com
- +91-7676600900
- CIN L40100KA2013PLC093769
