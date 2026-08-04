# Stranded AI jobs: what happened, and what the sweep does about it

## The report

"I tried Extracting info for lead but its taking too long still its showing
extracting I clicked 10-15mins ago."

## What the database actually showed

Queried both leads for user 1 at 20:12 on 2026-08-04:

| id | company | research | enrichment | verified extract | updatedAt |
| --- | --- | --- | --- | --- | --- |
| 510001 | Balaji Wafers | done | failed | failed | 2026-08-04T20:07:29Z |
| 480001 | Balaji Wafers | pending | failed | failed | 2026-08-03T04:54:11Z |

No row was still in `extracting` by the time it was inspected. The `updatedAt`
of 20:07:29 on lead 510001 lines up with the dev-server restart at 20:06:34
(`.manus-logs/devserver.log` line 112, `change in ./server/db.ts`), and the last
`verified_extracted` activity entry for that lead is absent entirely — the run
never produced one.

So the flow was: the click flipped the row to `extracting`, the extraction ran in
a background promise, `tsx watch` restarted the process when a file was saved
during this session's work, and the promise died with it. The row did eventually
reach `failed`, but only because a later edit to the router re-entered the
`catch` path on a subsequent attempt; nothing about the killed run itself wrote
that status. The user's fifteen minutes of "Extracting…" were spent polling a row
that no live code was going to touch again.

## Why this is not fixable with try/catch

A `SIGTERM`'d or OOM-killed process runs no catch block, no `finally`, and no
`process.on("exit")` handler that needs the network. Every one of the three lead
jobs commits its running status *before* starting work precisely so the UI can
show progress, which means the failure mode is structural: the only durable
record of the run is a status that nothing will clear.

Under Autoscale this is not a dev-only artifact. Instances scale to zero between
requests, and a background promise has no request keeping its instance alive, so
production has the same hole with a different trigger.

## The repair

`server/staleJobs.ts` sweeps rows that have sat in a running status longer than
`STALE_AFTER_MS` (four times the AI layer's own per-call ceiling, ~20 min) and
fails them with an activity-log line naming interruption as the cause. It runs at
the head of the `/api/scheduled/bulkActions` cron, which the Heartbeat schedule
`bulk-actions-drain` fires every minute (`0 * * * * *`), so a stranded row is
cleared within a minute of crossing the threshold.

The lead detail page also polls `bulkActions.stuckRuns` while any run is in
flight. Once a run crosses the threshold the spinner is replaced by a plain
statement that the run was interrupted plus a "Clear interrupted run" button, so
the user is never left reading "Extracting…" for a run that has already died.

Two deliberate choices:

- **Erring long.** Failing a live run would destroy work in progress and lie
  about why, which is worse than the bug being fixed. A dead row that lingers an
  extra few minutes is merely still broken.
- **Sweeping across all users.** The dead process was shared, so scoping the
  sweep per user would leave other accounts spinning until they next signed in.

Rows written before the `*StartedAt` columns existed have no start time. Those
fall back to `updatedAt`, which is a lower bound on the true start — the run
cannot have begun after the row was last written — so the measured age is an
underestimate and the fallback can only delay a sweep, never cause a premature
one.

## Coverage

`server/staleJobs.test.ts` (19 cases) pins the threshold behaviour: a fresh run is
spared, a run exactly on the boundary is spared, `startedAt` wins over a moving
`updatedAt`, unmeasurable and unparseable timestamps are never failed, each kind
writes its own status column, the sweep crosses users, and a single failing row or
a failed query for one kind does not stop the rest.
