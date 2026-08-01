# Import Queue Tuning — Test Findings (01 Aug 2026)

## Test setup
- File: `scripts/test-import-20.csv` — 20 Indian logistics companies, columns `Company Name,City`
- Product: RydLoad (id 90001), user id 1
- Harness: `scripts/test-import-run.ts` (imports + drains batches exactly like the cron)

## Parse + dedupe result
```
parsed: column="Company Name" rows=20 skipped=0 dupInFile=0
fresh after dedupe against DB: 20 (0 already present)
created import job 1
```
Column auto-detected correctly; City mapped to location; no false skips.

## Batch timings (BATCH_SIZE=3, BATCH_DELAY_MS=400)
| Batch | Researched | Failed | Remaining | Duration | Per lead |
|---|---|---|---|---|---|
| 1 | 3 | 0 | 17 | 15.2s | 5.1s |
| 2 | 3 | 0 | 14 | 12.5s | 4.2s |
| 3 | 3 | 0 | 11 | 13.3s | 4.4s |

- 0 failures out of 9 leads researched
- avg batch 13.7s, avg ~4.6s/lead
- 20 leads = 7 batches

## Lead quality of the 9 researched
All 9 came back scored with a band, spread sensibly rather than all-hot:
2 hot (85), 6 warm (60-75), 1 cold (35). Fictional test names still produced
scores because the scorer falls back to industry-fit reasoning when web
research finds nothing — worth noting these are synthetic names, so real
company lists should yield richer research notes. Email/phone empty as
expected (contact enrichment / verified extraction are separate steps).

## Key conclusion — cron interval, not batch size, is the bottleneck
At 3 leads per 5-minute cron tick, 20 leads takes ~35 minutes and 100 leads
would take ~2.8 hours. The batch itself only uses 13.7s of the 180s
Cloud Run request budget, so there is ~12x headroom.

Recommended: raise BATCH_SIZE 3 -> 10 (est. ~46s/batch, still well under the
180s timeout) which brings 20 leads to 2 ticks (~10 min) and 100 leads to
~50 min. Keep the 5-min cron interval.

## Resend domain facts (from resend.com docs, for the setup guide)
### Production cron validated end-to-end
Cron `import-auto-research` (task YQf7qp2ivmBaXDzbwguJfR, `0 */5 * * * *`):

| Scheduled (UTC) | HTTP | Duration | Body |
|---|---|---|---|
| 16:21:52 | 200 | 1.4s | jobs=0 researched=0 |
| 16:27:29 | 200 | 1.0s | jobs=0 researched=0 |
| 16:35:13 | 200 | 0.7s | jobs=0 researched=0 |
| 16:42:52 | 200 | **9.1s** | **jobs=1 researched=3 failed=0** |

The 16:42 tick is the real proof: it found the live pending job on its own and
researched 3 leads with no browser open. 9.1s of the 180s budget.
Idle ticks cost ~1s, so the cron is cheap when there is nothing to do.

- Current env: `EMAIL_FROM=onboarding@resend.dev`, RESEND_API_KEY is a
  send-only restricted key (GET /domains returns 401 `restricted_api_key`),
  so domain setup must be done by the user in the dashboard, not via API.
- Statuses: not_started, pending, verified, partially_verified,
  partially_failed, failed (72h no records), temporary_failure.
- Records needed: DKIM TXT (`resend._domainkey`), SPF TXT (`send`), bounce MX (`send`).
- Verifies typically <15 min, up to 72h propagation; check with https://dns.email/
- Resend recommends a subdomain (e.g. outreach.example.com) over the root domain.
- DMARC: TXT on `_dmarc`, start `v=DMARC1; p=none; rua=mailto:...`, tighten later.
- Sources: resend.com/docs/dashboard/domains/introduction, /docs/add-a-domain,
  /docs/dashboard/domains/dmarc

## Tuning applied
- `BATCH_SIZE` 3 -> 10 in `server/importQueue.ts`
- Added `DRAIN_BUDGET_MS = 100_000`: the batch loop breaks before starting
  another lead once 100s have elapsed, so a run of slow leads leaves work
  pending for the next tick instead of being killed mid-lead at 180s.
- Cron interval left at 5 minutes.
- Expected throughput: ~120 leads/hour (was ~36/hour).
- Covered by a new test that freezes the clock past the budget and asserts the
  remaining leads stay pending.
