# Heartbeat live state (verified 08 Aug 2026, `manus-heartbeat list`)

Three jobs registered and enabled. No new schedule needed for the reaper.

| Name | Path | Cron | Last run |
|---|---|---|---|
| `bulk-actions-drain` | `/api/scheduled/bulkActions` | `0 * * * * *` (every minute) | 2026-08-08T16:05:39Z |
| `outreach-followups` | `/api/scheduled/followups` | `0 0 4 * * *` (daily 04:00 UTC) | 2026-08-08T04:08:39Z |
| `import-research-drain` | `/api/scheduled/importResearch` | `0 * * * * *` (every minute) | 2026-08-08T15:58:26Z |

`registerSchedule` / `defineSchedule` appear nowhere in `server/*.ts` — schedules are
registered with the platform scheduler, not declared in code. So nothing needed adding.

## Reaper conclusion (supersedes notes/reaper-scheduling-*.md)

`sweepStaleJobs()` is called at the top of the bulk-actions drain, which the table above
confirms fires every minute and ran 21 seconds before this check. The reaper is therefore
already scheduled and already covers single-lead runs (it clears `verifiedExtractStatus`
and `enrichmentStatus` regardless of whether a bulk job row exists).

No code change was required for phase 2. The duplicate helper I had begun adding to
`staleJobs.ts` was reverted.

## Why Ather/Zomato stranded anyway

The reaper's threshold is longer than the time the rows sat, and the runs died from a
dev-server restart mid-extraction (in-process async work, no durable queue row), so there
was no bulk job for the drain to fail and the status columns stayed `running` until the
threshold elapsed. Both rows were manually reset to `none` via SQL so they can be
retriggered cleanly.
