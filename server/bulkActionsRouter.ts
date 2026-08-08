import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import {
  BATCH_SIZE,
  KIND_LABELS,
  drainBulkJob,
  isFullyProcessed,
  isTerminalStatus,
  parseLeadIds,
  type BulkKind,
} from "./bulkQueue";
import { needsProfileRefresh, needsRegistryRefresh } from "@shared/verifiedSummary";
import { STALE_AFTER_MS, SWEEPABLE_JOBS, isStale, sweepStaleJobs } from "./staleJobs";

const kindEnum = z.enum(["research", "enrich", "extract", "sequence"]);

/** Upper bound on one queued job — plenty for a whole pipeline, but bounded. */
const MAX_LEADS_PER_JOB = 500;

function shape(job: NonNullable<Awaited<ReturnType<typeof db.getBulkJob>>>) {
  const ids = parseLeadIds(job.leadIds);
  const total = job.totalCount || ids.length;
  const processed = Math.min(job.cursor, total);
  return {
    id: job.id,
    productId: job.productId,
    kind: job.kind as BulkKind,
    label: KIND_LABELS[job.kind as BulkKind],
    status: job.status,
    total,
    processed,
    remaining: Math.max(0, total - processed),
    doneCount: job.doneCount,
    failedCount: job.failedCount,
    skippedCount: job.skippedCount,
    percent: total > 0 ? Math.round((processed / total) * 100) : 0,
    batchSize: BATCH_SIZE[job.kind as BulkKind],
    lastError: job.lastError,
    lastBatchAt: job.lastBatchAt,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    /**
     * True only when every selected lead was actually handed to a worker.
     * The UI uses this — never the mere absence of the job from `listActive` —
     * to decide whether it may say "complete".
     */
    fullyProcessed: isFullyProcessed({ cursor: job.cursor, totalCount: total }),
    stoppedEarly: isTerminalStatus(job.status) && !isFullyProcessed({ cursor: job.cursor, totalCount: total }),
  };
}

/**
 * Queued bulk lead actions. The Leads page uses this for any selection the
 * browser cannot finish in one request: the job is created instantly, the cron
 * and the UI's poller drain it, and progress survives a page reload.
 */
export const bulkActionsRouter = router({
  /** Queue an action for a selection of leads. Returns the job for immediate display. */
  create: protectedProcedure.input(z.object({
    kind: kindEnum,
    productId: z.number(),
    leadIds: z.array(z.number()).min(1).max(MAX_LEADS_PER_JOB),
  })).mutation(async ({ ctx, input }) => {
    const product = await db.getProduct(input.productId, ctx.user.id);
    if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Product not found" });

    // Keep the user's selection order, drop duplicates.
    const ids = Array.from(new Set(input.leadIds));

    const jobId = await db.createBulkJob({
      userId: ctx.user.id,
      productId: input.productId,
      kind: input.kind,
      leadIds: JSON.stringify(ids),
      totalCount: ids.length,
      status: "queued",
    });

    await db.logActivity({
      userId: ctx.user.id,
      type: "bulk_job_queued",
      detail: `${KIND_LABELS[input.kind]} queued for ${ids.length} lead${ids.length === 1 ? "" : "s"}`,
    });

    const job = await db.getBulkJob(Number(jobId), ctx.user.id);
    if (!job) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not create the job" });
    return shape(job);
  }),

  /** Progress of one job — polled by the UI while a job is running. */
  status: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
    const job = await db.getBulkJob(input.jobId, ctx.user.id);
    if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Bulk job not found" });
    return shape(job);
  }),

  /**
   * Leads of this user currently sitting in a running AI status, split by whether
   * they are still plausibly alive or already past the give-up threshold.
   *
   * The lead detail page polls this so a spinner can name its own situation. A
   * status alone cannot distinguish "working" from "the process that was doing
   * this died", which is precisely the confusion that made a user stare at
   * "Extracting…" for fifteen minutes.
   */
  stuckRuns: protectedProcedure.query(async ({ ctx }) => {
    const now = Date.now();
    const running: Array<{ leadId: number; companyName: string; kind: string; label: string; ageMs: number | null; stale: boolean }> = [];
    for (const job of SWEEPABLE_JOBS) {
      const rows = await db.listRunningLeadJobs(job.runningValue, job.statusColumn, job.startedColumn);
      for (const r of rows) {
        if (r.userId !== ctx.user.id) continue;
        running.push({
          leadId: r.leadId,
          companyName: r.companyName,
          kind: job.kind,
          label: job.label,
          ageMs: r.ageMs,
          stale: isStale(r.startedAt, null, now),
        });
      }
    }
    return {
      runs: running,
      staleCount: running.filter(r => r.stale).length,
      thresholdMs: STALE_AFTER_MS,
    };
  }),

  /**
   * Fail stranded runs now instead of waiting for the next cron tick.
   *
   * The cron already does this unattended, but a user looking at a stuck spinner
   * should not have to wait up to fifteen minutes to be allowed to retry. The
   * threshold is identical to the cron's, so this button cannot kill a live run
   * that the cron would have spared.
   */
  sweepStuckRuns: protectedProcedure.mutation(() => sweepStaleJobs()),

  /**
   * How many leads would the stale sweep actually re-extract?
   *
   * Cheap enough to poll with the leads table, and it lets the button show a
   * real number before the user commits to a job that costs ~40s per lead.
   */
  staleCount: protectedProcedure.input(z.object({ productId: z.number() }))
    .query(async ({ ctx, input }) => {
      const rows = await db.listExtractedLeadsForStaleCheck(ctx.user.id, input.productId);
      // Two independent reasons an extract is worth re-running: a missing
      // profile block (pre-firmographics) or a missing registry block
      // (pre-registry retrieval). Either alone justifies the re-run, so the
      // set is the union rather than one superseding the other.
      const stale = rows.filter(r => needsProfileRefresh(r) || needsRegistryRefresh(r));
      return {
        // What the sweep would queue, capped the same way a manual job is.
        count: Math.min(stale.length, MAX_LEADS_PER_JOB),
        // The honest total, so the UI can say when a cap is truncating.
        totalStale: stale.length,
        cap: MAX_LEADS_PER_JOB,
        // Named examples make the count auditable instead of a mystery number.
        sample: stale.slice(0, 3).map(r => r.companyName),
        // Split the count so the UI can explain WHY a lead is queued rather
        // than showing one opaque number covering two different defects.
        preRegistry: rows.filter(needsRegistryRefresh).length,
      };
    }),

  /**
   * Queue a re-extract for every lead the table marks `RE-EXTRACT`.
   *
   * The stale set is computed server-side with `needsProfileRefresh` — the same
   * predicate that renders the marker — so the button can never queue a lead
   * whose blank columns re-extraction would not fill. Leads whose extract came
   * from the current pipeline and honestly found nothing are deliberately left
   * alone; re-running them would burn ~40s each to learn the same nothing.
   */
  queueStaleReextract: protectedProcedure.input(z.object({ productId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const product = await db.getProduct(input.productId, ctx.user.id);
      if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Product not found" });

      const rows = await db.listExtractedLeadsForStaleCheck(ctx.user.id, input.productId);
      const ids = rows
        .filter(r => needsProfileRefresh(r) || needsRegistryRefresh(r))
        .map(r => r.id);
      if (ids.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "No stale leads to re-extract — every extracted lead already ran through the current pipeline.",
        });
      }

      const queued = ids.slice(0, MAX_LEADS_PER_JOB);
      const jobId = await db.createBulkJob({
        userId: ctx.user.id,
        productId: input.productId,
        kind: "extract",
        leadIds: JSON.stringify(queued),
        totalCount: queued.length,
        status: "queued",
      });

      await db.logActivity({
        userId: ctx.user.id,
        type: "bulk_job_queued",
        detail: `Stale re-extract queued for ${queued.length} lead${queued.length === 1 ? "" : "s"}`
          + (ids.length > queued.length ? ` (${ids.length - queued.length} more remain — run again)` : ""),
      });

      const job = await db.getBulkJob(Number(jobId), ctx.user.id);
      if (!job) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not create the job" });
      return { ...shape(job), queued: queued.length, totalStale: ids.length };
    }),

  /** Unfinished jobs, so the progress bar reappears after a reload. */
  listActive: protectedProcedure.input(z.object({ productId: z.number().optional() }))
    .query(async ({ ctx, input }) => {
      const jobs = await db.listUnfinishedBulkJobs(ctx.user.id, input.productId);
      return jobs.map(shape);
    }),

  /** Recent jobs (finished included) for a history view. */
  list: protectedProcedure.input(z.object({
    productId: z.number().optional(),
    limit: z.number().min(1).max(50).default(20),
  })).query(async ({ ctx, input }) => {
    const jobs = await db.listBulkJobs(ctx.user.id, input.productId, input.limit);
    return jobs.map(shape);
  }),

  /**
   * Process the next batch now. Called by the UI's poller so progress advances
   * quickly while the user watches, instead of waiting for the 5-minute cron.
   */
  drain: protectedProcedure.input(z.object({ jobId: z.number() }))
    .mutation(({ ctx, input }) => drainBulkJob(input.jobId, ctx.user.id)),

  /** Pause a running job. Leads already processed keep their results. */
  pause: protectedProcedure.input(z.object({ jobId: z.number() })).mutation(async ({ ctx, input }) => {
    const job = await db.getBulkJob(input.jobId, ctx.user.id);
    if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Bulk job not found" });
    if (job.status === "done" || job.status === "failed") return shape(job);
    await db.updateBulkJob(input.jobId, { status: "paused" });
    const updated = await db.getBulkJob(input.jobId, ctx.user.id);
    return shape(updated!);
  }),

  /** Resume a paused job from its cursor. */
  resume: protectedProcedure.input(z.object({ jobId: z.number() })).mutation(async ({ ctx, input }) => {
    const job = await db.getBulkJob(input.jobId, ctx.user.id);
    if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Bulk job not found" });
    const ids = parseLeadIds(job.leadIds);
    if (job.cursor >= ids.length) return shape(job);
    await db.updateBulkJob(input.jobId, { status: "queued", finishedAt: null });
    const updated = await db.getBulkJob(input.jobId, ctx.user.id);
    return shape(updated!);
  }),

  /**
   * Stop a job for good and take it off the strip.
   *
   * This used to write `status: cursor > 0 ? "done" : "failed"`, which reported
   * an abandoned run as a successful one — a job stopped after 1 of 62 leads
   * showed up as "complete". Now an unfinished job is recorded as `cancelled`
   * with its real counters intact, and only a genuinely finished job keeps a
   * completed status.
   */
  cancel: protectedProcedure.input(z.object({ jobId: z.number() })).mutation(async ({ ctx, input }) => {
    const job = await db.getBulkJob(input.jobId, ctx.user.id);
    if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Bulk job not found" });

    const total = job.totalCount || parseLeadIds(job.leadIds).length;
    const finished = isFullyProcessed({ cursor: job.cursor, totalCount: total });

    // Already terminal: nothing to change, just report it back as-is.
    if (isTerminalStatus(job.status)) return shape(job);

    await db.updateBulkJob(input.jobId, {
      status: finished ? (job.failedCount > 0 && job.doneCount === 0 ? "failed" : "done") : "cancelled",
      finishedAt: new Date(),
    });

    if (!finished) {
      await db.logActivity({
        userId: ctx.user.id,
        type: "bulk_job_cancelled",
        detail: `${KIND_LABELS[job.kind as BulkKind]} stopped early at ${job.cursor} of ${total} leads`,
      });
    }

    const updated = await db.getBulkJob(input.jobId, ctx.user.id);
    return shape(updated!);
  }),
});
