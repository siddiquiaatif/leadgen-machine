import type { Request, Response } from "express";
import * as db from "./db";
import { sdk } from "./_core/sdk";
import { notifyOwner } from "./_core/notification";
import { runResearchAndScore, runFullEnrichAndExtract } from "./leadgenRouter";

/**
 * Feature 28 — background auto-research queue for bulk company imports.
 *
 * Imports create leads immediately (fast, synchronous) and leave them with
 * `researchStatus = "pending"`. This module drains that backlog in small,
 * rate-limited batches so a few hundred rows can be processed without ever
 * exceeding a single request's time budget.
 *
 * It is driven by two triggers, both idempotent:
 *   - the Heartbeat cron POST /api/scheduled/importResearch (steady drip)
 *   - the frontend polling importJobs.status (opportunistic drain while the
 *     user is watching the progress bar)
 */

/**
 * Leads researched per drain call.
 *
 * Tuned against measured production timings (see docs/import-queue-tuning-notes.md):
 * a web-grounded research + score call averages ~4.6s per lead, so 10 leads is
 * ~46-50s — comfortably inside the 180s Cloud Run request budget while still
 * leaving room for a slow outlier. At the 5-minute cron cadence this drains
 * ~120 leads/hour instead of the ~36/hour the previous value of 3 allowed.
 */
/**
 * Reduced from 10 to 3 because each lead now runs the full three-step pipeline:
 *   research + score (~4.6s) + Find Contact Info (~26s) + Extract Verified Info (~40s)
 *   ≈ 70s per lead.
 * 3 leads × 70s = ~210s which is within the DRAIN_BUDGET_MS guard (100s hard stop
 * per batch), so at most 1 lead completes per budget window.  The cron fires every
 * 5 minutes, giving ~12 leads/hour — reasonable for a background import queue.
 * Increase this only if per-lead timings improve significantly.
 */
export const BATCH_SIZE = 3;
/** Pause between leads inside a batch, to stay friendly to the upstream LLM API. */
export const BATCH_DELAY_MS = 400;
/**
 * Hard stop for a single drain call. If a batch is running unusually slow we
 * stop early and leave the rest pending rather than risk the request being
 * killed mid-lead by the platform's 180s timeout.
 */
export const DRAIN_BUDGET_MS = 100_000;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Guard so concurrent pollers don't double-process the same job. */
const inFlight = new Set<number>();

export interface DrainResult {
  jobId: number;
  researched: number;
  failed: number;
  remaining: number;
  status: "queued" | "researching" | "done" | "failed" | "importing";
  skipped?: "busy" | "not-queued";
}

/**
 * Research up to `batchSize` pending leads of one import job, then refresh the
 * job's counters. Safe to call repeatedly; returns immediately when the job is
 * already finished or another drain is in flight.
 */
export async function drainImportJob(jobId: number, userId: number, batchSize = BATCH_SIZE): Promise<DrainResult> {
  const job = await db.getImportJob(jobId, userId);
  if (!job) throw new Error(`Import job ${jobId} not found`);

  if (job.status === "done" || job.status === "failed" || job.autoResearch === 0) {
    const p = await db.getImportJobProgress(jobId);
    return { jobId, researched: 0, failed: 0, remaining: p.pending, status: job.status, skipped: "not-queued" };
  }

  if (inFlight.has(jobId)) {
    const p = await db.getImportJobProgress(jobId);
    return { jobId, researched: 0, failed: 0, remaining: p.pending, status: job.status, skipped: "busy" };
  }

  inFlight.add(jobId);
  let researched = 0;
  let failed = 0;
  const startedAt = Date.now();
  try {
    const batch = await db.listImportJobPendingLeads(jobId, batchSize);
    if (batch.length > 0 && job.status === "queued") {
      await db.updateImportJob(jobId, { status: "researching" });
    }

    for (const lead of batch) {
      // Stop early rather than risk the platform killing the request mid-lead.
      if (Date.now() - startedAt > DRAIN_BUDGET_MS) break;
      try {
        await runResearchAndScore(userId, lead.id);
        // After research & score, run the full two-step contact pipeline:
        // Step 1: Find Contact Info (enrichment)
        // Step 2: Extract Verified Info
        // A failure here does NOT count the lead as failed — research succeeded.
        // Individual step failures are recorded on the lead's own status columns.
        try {
          await runFullEnrichAndExtract(userId, lead.id);
        } catch {
          // enrichmentStatus / verifiedExtractStatus are set to "failed" inside
          // the individual runners.  Import job progress only tracks research.
        }
        researched++;
      } catch {
        failed++;
        // runResearchAndScore already marked the lead as failed; keep going.
      }
      if (BATCH_DELAY_MS > 0) await sleep(BATCH_DELAY_MS);
    }

    const progress = await db.getImportJobProgress(jobId);
    const finished = progress.pending === 0 && progress.researching === 0;
    await db.updateImportJob(jobId, {
      researchedCount: progress.done,
      failedCount: progress.failed,
      lastBatchAt: new Date(),
      status: finished ? "done" : "researching",
      ...(finished ? { finishedAt: new Date() } : {}),
    });

    if (finished && progress.total > 0) {
      notifyOwner({
        title: `Import research complete — ${job.filename}`,
        content: `${progress.done} of ${progress.total} imported companies were researched and scored${progress.failed > 0 ? `, ${progress.failed} failed` : ""}.`,
      }).catch(() => {});
      await db.logActivity({
        userId,
        type: "import_research_done",
        detail: `Auto-research finished for ${job.filename}: ${progress.done} researched${progress.failed > 0 ? `, ${progress.failed} failed` : ""}`,
      });
    }

    return {
      jobId,
      researched,
      failed,
      remaining: progress.pending,
      status: finished ? "done" : "researching",
    };
  } finally {
    inFlight.delete(jobId);
  }
}

/**
 * Cron callback — POST /api/scheduled/importResearch
 * Walks every active import job (all users) and drains one batch each.
 */
export async function handleScheduledImportResearch(req: Request, res: Response) {
  try {
    const user = await sdk.authenticateRequest(req);
    if (!user.isCron) {
      res.status(403).json({ error: "This endpoint can only be called by scheduled tasks" });
      return;
    }
  } catch {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const jobs = await db.listActiveImportJobs();
    const results: DrainResult[] = [];
    for (const job of jobs) {
      try {
        results.push(await drainImportJob(job.id, job.userId));
      } catch (err) {
        results.push({
          jobId: job.id, researched: 0, failed: 0, remaining: 0, status: "failed",
        });
        console.warn(`[importQueue] job ${job.id} failed:`, err instanceof Error ? err.message : err);
      }
    }
    res.json({
      ok: true,
      jobs: results.length,
      researched: results.reduce((n, r) => n + r.researched, 0),
      failed: results.reduce((n, r) => n + r.failed, 0),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
      context: { url: req.originalUrl },
      timestamp: new Date().toISOString(),
    });
  }
}
