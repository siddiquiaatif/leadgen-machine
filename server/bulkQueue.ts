import type { Request, Response } from "express";
import * as db from "./db";
import { sdk } from "./_core/sdk";
import { notifyOwner } from "./_core/notification";
import {
  runResearchAndScore,
  runContactEnrichment,
  runFullEnrichAndExtract,
  startSequenceForLead,
} from "./leadgenRouter";
import { sweepStaleJobs, type SweepResult } from "./staleJobs";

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
 * Sized against the 180s platform request budget, accounting for the fact that
 * `LEAD_CONCURRENCY` leads run at once. Verified extraction measures ~40s/lead;
 * at concurrency 3 a batch of 9 costs roughly 3 waves x 40s = 120s, which fits
 * with headroom. `DRAIN_BUDGET_MS` still stops a slow batch early, so these are
 * upper bounds rather than promises.
 */
export const BATCH_SIZE: Record<BulkKind, number> = {
  research: 18,
  enrich: 9,
  extract: 9,
  sequence: 8,
};

/**
 * How many leads of one job run at the same time, per kind.
 *
 * Per-lead cost is almost entirely time spent waiting on upstream web-grounded
 * LLM calls and DNS — the CPU is idle throughout — so running a few leads at
 * once multiplies throughput without extra compute. These stay deliberately
 * small: the ceiling here is the upstream API's tolerance, not our own.
 *
 * Concurrency changes only HOW MANY leads are in flight. Each lead still runs
 * the identical, unmodified pipeline with every verification gate intact.
 */
export const LEAD_CONCURRENCY: Record<BulkKind, number> = {
  research: 3,
  enrich: 3,
  extract: 3,
  sequence: 2,
};

/**
 * Pause between concurrent waves, to stay friendly to the upstream LLM API.
 * Disabled under vitest so the queue tests do not spend real seconds sleeping.
 */
export const BATCH_DELAY_MS = process.env.VITEST ? 0 : 400;

/**
 * Hard stop for a single drain call. If leads run unusually slow we stop early
 * and leave the rest queued rather than risk the request being killed mid-lead.
 */
export const DRAIN_BUDGET_MS = 100_000;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * A verified extract younger than this is treated as still current, so a bulk
 * run does not pay ~40s to rediscover what it already knows.
 *
 * This is a staleness policy, NOT a relaxation of verification: the window is
 * short enough that contact details are very unlikely to have changed, and
 * anything older is fully re-extracted and re-verified from scratch. Extracting
 * a single lead from its detail page always re-runs, so there is a manual
 * override whenever you want one.
 */
export const FRESH_EXTRACT_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function isFreshExtract(
  lead: { verifiedExtractStatus?: string | null; verifiedExtractAt?: Date | string | null },
  now = Date.now(),
  maxAgeMs = FRESH_EXTRACT_MS,
): boolean {
  if (lead.verifiedExtractStatus !== "done" || !lead.verifiedExtractAt) return false;
  const at = new Date(lead.verifiedExtractAt).getTime();
  if (!Number.isFinite(at)) return false;
  return now - at < maxAgeMs;
}

/**
 * Retry an upstream call that failed for a transient reason.
 *
 * Running leads concurrently makes bursts more likely to meet a rate limit, so
 * a rate-limited lead must not be recorded as a genuine failure — that would
 * turn a throughput change into missing data. Only transient transport errors
 * are retried; a real extraction error (no research data, bad response) still
 * fails immediately and loudly, exactly as before.
 */
export const TRANSIENT_PATTERNS = [
  /\b429\b/,
  /\b5\d\d\b/,
  /rate.?limit/i,
  /too many requests/i,
  /timeout/i,
  /ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up/i,
  // How undici (Node's fetch) reports a connection that died mid-flight. Common
  // under concurrency and always worth one retry.
  /fetch failed/i,
  /network|socket|stream closed/i,
];

export function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return TRANSIENT_PATTERNS.some(re => re.test(msg));
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  baseDelayMs = process.env.VITEST ? 0 : 1_500,
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientError(err) || i === attempts - 1) throw err;
      // Exponential backoff so a burst backs off instead of hammering.
      await sleep(baseDelayMs * Math.pow(2, i));
    }
  }
  throw lastErr;
}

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
      // Already extracted recently — skip rather than re-pay the full cost.
      // Reported as "skipped", never as "done", so the counts stay honest.
      if (isFreshExtract(lead)) return "skipped";
      // Step 0 — Research & score first if the lead has never been researched.
      // Without companyBackground the LLM has nothing to work from except raw
      // CSV fields, which would be echoed back verbatim as "verified info".
      // We run research here so the extraction is grounded in real web data.
      if (lead.researchStatus === "pending" || lead.researchStatus === "failed") {
        try {
          await runResearchAndScore(userId, leadId);
        } catch {
          // Research failure is already recorded on the lead; continue to
          // extraction anyway — it may still succeed via its own web search.
        }
      }
      // Run the full two-step pipeline: Find Contact Info first (if not already
      // done), then Extract Verified Info.  This matches the single-lead button
      // behaviour so bulk and single paths are always identical.
      await runFullEnrichAndExtract(userId, leadId);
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
  const concurrency = Math.max(1, LEAD_CONCURRENCY[kind] ?? 1);
  let cursor = job.cursor;
  let done = job.doneCount;
  let failed = job.failedCount;
  let skipped = job.skippedCount;
  let processed = 0;
  let lastError = job.lastError ?? null;
  const startedAt = Date.now();

  try {
    if (job.status === "queued") await db.updateBulkJob(jobId, { status: "running" });

    // Leads run in concurrent waves. The cursor only ever advances past a
    // COMPLETED wave, so a request killed mid-wave leaves those leads queued and
    // they are retried on the next drain — the same resume guarantee the
    // sequential loop gave, just at wave granularity instead of per lead.
    while (cursor < ids.length && processed < size) {
      // Stop early rather than risk the platform killing the request mid-wave.
      if (processed > 0 && Date.now() - startedAt > DRAIN_BUDGET_MS) break;

      const waveSize = Math.min(concurrency, size - processed, ids.length - cursor);
      const wave = ids.slice(cursor, cursor + waveSize);

      const outcomes = await Promise.all(
        wave.map(async leadId => {
          try {
            // Retry transient upstream failures so concurrency cannot silently
            // convert a rate limit into a "failed" lead.
            const outcome = await withRetry(() => processLead(kind, userId, leadId));
            return { outcome, error: null as string | null };
          } catch (err) {
            return {
              outcome: null,
              error: (err instanceof Error ? err.message : String(err)).slice(0, 480),
            };
          }
        }),
      );

      for (const r of outcomes) {
        if (r.error !== null) {
          failed++;
          lastError = r.error;
        } else if (r.outcome === "done") {
          done++;
        } else {
          skipped++;
        }
      }

      cursor += waveSize;
      processed += waveSize;

      // Persist after every wave so a killed request never repeats finished work.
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
      // Claim the completion transition before announcing it.
      //
      // The browser nudge and the 60s cron can both reach this point for the
      // same job, and `inFlight` is per-process so it does not stop a cron
      // invocation racing the dev server. `finishBulkJob` only flips a row that
      // is still queued/running, so exactly one caller wins and only that
      // caller notifies — otherwise a finished import would ping twice.
      const finalStatus = failed > 0 && done === 0 ? "failed" : "done";
      const claimed = await db.finishBulkJob(jobId, userId, finalStatus);
      if (claimed) {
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
    // Sweep before draining, not after. A lead stranded in "extracting" by a dead
    // process is invisible to the drain loop — no bulk job is queued for it — so
    // without this it would sit through every cron tick untouched. Going first
    // also means the rescue is already committed if a drain below throws.
    let staleSweep: SweepResult | { error: string };
    try {
      staleSweep = await sweepStaleJobs();
    } catch (err) {
      // The sweep is a repair, not this endpoint's job. Its failure must never
      // stop real queued work from draining.
      staleSweep = { error: err instanceof Error ? err.message : String(err) };
      console.warn("[bulkQueue] stale-job sweep failed:", staleSweep.error);
    }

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
      staleSweep,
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
