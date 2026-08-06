import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { companyKey, parseCompanyFile } from "./companyFileParser";
import { drainImportJob } from "./importQueue";

const MAX_ROWS = 1000;

async function requireProduct(productId: number, userId: number) {
  const product = await db.getProduct(productId, userId);
  if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Product not found" });
  return product;
}

/**
 * Feature 28 — bulk company-name import.
 *
 * `analyze` gives the user a dry-run preview (detected column, row count,
 * how many are duplicates) before anything is written. `run` performs the
 * import: leads are created immediately with researchStatus=pending, and the
 * background queue (importQueue.ts) researches them in small batches.
 */
export const importsRouter = router({
  /** Dry run: parse the file and report what would be imported. Writes nothing. */
  analyze: protectedProcedure.input(z.object({
    productId: z.number(),
    filename: z.string().min(1).max(255),
    /** File bytes: base64 for spreadsheets, plain text for CSV. */
    content: z.string().min(1),
    encoding: z.enum(["text", "base64"]).default("text"),
  })).mutation(async ({ ctx, input }) => {
    await requireProduct(input.productId, ctx.user.id);
    const data = input.encoding === "base64" ? Buffer.from(input.content, "base64") : input.content;
    const parsed = parseCompanyFile(data, input.filename, { maxRows: MAX_ROWS });

    const existing = new Set((await db.listCompanyNamesForProduct(ctx.user.id, input.productId)).map(companyKey));
    const fresh = parsed.rows.filter(r => !existing.has(companyKey(r.companyName)));

    // enrichedPreview: first 5 rows with all detected fields for the mapping table
    const enrichedPreview = fresh.slice(0, 5).map(r => ({
      companyName: r.companyName,
      website: r.website ?? null,
      location: r.location ?? null,
      industry: r.industry ?? null,
      contactName: r.contactName ?? null,
      email: r.email ?? null,
      phone: r.phone ?? null,
      companySize: r.companySize ?? null,
      notes: r.notes ?? null,
    }));
    return {
      companyColumn: parsed.companyColumn,
      totalRowsSeen: parsed.totalRowsSeen,
      parsed: parsed.rows.length,
      skipped: parsed.skipped,
      duplicatesInFile: parsed.duplicatesInFile,
      duplicatesExisting: parsed.rows.length - fresh.length,
      willImport: fresh.length,
      preview: fresh.slice(0, 8).map(r => r.companyName),
      truncated: parsed.totalRowsSeen > MAX_ROWS,
      columnMapping: parsed.columnMapping,
      enrichedPreview,
    };
  }),

  /** Import the file: creates the job + leads, then queues auto-research. */
  run: protectedProcedure.input(z.object({
    productId: z.number(),
    filename: z.string().min(1).max(255),
    content: z.string().min(1),
    encoding: z.enum(["text", "base64"]).default("text"),
    autoResearch: z.boolean().default(true),
  })).mutation(async ({ ctx, input }) => {
    await requireProduct(input.productId, ctx.user.id);
    const data = input.encoding === "base64" ? Buffer.from(input.content, "base64") : input.content;
    const parsed = parseCompanyFile(data, input.filename, { maxRows: MAX_ROWS });
    if (parsed.rows.length === 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "No company names found in that file. Make sure one column holds company names.",
      });
    }

    const existing = new Set((await db.listCompanyNamesForProduct(ctx.user.id, input.productId)).map(companyKey));
    const fresh = parsed.rows.filter(r => !existing.has(companyKey(r.companyName)));
    const duplicatesExisting = parsed.rows.length - fresh.length;

    const jobId = await db.createImportJob({
      userId: ctx.user.id,
      productId: input.productId,
      filename: input.filename,
      companyColumn: parsed.companyColumn,
      totalRows: parsed.rows.length,
      createdCount: fresh.length,
      duplicateCount: duplicatesExisting + parsed.duplicatesInFile,
      skippedCount: parsed.skipped,
      autoResearch: input.autoResearch ? 1 : 0,
      status: fresh.length === 0 ? "done" : input.autoResearch ? "queued" : "done",
      ...(fresh.length === 0 ? { finishedAt: new Date() } : {}),
    });

    if (fresh.length > 0) {
      await db.createLeadsBulk(fresh.map(r => ({
        userId: ctx.user.id,
        productId: input.productId,
        companyName: r.companyName,
        contactName: r.contactName,
        email: r.email,
        phone: r.phone,
        website: r.website,
        industry: r.industry,
        location: r.location,
        source: "csv_import" as const,
        companySize: r.companySize,
        sourceDetail: [
          `Bulk import: ${input.filename}`,
          r.notes ? `Notes: ${r.notes}` : "",
        ].filter(Boolean).join(" | "),
        importJobId: Number(jobId),
        researchStatus: "pending" as const,
      })));
    }

    await db.logActivity({
      userId: ctx.user.id,
      type: "leads_imported",
      detail: `${fresh.length} companies imported from ${input.filename}` +
        (duplicatesExisting > 0 ? ` (${duplicatesExisting} duplicates skipped)` : "") +
        (input.autoResearch && fresh.length > 0 ? " — auto-research queued" : ""),
    });

    return {
      jobId: Number(jobId),
      imported: fresh.length,
      duplicatesExisting,
      duplicatesInFile: parsed.duplicatesInFile,
      skipped: parsed.skipped,
      companyColumn: parsed.companyColumn,
      autoResearch: input.autoResearch && fresh.length > 0,
    };
  }),

  /** Recent import jobs for the active product. */
  list: protectedProcedure.input(z.object({ productId: z.number().optional() })).query(({ ctx, input }) =>
    db.listImportJobs(ctx.user.id, input.productId)),

  /**
   * Feature 29 — import history. Each job is returned with live research
   * counters recomputed from its leads, so the numbers stay correct even if a
   * job's stored counts were written before the last batch finished.
   */
  history: protectedProcedure.input(z.object({
    productId: z.number().optional(),
    limit: z.number().min(1).max(50).default(20),
  })).query(async ({ ctx, input }) => {
    const jobs = await db.listImportJobs(ctx.user.id, input.productId, input.limit);
    return Promise.all(jobs.map(async job => {
      const progress = await db.getImportJobProgress(job.id);
      return {
        id: job.id,
        productId: job.productId,
        filename: job.filename,
        companyColumn: job.companyColumn,
        status: job.status,
        autoResearch: job.autoResearch === 1,
        totalRows: job.totalRows,
        createdCount: job.createdCount,
        duplicateCount: job.duplicateCount,
        skippedCount: job.skippedCount,
        createdAt: job.createdAt,
        finishedAt: job.finishedAt,
        lastBatchAt: job.lastBatchAt,
        progress,
      };
    }));
  }),

  /** Leads created by one import job — the expandable detail of a history row. */
  jobLeads: protectedProcedure.input(z.object({ jobId: z.number() })).query(async ({ ctx, input }) => {
    const job = await db.getImportJob(input.jobId, ctx.user.id);
    if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Import job not found" });
    return db.listImportJobLeads(input.jobId);
  }),

  /**
   * Re-queue the failed leads of a job. Only rows with researchStatus="failed"
   * are touched — already-researched leads keep their research and score, so
   * this is safe to press repeatedly.
   */
  rerunFailed: protectedProcedure.input(z.object({ jobId: z.number() })).mutation(async ({ ctx, input }) => {
    const job = await db.getImportJob(input.jobId, ctx.user.id);
    if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Import job not found" });

    const requeued = await db.resetFailedImportJobLeads(input.jobId, ctx.user.id);
    if (requeued === 0) return { requeued: 0 };

    // Reactivate the job so both the cron and the UI poller pick it up again.
    await db.updateImportJob(input.jobId, {
      status: "queued",
      autoResearch: 1,
      failedCount: 0,
      finishedAt: null,
    });
    await db.logActivity({
      userId: ctx.user.id,
      type: "import_research_retried",
      detail: `Re-queued ${requeued} failed ${requeued === 1 ? "company" : "companies"} from ${job.filename}`,
    });
    return { requeued };
  }),

  /**
   * Progress for one job. Called on a poll interval by the UI; also nudges the
   * queue forward one batch so progress advances while the user is watching.
   */
  status: protectedProcedure.input(z.object({ jobId: z.number(), drain: z.boolean().default(true) }))
    .query(async ({ ctx, input }) => {
      const job = await db.getImportJob(input.jobId, ctx.user.id);
      if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Import job not found" });
      const progress = await db.getImportJobProgress(input.jobId);
      return {
        job: {
          id: job.id,
          filename: job.filename,
          status: job.status,
          totalRows: job.totalRows,
          createdCount: job.createdCount,
          duplicateCount: job.duplicateCount,
          skippedCount: job.skippedCount,
          autoResearch: job.autoResearch === 1,
          companyColumn: job.companyColumn,
          createdAt: job.createdAt,
          finishedAt: job.finishedAt,
        },
        progress,
      };
    }),

  /** Explicitly process the next batch (used by the UI's progress poller). */
  drain: protectedProcedure.input(z.object({ jobId: z.number() })).mutation(({ ctx, input }) =>
    drainImportJob(input.jobId, ctx.user.id)),

  /** Turn the auto-research queue on/off for a job. */
  setAutoResearch: protectedProcedure.input(z.object({ jobId: z.number(), enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const job = await db.getImportJob(input.jobId, ctx.user.id);
      if (!job) throw new TRPCError({ code: "NOT_FOUND", message: "Import job not found" });
      const progress = await db.getImportJobProgress(input.jobId);
      await db.updateImportJob(input.jobId, {
        autoResearch: input.enabled ? 1 : 0,
        status: input.enabled ? (progress.pending > 0 ? "queued" : "done") : "done",
      });
      return { ok: true };
    }),
});
