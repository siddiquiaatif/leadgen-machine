# Verified-contacts filter + bulk progress (02 Aug 2026)

## Existing BulkJobProgress (client/src/components/leadline/BulkJobProgress.tsx)
Already substantial — do NOT rebuild from scratch, extend it:
  * Polls `leadgen.bulkActions.listActive` every 4s while jobs exist, 15s otherwise.
  * Already has a segmented 1.5px-tall bar: done (primary) / skipped (muted) / failed (destructive).
  * Already shows `processed/total leads · N done · N failed · N skipped`, a STATUS chip
    (QUEUED/RUNNING/PAUSED/COMPLETE/FAILED), Pause/Resume/dismiss buttons.
  * Self-nudges the queue: useEffect calls `drain.mutate` 400ms after each processed change,
    and invalidates `leads.list` on success (so the table fills in live).
  * Survives reload because state lives in the `bulk_jobs` table, not React.

Gaps worth closing for the user's "visual progress bar / loading state" ask:
  1. The bar is only 1.5px (`h-1.5`) and sits below the text — easy to miss. Make it taller
     and add a big percentage readout.
  2. No percentage number anywhere.
  3. `listActive` presumably only returns unfinished jobs, so a COMPLETE state may never be
     visible — the strip likely just vanishes. Need to confirm and, if so, keep finished jobs
     visible briefly with a completion summary.
  4. The leads being processed have no per-row loading indication in the table itself.
  5. No ETA. batchSize + elapsed time can give a rough remaining estimate.

## Confirmed backend facts (bulkActionsRouter.ts shape(), db.listUnfinishedBulkJobs)
`listActive` = `listUnfinishedBulkJobs` = status IN (queued, running, paused) ONLY.
  → CONFIRMED gap 3: a job that reaches `done`/`failed` disappears from the strip
    instantly, so the user never sees a completion state. `bulkActions.list`
    (limit<=50, finished included) is the procedure to use for that.
`shape()` already returns everything needed — no backend change required:
  id, productId, kind, label, status, total, processed, remaining,
  doneCount, failedCount, skippedCount, **percent** (already computed!),
  batchSize, lastError, lastBatchAt, createdAt, finishedAt.
So: `percent` exists server-side already; the UI just never displays it.
`createdAt` + `processed` give a real throughput-based ETA client-side.

## Plan
A. Filter: add a "Verified contacts" filter to the LeadsPage toolbar, driven by the
   existing shared `verifiedSummary` helper so the predicate matches what the
   expanded row and the Excel export show. Options: Any / Has verified contacts /
   Has phone / Has email / Not extracted yet. Must feed selectAll + export.
B. Progress: switch the strip to `bulkActions.list`, show finished jobs until
   dismissed, add a big percent readout, a taller bar, and a throughput ETA.

## VERIFIED (screenshot /leads @1280, after wiring filter)
- The filter select renders in the toolbar and the predicate typechecks clean.
- BUG: the trigger shows BOTH the label and the long hint text, overflowing the
  190px trigger ("ANY VERIFICATI…" with "ALL LEADS, REGARDLESS OF VERIFICATION
  STATE." wrapping outside the box). Cause: shadcn `SelectValue` mirrors the
  entire selected `SelectItem` children, and I put the hint inside the item.
  FIX: keep items label-only; move the hint to a separate line under the toolbar
  (or item-level `title`), so the trigger shows just the label.
- Also confirmed live data for the progress work: one lead ("Shree Ganesh
  Roadlines") shows the inline EXTRACTING indicator, and "Research all (16)"
  means 16 unresearched leads exist for RydLoad.

## VERIFIED (screenshot /leads @1280, after label-only fix)
- Trigger overflow FIXED: it now shows a single line "ANY VERIFICATI…" with the
  shield icon, inside the box. Minor: still ellipsised at 190px. Labels are
  uppercased by `font-mono-label`, so "Any verification" needs ~200px. Shorten
  the labels instead of widening (toolbar is already 5 controls + sort).
- Also VERIFIED: Shree Ganesh Roadlines finished extracting between the two
  screenshots and now shows `2P · 4T · 2E` with a chevron — the extraction
  worker and the counts badge both work on live data.

## VERIFIED (screenshot /leads @1280, shortened labels)
- Trigger now reads "ANY CONTACTS" in full, no ellipsis, shield icon intact.
  Filter control is DONE visually; still need to exercise a non-"any" option in
  the real browser to confirm the row count line and predicate behave.
- NEXT: the progress work in BulkJobProgress.tsx (percent readout, taller bar,
  ETA, and keeping finished jobs visible via `bulkActions.list`).

## BulkJobProgress.tsx exact current structure (re-read, 145 lines)
- `STATUS_META` (l.9-15): queued/running/paused/done/failed → label + class + Icon
  (+`spin` for running). done="COMPLETE", failed="FAILED" already defined.
- `BulkJobProgress({productId})` (l.24-38): query `bulkActions.listActive`,
  refetchInterval 4000 when jobs exist else 15000; returns null when empty;
  maps jobs → `BulkJobRow`.
- `type Job = RouterOutputs["leadgen"]["bulkActions"]["listActive"][number]`(l.40)
- `BulkJobRow` (l.42-145): mutations drain/pause/resume/dismiss, each
  invalidating `bulkActions.listActive` (drain also invalidates `leads.list`).
  useEffect nudge at l.67-71 (400ms timeout, deps active/isPending/id/processed).
  donePct/failPct/skipPct at l.73-75. Header row l.79-122 (status pill, label,
  counts text, Pause/Resume + dismiss X). Bar l.123-136 = h-1.5 three-segment
  flex. Footer hint l.137-142.

### Changes to make
1. Switch both the query and every `invalidate()` to `bulkActions.list`
   (finished jobs included) — must update all 5 call sites.
2. Header: add a large `{job.percent}%` readout; keep counts.
3. Bar: taller (h-2.5), plus an indeterminate shimmer while running so it is
   visibly "loading" even when a batch is slow.
4. ETA from `createdAt` + `processed` throughput; hide when processed===0.
5. Finished jobs: keep visible with COMPLETE/FAILED state + a Dismiss button,
   and invalidate `leads.list` when a job first reaches a finished state so the
   table shows the new extracts without a manual refresh.

## VERIFIED router facts (server/bulkActionsRouter.ts, re-read)
- `shape()` already returns everything needed: `percent` (rounded processed/total),
  `remaining`, `doneCount/failedCount/skippedCount`, `batchSize`, `lastError`,
  `lastBatchAt`, `createdAt`, `finishedAt`, `label`, `status`, `kind`.
- `list` EXISTS: input `{productId?, limit(1..50, default 20)}` → finished included.
- CAVEAT: `dismiss` does NOT delete the job; it marks it done/failed +
  `finishedAt`. So with `list` a dismissed job would REAPPEAR (it is still one of
  the recent 20). Therefore: keep `listActive` as the source of truth for the
  live strip, and instead track finished jobs client-side — remember ids seen as
  active, then fetch their final state via `list` and allow local dismissal via
  a `useState` set. Simpler + no server change: keep `listActive`, and when a job
  DISAPPEARS from listActive, show a local "completed" summary card built from
  the last snapshot we held, dismissible locally.
- `kind` values: research | enrich | extract | sequence.

## VERIFIED implementation state (typecheck + tests)
- `BulkJobProgress.tsx` rewritten: exported `estimateRemaining()`, `ProgressBar`
  (h-2.5, 3 segments, role=progressbar + aria-valuenow, `.bulk-progress-sweep`
  overlay while active), big `{percent}%` readout, counts line with "N to go",
  and `FinishedJobRow` driven by a `useRef<Map>` of last-seen snapshots +
  `useState` list, locally dismissible, capped at 3. Finishing a job also
  invalidates `leads.list`.
- `.bulk-progress-sweep` + `@keyframes bulk-progress-sweep` appended to
  index.css OUTSIDE `@layer utilities`, gated by `prefers-reduced-motion:
  no-preference`.
- Poll interval tightened 4000 → 3000ms while jobs exist.
- TESTS PASS: `server/bulkEta.test.ts` (7) + `server/verifiedFilter.test.ts` (17)
  = 24 passed. Typecheck clean.

## BROWSER VERIFIED — filter (live /leads, 02 Aug)
- Dropdown lists all 8 options, each with its own hint as a tooltip:
  Any contacts / Verified only / Has phone / Has email / Mailbox proven /
  Has director / Extract run / Not extracted.
- Selecting "Verified only" narrows 68 → 6 rows: Deccan Cargo Movers,
  Shree Ganesh Roadlines, BALAJI WAFERS, Clear PolyPlast, Infra Fine Foods,
  growmaxindia. Every surviving row has a counts badge + expand chevron.
- Hint banner renders: "VERIFIED ONLY  At least one verified phone or usable
  email — a lead you can contact today.  6 of 68 leads" with a Clear button.
- Trigger label reads "VERIFIED ONLY" (no overflow).
- "Not extracted" → 62 of 68 leads, banner reads "Verified extraction has not
  run yet — select these and run Extract verified. 62 of 68 leads". 6 + 62 = 68,
  so the two predicates partition the set exactly as intended.
- Note: one row (N K PROTEINS) shows the inline EXTRACTING chip, i.e. a job is
  already mid-flight against the DB from an earlier run.

## BROWSER VERIFIED — progress strip (live job, 02 Aug)
- Selected all 62 "Not extracted" leads → the bulk toolbar offered
  "Extract verified (62) ↻" with the background-job hint. Clicking it created a
  job immediately (no timeout).
- Progress strip renders directly under the filter banner:
  `RUNNING | Extract verified info | 0%` on the first line (percent is large and
  in the primary colour), then the taller bar, then
  `0/62 leads   0 done · 62 to go`, then the footer
  "Runs 4 leads at a time — safe to close this tab, the scheduler keeps going."
- Controls present: PAUSE plus a dismiss X titled "Stop this job and hide it".
- The filter banner recount is live: it dropped 62 → 61 as the first lead
  transitioned out of the not-extracted set, i.e. the predicate re-evaluates on
  each `leads.list` invalidation from the drain nudge.
- ETA line is intentionally hidden while processed === 0 (no throughput yet).
- ADVANCES LIVE: after ~90s the strip re-rendered to `2%`, bar visibly filled a
  sliver, counters `1/62 leads   1 done · 61 to go`. DB agrees:
  `30001 | extract | running | cur=1 | total=62 | done=1 | failed=0`.
  So poll → DB → UI is wired correctly end to end; the 4s `listActive` poll is
  the only request driving it (91 calls logged, no request storm).
- REMAINING: pause the demo job so it stops burning extraction calls, then
  full suite + checkpoint.

## BUG FOUND — job 30001 self-completed after 1 of 62 leads
Observed: strip went RUNNING 1/62 (2%) → "COMPLETE — 1 of 62 done" with only a
Dismiss button. DB confirms:
`30001 | done | cur=1 | total=62 | done=1 | failed=0 | skipped=0 | err=-`
so nothing errored — the row was deliberately marked done at cursor=1.

Suspects (all in server/, read this iteration):
- `bulkQueue.drainBulkJob` only marks done when `cursor >= ids.length`, and
  ids.length is 62 here, so it is NOT the finisher.
- `bulkActionsRouter.dismiss` sets
  `status: job.doneCount > 0 || job.cursor > 0 ? "done" : "failed"` with NO
  guard against a still-running job. Any dismiss click (or a stray call from the
  strip's own X / an unmount effect) instantly buries a live job as "done" even
  with 61 leads left. This matches the symptom exactly: status flipped without
  cursor advancing, no error recorded.
- The pause click I attempted at 11:42 hit a stale element index and the DOM had
  already re-rendered — a strong hint the click landed on the neighbouring
  dismiss X, i.e. the reachable trigger for the bug.

### Root cause (confirmed by reading BulkJobProgress.tsx)
TWO independent defects, both of which fake completion:

1. `bulkActionsRouter.dismiss` sets `status: cursor > 0 ? "done" : "failed"`
   with no check that the job actually reached the end. My stale-index click at
   11:42 landed on the row's X (the Pause and X buttons sit adjacent in the same
   `ml-auto` group), which stopped a 62-lead job and recorded it as "done" at
   cursor=1. That is what the DB row shows.
2. `BulkJobProgress.FinishedJobRow` then renders any job that drops out of
   `listActive` as "COMPLETE" and hard-overrides the bar to
   `{ processed: job.total, percent: 100, remaining: 0 }`. So even a job that
   stopped at 1/62 is drawn as a full 100% bar. The "1 of 62 done" line is the
   only honest part of that card.

Fix plan:
- `dismiss`: never fabricate "done". Only hide genuinely finished jobs; for an
  active job mark it a distinct cancelled/paused state and keep real counts.
- `FinishedJobRow`: drop the 100% override — draw actual processed/percent, and
  label partial outcomes as stopped/incomplete rather than COMPLETE.
- Separate the X from Pause (or require confirm) so one mis-click cannot kill a
  long job.
- vitest: dismiss on a running job must not report it completed; a partially
  processed job must not render as 100%.
