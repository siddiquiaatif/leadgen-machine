import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { BATCH_SIZE, KIND_LABELS, drainBulkJob, parseLeadIds, type BulkKind } from "./bulkQueue";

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

  /** Dismiss a paused/finished job from the progress strip. */
  dismiss: protectedProcedure.input(z.object({ jobId: z.number() })).mutation(async ({ ctx, input }) => {
    const job = await db.getBulkJob(input.jobId, ctx.user.id);
    if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Bulk job not found" });
    await db.updateBulkJob(input.jobId, {
      status: job.doneCount > 0 || job.cursor > 0 ? "done" : "failed",
      finishedAt: new Date(),
    });
    return { ok: true as const };
  }),
});
