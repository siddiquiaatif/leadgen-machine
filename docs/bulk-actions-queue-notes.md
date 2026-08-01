# Bulk action queue — design notes (01 Aug 2026)

## Bug (user report, screenshot of leadg.manus.space/leads)
68 leads selected via select-all. Bulk bar shows "68 SELECTED" but these four
buttons render disabled:

| Button | Cap in LeadsPage.tsx |
|---|---|
| Research | `selCount > 15` |
| Start sequence | `selCount > 10` |
| Find contacts | `selCount > 8` |
| Extract verified | `selCount > 8` |

Export selected / Move to stage / Delete stay enabled (plain DB ops, fast).

Caps were added because each lead is a web-grounded LLM call (~4.6s measured)
and a synchronous mutation over 68 leads would exceed the 180s Cloud Run
request budget. Protection is correct; the dead end is the bug.

## Chosen fix
Reuse the import queue pattern, generalised to bulk lead actions:
- new `bulk_jobs` table: kind (research|enrich|extract|sequence), leadIds JSON,
  cursor/counters, status, userId, productId
- `drainBulkJob` mirrors `drainImportJob`: BATCH_SIZE per call, 400ms spacing,
  DRAIN_BUDGET_MS=100s early stop, inFlight guard
- cron POST /api/scheduled/bulkActions for continuation after tab close
- opportunistic drain while the client polls, same as imports
- LeadsPage: remove hard `disabled` caps; large selections create a job and show
  progress instead of greying out

Existing per-action synchronous procedures stay for small selections (instant
feedback, no job overhead).

## Reference constants (server/importQueue.ts)
BATCH_SIZE=10, BATCH_DELAY_MS=400, DRAIN_BUDGET_MS=100_000
Import cron: task YQf7qp2ivmBaXDzbwguJfR, `0 */5 * * * *`
Followups cron: task iAEVDCPd3nNB4z3hoJp7Pw, `0 0 4 * * *`

## Implementation facts
`bulk_jobs` table created (migration drizzle/0006_goofy_triton.sql, applied).
Columns: kind enum(research|enrich|extract|sequence), leadIds TEXT (JSON array),
cursor, totalCount, doneCount, failedCount, skippedCount,
status enum(queued|running|paused|done|failed), lastError, lastBatchAt,
finishedAt.

db helpers added: createBulkJob, updateBulkJob, getBulkJob, listBulkJobs,
listActiveBulkJobs, listUnfinishedBulkJobs.

Per-lead workers reused (now exported from server/leadgenRouter.ts):
- research  → runResearchAndScore(userId, leadId)      (already exported)
- enrich    → runContactEnrichment(userId, leadId)     (awaited, not fast-return)
- extract   → runVerifiedExtraction(userId, leadId)    (awaited, not fast-return)
- sequence  → startSequenceForLead(userId, leadId), skip if db.hasSequence()

Important: the queue must AWAIT the real work (runX), not the fast-return
startX wrappers, otherwise the batch finishes instantly and fires hundreds of
concurrent LLM calls.

Old sync caps in leadgenRouter (kept for small selections):
research.runBulk max 15, enrichment.runBulk max 8,
enrichment.extractVerifiedBulk max 8, sequences.startBulk max 10.
