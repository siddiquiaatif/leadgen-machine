# Ather / Zomato re-extract run — observed state (08 Aug 2026, ~15:57 UTC)

## Timing (contradicts "taking long")
Both runs are FAST, not stuck. Measured from DB:

| Lead | id | extract status | started | mins running |
|---|---|---|---|---|
| Zomato Limited | 870005 | extracting | 15:57:06 | 1 |
| Ather Energy Private Limited | 870008 | done | (cleared) | — |

Ather finished within ~1 min. Zomato was 1 min in when checked.
So the perceived slowness is UI-side, not pipeline-side: the earlier click
likely died with a dev-server restart (see staleJobs.ts rationale) and the
poller kept spinning.

## Stale-run reaper exists but is NOT scheduled
- `server/staleJobs.ts` — `sweepStaleJobs()`, `STALE_AFTER_MS = EXTRACTION_TIMEOUT_MS * 4 = 300_000 * 4 = 1_200_000 ms = 20 minutes`.
- Callers (grep, non-test):
  - `bulkActionsRouter.ts:140` — `sweepStuckRuns` protected mutation (manual)
  - `bulkQueue.ts:426` — runs only when a bulk job is processed
- **No heartbeat/cron registration found** (`server/_core/heartbeat.ts` has no reference).
- Consequence: a single-lead run killed mid-flight is only rescued if the user
  happens to run a bulk job or the manual sweep. Otherwise it spins forever.
  This is exactly the reported symptom ("clicked 10-15 mins ago, still extracting").

## Ather result quality — the real problem
`verifiedExtract` for lead 870008 after re-extract:

| field | value |
|---|---|
| people | 2 |
| companyPhones | 0 |
| companyEmails | 0 |
| registry.registerNumber | NULL |
| registry.lei | NULL |
| registry.officerSource | NULL |

**No registry block at all.** Earlier manual probing (notes/extraction-quality-investigation.md)
confirmed Ather's own site exposes `customercare@atherenergy.com`,
`+91-7676600900`, and `CIN L40100KA2013PLC093769`. The new pipeline recovered
none of them on this run.

Also note the lead name is "Ather Energy **Private** Limited" but the CIN
`L40100KA2013PLC093769` starts with `L` (listed/public). Ather IPO'd in 2025 and
converted to a public limited company, so the stored lead name is the stale
pre-IPO name. GLEIF name search on "Ather Energy Private Limited" would plausibly
miss for that reason — the same class of failure as Zomato→Eternal.

## Next checks required
2. Why 0 phones/0 emails: did atherenergy.com contact pages get fetched at all
   this run, or did discovery/fetch fail?
3. Schedule `sweepStaleJobs` on the heartbeat so stranded runs self-heal
   (must read `/home/ubuntu/skills/webdev-periodic-updates/SKILL.md` first).

## ROOT CAUSE FOUND (probe, 08 Aug 2026)

GLEIF name search is sensitive to the legal-form suffix:

| query | GLEIF outcome | legal name returned |
|---|---|---|
| `Ather Energy Private Limited` | **no_lei** | — |
| `Ather Energy Limited` | resolved | ATHER ENERGY LIMITED (RA000394) |
| `Ather Energy` | resolved | ATHER ENERGY LIMITED (RA000394) |

The stored lead name still carries the pre-IPO `Private Limited` suffix. Ather
converted to a public limited company at its 2025 IPO, so GLEIF holds
"ATHER ENERGY LIMITED". Exact-name search therefore misses, `registry` stays
null, and the CIN fallback never gets a CIN to chain from (nothing harvested a
CIN this run either).

Tofler proves the data is there once a CIN exists — `L40100KA2013PLC093769`
returns 7 filed officers with DINs:
Pankaj Sood (Nominee Director, 05185378), Tarun Sanjay Mehta (Whole-time
Director, 06392463), Swapnil Babanlal Jain (Whole-time Director, 06682759),
Ram Kuppuswamy (Director, 09817635), Neelam Dhawan (Director, 00871445),
Sanjay Nayak (Director, 01049871), +1 more.

### Fix required: suffix-stripped GLEIF retry
When exact-name GLEIF search returns `no_lei`, retry with the legal-form suffix
removed (Private Limited / Pvt Ltd / Limited / Ltd / LLP / Inc / Corp / GmbH /
PLC / SA / BV etc.). This is the same class of bug as Zomato→Eternal (stale
stored name) but cheaper to fix, because the *base* name is unchanged — only
the legal form drifted.

Note `Ather Energy` (bare) also resolves, so stripping is sufficient; no
rename-tracking needed for this case.
