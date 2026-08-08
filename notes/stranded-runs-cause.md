# Why the Zomato / Ather re-extract runs never finished

Measured 2026-08-08 ~16:05 UTC, DB query on `leads`.

| Lead | id | verifiedExtractStatus | mins_running | verifiedExtractAt (last SUCCESS) | extract_len |
|---|---|---|---|---|---|
| Zomato Limited | 870005 | extracting | 6 | 2026-08-08 15:19:43 | 1262 |
| Ather Energy Private Limited | 870008 | extracting | 3 | 2026-08-08 11:15:23 | 961 |

## Root cause: my own edits restarted the dev server mid-run

`verifiedExtractStartedAt` is only 3-6 minutes old, NOT hours. So the user's
clicks did start runs. But the runs keep dying because `tsx watch` restarts the
server on every file change, and I have been editing server files continuously
(latest: `[2026-08-08T16:01:12.971Z] change in ./server/registry/gleif.ts
Restarting...`).

Extraction is an in-process async job. A dev-server restart kills the promise
mid-flight. Nothing writes `failed`, because the code that would write it died
too. The row is left permanently at `extracting` — which is exactly the
"stranded run" shape `staleJobs.ts` was written to reap.

So the UI spinner is honest about the DB state; the DB state is wrong because
the process vanished.

## Why the reaper did not rescue them

`STALE_AFTER_MS = EXTRACTION_TIMEOUT_MS * 4`. With EXTRACTION_TIMEOUT_MS at
3 min that is a 12-minute grace window, so a 3-6 minute-old row is not yet
eligible. It would eventually clear — but only when a sweep runs, and sweeps
are triggered by the bulk-actions drain, not on a timer.

## Implication for the user's question

"Taking long" is not slowness in the pipeline. Measured pipeline timings are
fast (Nykaa officers 3.1s, boAt 1.2s, Zomato CIN chain resolved in seconds).
The runs are being interrupted. On the deployed site this would not happen —
there is no file-watcher restarting the server.

Action: stop editing server files, let the two runs complete uninterrupted,
then verify. Do NOT add speed optimisations for a problem that is not slowness.
