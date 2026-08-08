# Diagnosis: Zomato / Ather re-extract "taking long" (08 Aug 2026, ~15:57 UTC)

## DB state at time of check

| Field | Zomato Limited (id 870005) | Ather Energy Pvt Ltd (id 870008) |
|---|---|---|
| website | https://zomato.com | https://atherenergy.com |
| researchStatus | done | done |
| enrichmentStatus | done (started 15:49:03) | done (started 15:54:20) |
| verifiedExtractStatus | **extracting** (started 15:57:06) | **done** |
| verifiedExtractAt | 15:19:43 (previous run) | 11:15:23 (previous run) |
| extractLen | 1262 | 961 |
| minsSinceStart | 0 | NULL |

dbNow = 2026-08-08 15:57:31.

## Key findings

1. **Neither run is hung.** Zomato had been extracting for ~25 SECONDS at check time,
   not minutes. Ather already returned `done`.
2. **The real cause of the perceived stall: dev-server restarts.** devserver.log shows
   tsx watch restarting on EVERY file save during this session:
   15:34:09, 15:35:37, 15:35:56, 15:36:23, 15:36:35 (ELIFECYCLE crash + respawn),
   15:37:19, 15:37:30, 15:39:27, 15:39:58, 15:42:13, 15:47:19, 15:47:56,
   15:48:54, 15:49:21, 15:49:59.
   Extraction runs IN-PROCESS (not a durable queue), so every restart silently kills
   any in-flight extraction. The row keeps `verifiedExtractStatus='extracting'` forever
   because nothing survives to write the terminal state. The UI then shows a spinner
   with no timeout.
3. **Corroborating client error**: browserConsole.log at 15:41:59 shows
   `[API Query Error] Failed to fetch` — the client losing the server mid-restart.
4. `verifiedExtractAt` for both leads still holds the OLD timestamps (15:19 / 11:15),
   and extractLen is small (1262 / 961 bytes) — consistent with the pre-fix extracts,
   i.e. the new pipeline's results had not yet been committed.

## Structural defect exposed (independent of dev restarts)

There is **no stale-run reaper**. If a process dies mid-extraction (restart, crash,
deploy, OOM), the lead is stranded in `extracting`/`enriching` permanently:
- No timeout on the status.
- No startedAt-based expiry check on read.
- UI spinner never resolves, so the user cannot retry without manual DB intervention.

This will also happen in production on any redeploy that lands mid-extraction.

## Fix plan

1. Reap stranded runs: on lead read/list, treat `extracting`/`enriching` older than a
   threshold (e.g. 10 min) as `failed` with a "run interrupted" reason, so the UI shows
   a retry affordance instead of an eternal spinner.
2. Clear the two currently-stranded rows so the user can re-run.
3. Show elapsed time next to the spinner in the UI so a slow run is visibly progressing
   rather than indistinguishable from a dead one.
4. Stop editing server files while the user is running extractions (process discipline,
   not code).

## Note on smtpProbe

`[smtpProbe] port 25 unusable from this host` — expected in sandbox; egress filtered.
DNS/MX verdicts unaffected. Not related to this issue.
