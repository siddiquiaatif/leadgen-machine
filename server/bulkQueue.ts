import type { Request, Response } from "express";
import * as db from "./db";
import { sdk } from "./_core/sdk";
import { notifyOwner } from "./_core/notification";
import {
  runResearchAndScore,
  runContactEnrichment,
  runVerifiedExtraction,
  startSequenceForLead,
} from "./leadgenRouter";

/**
 * Background queue for bulk lead actions of any size.
 *
 * Every bulk action is a slow web-grounded AI call per lead (~5s for research,
 * up to ~25s for contact enrichment / verified extraction), so a selection of
 * 68 leads can never be completed inside one HTTP request. Previously the UI
 * simply disabled the buttons above a small cap; now a `bulk_jobs` row records
 * the selected lead ids and a cursor, and this module drains it in small,
 * rate-limited batches.
 *
 * Two idempotent triggers move a job forward:
 *   - the Heartbeat cron POST /api/scheduled/bulkActions (works with the tab closed)
 *   - the UI's progress poller calling bulkActions.drain (fast progress while watching)
 */

/** Human labels used in toasts, activity log entries and owner notifications. */
export const KIND_LABELS = {
  research: "Research & score",
  enrich: "Find contact info",
  extract: "Extract verified info",
  sequence: "Start sequence",
} as const;

export type BulkKind = keyof typeof KIND_LABELS;

/**
 * Leads processed per drain call, per kind.
 *
 * Research averages ~4.6s/lead, so 10 leads ≈ 50s. Enrichment and verified
 * extraction run several web-grounded passes and can reach ~25s/lead, so their
 * batches are smaller to stay well inside the platform's 180s request budget.
 * Sequence generation is two ordinary LLM calls (~8s).
 */
export const BATCH_SIZE: Record<BulkKind, number> = {
  research: 10,
  enrich: 4,
  extract: 4,
  sequence: 6,
};

/**
 * Pause between leads inside a batch, to stay friendly to the upstream LLM API.
 * Disabled under vitest so the queue tests do not spend real seconds sleeping.
 */
export const BATCH_DELAY_MS = process.env.VITEST ? 0 : 400;

/**
 * Hard stop for a single drain call. If leads run unusually slow we stop early
 * and leave the rest queued rather than risk the request being killed mid-lead.
 */
export const DRAIN_BUDGET_MS = 100_000;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Guard so concurrent pollers (and the cron) don't double-process one job. */
const inFlight = new Set<number>();

/** Test helper: clear the in-flight guard between cases. */
export function __resetBulkQueueState() {
  inFlight.clear();
}

export interface BulkDrainResult {
  jobId: number;
  kind: BulkKind;
  processed: number;
  done: number;
  failed: number;
  skipped: number;
  remaining: number;
  status: BulkJobStatus;
  reason?: "busy" | "not-active";
}

export type BulkJobStatus = "queued" | "running" | "paused" | "done" | "failed" | "cancelled";

/**
 * Statuses that mean "this job will never process another lead".
 * `cancelled` belongs here but is NOT the same as `done`: it records that the
 * user stopped the run early, so the UI must keep reporting the real counts
 * instead of claiming a full completion.
 */
export const TERMINAL_STATUSES = ["done", "failed", "cancelled"] as const;

export function isTerminalStatus(status: string): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(status);
}

/** True when the job reached the end of its lead list under its own steam. */
export function isFullyProcessed(job: { cursor: number; totalCount: number }): boolean {
  return job.totalCount > 0 && job.cursor >= job.totalCount;
}

/** Parse the stored JSON id array defensively — a corrupt row must not wedge the queue. */
export function parseLeadIds(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(Number).filter(n => Number.isInteger(n) && n > 0);
  } catch {
    return [];
  }
}

/**
 * Run one lead of a job. Returns "done" when the action ran, "skipped" when it
 * did not apply (lead deleted, or a sequence was already running).
 */
async function processLead(kind: BulkKind, userId: number, leadId: number): Promise<"done" | "skipped"> {
  const lead = await db.getLead(leadId, userId);
  if (!lead) return "skipped"; // deleted after the job was queued

  switch (kind) {
    case "research":
      await runResearchAndScore(userId, leadId);
      return "done";
    case "enrich":
      // Await the real worker, not the fast-return wrapper: otherwise the whole
      // selection would fire at once and swamp the LLM API.
      await runContactEnrichment(userId, leadId);
      return "done";
    case "extract":
      await runVerifiedExtraction(userId, leadId);
      return "done";
    case "sequence":
      if (await db.hasSequence(userId, leadId)) return "skipped";
      await startSequenceForLead(userId, leadId);
      return "done";
  }
}

/**
 * Process the next batch of one bulk job and persist the advanced cursor.
 * Safe to call repeatedly and concurrently: returns immediately when the job is
 * finished, paused, or another drain is already in flight.
 */
export async function drainBulkJob(
  jobId: number,
  userId: number,
  batchSize?: number,
): Promise<BulkDrainResult> {
  const job = await db.getBulkJob(jobId, userId);
  if (!job) throw new Error(`Bulk job ${jobId} not found`);

  const kind = job.kind as BulkKind;
  const ids = parseLeadIds(job.leadIds);

  const idle = (reason: BulkDrainResult["reason"]): BulkDrainResult => ({
    jobId,
    kind,
    processed: 0,
    done: job.doneCount,
    failed: job.failedCount,
    skipped: job.skippedCount,
    remaining: Math.max(0, ids.length - job.cursor),
    status: job.status,
    reason,
  });

  if (job.status !== "queued" && job.status !== "running") return idle("not-active");
  if (inFlight.has(jobId)) return idle("busy");

  inFlight.add(jobId);
  const size = batchSize ?? BATCH_SIZE[kind] ?? 5;
  let cursor = job.cursor;
  let done = job.doneCount;
  let failed = job.failedCount;
  let skipped = job.skippedCount;
  let processed = 0;
  let lastError = job.lastError ?? null;
  const startedAt = Date.now();

  try {
    if (job.status === "queued") await db.updateBulkJob(jobId, { status: "running" });

    while (cursor < ids.length && processed < size) {
      // Stop early rather than risk the platform killing the request mid-lead.
      if (processed > 0 && Date.now() - startedAt > DRAIN_BUDGET_MS) break;

      const leadId = ids[cursor];
      try {
        const outcome = await processLead(kind, userId, leadId);
        if (outcome === "done") done++;
        else skipped++;
      } catch (err) {
        failed++;
        lastError = (err instanceof Error ? err.message : String(err)).slice(0, 480);
      }
      cursor++;
      processed++;

      // Persist after every lead so a killed request never repeats work.
      await db.updateBulkJob(jobId, {
        cursor,
        doneCount: done,
        failedCount: failed,
        skippedCount: skipped,
        lastError,
        lastBatchAt: new Date(),
      });

      if (BATCH_DELAY_MS > 0 && cursor < ids.length && processed < size) await sleep(BATCH_DELAY_MS);
    }

    // A job that was paused/cancelled mid-batch must not be resurrected here.
    const current = await db.getBulkJob(jobId, userId);
    if (current && current.status !== "queued" && current.status !== "running") {
      return {
        jobId, kind, processed, done, failed, skipped,
        remaining: Math.max(0, ids.length - cursor),
        status: current.status as BulkJobStatus,
      };
    }

    const finished = cursor >= ids.length;
    if (finished) {
      await db.updateBulkJob(jobId, {
        status: failed > 0 && done === 0 ? "failed" : "done",
        finishedAt: new Date(),
      });
      const label = KIND_LABELS[kind];
      const summary = `${done} of ${ids.length} leads completed` +
        (failed > 0 ? `, ${failed} failed` : "") +
        (skipped > 0 ? `, ${skipped} skipped` : "");
      notifyOwner({
        title: `${label} finished — ${done}/${ids.length} leads`,
        content: summary,
      }).catch(() => {});
      await db.logActivity({
        userId,
        type: "bulk_job_done",
        detail: `${label} bulk job finished: ${summary}`,
      });
    }

    return {
      jobId,
      kind,
      processed,
      done,
      failed,
      skipped,
      remaining: Math.max(0, ids.length - cursor),
      status: finished ? (failed > 0 && done === 0 ? "failed" : "done") : "running",
    };
  } finally {
    inFlight.delete(jobId);
  }
}

/**
 * Cron callback — POST /api/scheduled/bulkActions
 * Drains one batch of every active bulk job, across all users, so progress
 * continues after the user closes the tab.
 */
export async function handleScheduledBulkActions(req: Request, res: Response) {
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
    const jobs = await db.listActiveBulkJobs();
    const results: BulkDrainResult[] = [];
    for (const job of jobs) {
      try {
        results.push(await drainBulkJob(job.id, job.userId));
      } catch (err) {
        console.warn(`[bulkQueue] job ${job.id} failed:`, err instanceof Error ? err.message : err);
      }
    }
    res.json({
      ok: true,
      jobs: results.length,
      processed: results.reduce((n, r) => n + r.processed, 0),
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
