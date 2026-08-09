import { and, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  InsertUser, users,
  InsertProduct, products,
  InsertLead, leads,
  InsertOutreachMessage, outreachMessages,
  InsertSequenceStep, sequenceSteps,
  InsertActivity, activities,
  appSettings,
} from "../drizzle/schema";
import { InsertImportJob, importJobs, InsertBulkJob, bulkJobs } from "../drizzle/schema";
import { replies, emailDeliverability } from "../drizzle/schema";
import { llmUsage } from "../drizzle/schema";
import {
  InsertCompanyEntity, companyEntities,
  InsertCompanyOfficer, companyOfficers,
} from "../drizzle/schema";
import { ENV } from './_core/env';

let _db: ReturnType<typeof drizzle> | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = 'admin';
      updateSet.role = 'admin';
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: updateSet,
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);

  return result.length > 0 ? result[0] : undefined;
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db;
}

/* ---------- Products ---------- */
export async function createProduct(data: InsertProduct) {
  const db = await requireDb();
  const [res] = await db.insert(products).values(data);
  return res.insertId;
}

export async function updateProduct(id: number, userId: number, data: Partial<InsertProduct>) {
  const db = await requireDb();
  await db.update(products).set(data).where(and(eq(products.id, id), eq(products.userId, userId)));
}

export async function listProducts(userId: number) {
  const db = await requireDb();
  return db.select().from(products).where(eq(products.userId, userId)).orderBy(desc(products.createdAt));
}

export async function getProduct(id: number, userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(products).where(and(eq(products.id, id), eq(products.userId, userId))).limit(1);
  return rows[0];
}

export async function deleteProduct(id: number, userId: number) {
  const db = await requireDb();
  await db.delete(products).where(and(eq(products.id, id), eq(products.userId, userId)));
}

/* ---------- Leads ---------- */
export async function createLead(data: InsertLead) {
  const db = await requireDb();
  const [res] = await db.insert(leads).values(data);
  return res.insertId;
}

export async function createLeadsBulk(rows: InsertLead[]) {
  if (rows.length === 0) return;
  const db = await requireDb();
  await db.insert(leads).values(rows);
}

export async function updateLead(id: number, userId: number, data: Partial<InsertLead>) {
  const db = await requireDb();
  await db.update(leads).set(data).where(and(eq(leads.id, id), eq(leads.userId, userId)));
}

export async function listLeads(userId: number, productId?: number) {
  const db = await requireDb();
  const cond = productId
    ? and(eq(leads.userId, userId), eq(leads.productId, productId))
    : eq(leads.userId, userId);
  return db.select().from(leads).where(cond).orderBy(desc(leads.createdAt));
}

/** Returns just the IDs of all leads for a product (used by the Funnel bulk-extract button). */
export async function listAllLeadIds(userId: number, productId?: number): Promise<number[]> {
  const db = await requireDb();
  const cond = productId
    ? and(eq(leads.userId, userId), eq(leads.productId, productId))
    : eq(leads.userId, userId);
  const rows = await db.select({ id: leads.id }).from(leads).where(cond);
  return rows.map(r => r.id);
}

/**
 * Returns the count of hot leads (scoreLabel='hot') per calendar day for the
 * last `days` days, ordered oldest-first. Used by the Funnel sparkline.
 */
export async function listDailyHotCounts(
  userId: number,
  productId: number | undefined,
  days = 7,
): Promise<{ date: string; count: number }[]> {
  const db = await requireDb();
  const cond = productId
    ? and(eq(leads.userId, userId), eq(leads.productId, productId), eq(leads.scoreLabel, "hot"))
    : and(eq(leads.userId, userId), eq(leads.scoreLabel, "hot"));
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const rows = await db
    .select({
      date: sql<string>`DATE(verifiedExtractAt)`,
      count: sql<number>`count(*)`,
    })
    .from(leads)
    .where(and(cond, gte(leads.verifiedExtractAt, cutoff)))
    .groupBy(sql`DATE(verifiedExtractAt)`)
    .orderBy(sql`DATE(verifiedExtractAt)`);
  // Fill in missing days with 0 so the sparkline always has 7 points
  const map = new Map(rows.map(r => [r.date, Number(r.count)]));
  const result: { date: string; count: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    result.push({ date: key, count: map.get(key) ?? 0 });
  }
  return result;
}

export async function getLead(id: number, userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(leads).where(and(eq(leads.id, id), eq(leads.userId, userId))).limit(1);
  return rows[0];
}

/**
 * Every lead across all users currently sitting in one running AI status.
 *
 * Deliberately not user-scoped: this backs the stale-job sweep, and the process
 * death that strands these rows is shared by all accounts, so scoping the query
 * would leave other users' rows spinning until they next signed in.
 *
 * `statusColumn` and `startedColumn` are passed in rather than hardcoded because
 * three separate jobs share this shape. They are typed as literal column keys, so
 * a caller cannot smuggle in an arbitrary string.
 */
export async function listRunningLeadJobs(
  runningValue: string,
  statusColumn: "researchStatus" | "enrichmentStatus" | "verifiedExtractStatus",
  startedColumn: "researchStartedAt" | "enrichmentStartedAt" | "verifiedExtractStartedAt",
  limit = 200,
) {
  const db = await requireDb();
  const rows = await db
    .select({
      leadId: leads.id,
      userId: leads.userId,
      companyName: leads.companyName,
      startedAt: leads[startedColumn],
      updatedAt: leads.updatedAt,
    })
    .from(leads)
    .where(eq(leads[statusColumn], runningValue as never))
    .orderBy(leads.updatedAt)
    .limit(limit);
  const now = Date.now();
  return rows.map(r => {
    // Rows written before start-time stamping existed have no startedAt. Fall back
    // to updatedAt, which is a lower bound on the true start: the run cannot have
    // begun after the row was last written. That makes the age an underestimate,
    // which is the safe direction — it delays a sweep rather than causing a
    // premature one.
    const startedAt = r.startedAt ?? r.updatedAt ?? null;
    const startedMs = startedAt ? startedAt.getTime() : null;
    return {
      leadId: r.leadId,
      userId: r.userId,
      companyName: r.companyName,
      startedAt: startedMs,
      ageMs: startedMs === null ? null : now - startedMs,
    };
  });
}

export async function deleteLead(id: number, userId: number) {
  const db = await requireDb();
  await db.delete(leads).where(and(eq(leads.id, id), eq(leads.userId, userId)));
  await db.delete(outreachMessages).where(and(eq(outreachMessages.leadId, id), eq(outreachMessages.userId, userId)));
  await db.delete(sequenceSteps).where(and(eq(sequenceSteps.leadId, id), eq(sequenceSteps.userId, userId)));
}

export async function listUnresearchedLeads(userId: number, productId: number) {
  const db = await requireDb();
  return db.select().from(leads).where(and(
    eq(leads.userId, userId),
    eq(leads.productId, productId),
    inArray(leads.researchStatus, ["pending", "failed"]),
  )).limit(1000);
}

/**
 * Candidate rows for the stale-extract sweep: leads that finished a verified
 * extract at some point. Whether each one is ACTUALLY stale is decided in JS by
 * `needsProfileRefresh`, because that test has to parse the stored extract JSON
 * to see whether it predates the profile block — not expressible as a reliable
 * SQL predicate, and duplicating it in SQL would risk the two definitions
 * drifting apart from the `RE-EXTRACT` marker the user actually sees.
 *
 * Only the four columns that test needs are selected, so scanning a large
 * product stays cheap.
 */
export async function listExtractedLeadsForStaleCheck(userId: number, productId: number) {
  const db = await requireDb();
  return db.select({
    id: leads.id,
    companyName: leads.companyName,
    verifiedExtract: leads.verifiedExtract,
    industry: leads.industry,
    location: leads.location,
    companySize: leads.companySize,
  }).from(leads)
    .where(and(
      eq(leads.userId, userId),
      eq(leads.productId, productId),
      eq(leads.verifiedExtractStatus, "done"),
    ))
    .orderBy(leads.id);
}

/* ---------- Import jobs (Feature 28) ---------- */
export async function createImportJob(data: InsertImportJob) {
  const db = await requireDb();
  const [res] = await db.insert(importJobs).values(data);
  return res.insertId;
}

export async function updateImportJob(id: number, data: Partial<InsertImportJob>) {
  const db = await requireDb();
  await db.update(importJobs).set(data).where(eq(importJobs.id, id));
}

export async function getImportJob(id: number, userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(importJobs)
    .where(and(eq(importJobs.id, id), eq(importJobs.userId, userId))).limit(1);
  return rows[0];
}

export async function listImportJobs(userId: number, productId?: number, limit = 20) {
  const db = await requireDb();
  const cond = productId
    ? and(eq(importJobs.userId, userId), eq(importJobs.productId, productId))
    : eq(importJobs.userId, userId);
  return db.select().from(importJobs).where(cond).orderBy(desc(importJobs.createdAt)).limit(limit);
}

/** Jobs whose automatic research queue still has work to do (all users). */
export async function listActiveImportJobs(limit = 25) {
  const db = await requireDb();
  return db.select().from(importJobs)
    .where(and(inArray(importJobs.status, ["queued", "researching"]), eq(importJobs.autoResearch, 1)))
    .orderBy(importJobs.createdAt)
    .limit(limit);
}

/** Existing company names for a product — used to skip duplicates on import. */
export async function listCompanyNamesForProduct(userId: number, productId: number) {
  const db = await requireDb();
  const rows = await db.select({ companyName: leads.companyName }).from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.productId, productId)));
  return rows.map(r => r.companyName);
}

/** Leads belonging to an import job that still need research, oldest first. */
export async function listImportJobPendingLeads(importJobId: number, limit: number) {
  const db = await requireDb();
  return db.select().from(leads)
    .where(and(eq(leads.importJobId, importJobId), inArray(leads.researchStatus, ["pending"])))
    .orderBy(leads.id)
    .limit(limit);
}

/** Progress counters for an import job's research queue. */
export async function getImportJobProgress(importJobId: number) {
  const db = await requireDb();
  const rows = await db.select({ researchStatus: leads.researchStatus }).from(leads)
    .where(eq(leads.importJobId, importJobId));
  let pending = 0, researching = 0, done = 0, failed = 0;
  for (const r of rows) {
    if (r.researchStatus === "pending") pending++;
    else if (r.researchStatus === "researching") researching++;
    else if (r.researchStatus === "done") done++;
    else if (r.researchStatus === "failed") failed++;
  }
  return { total: rows.length, pending, researching, done, failed };
}

/**
 * Leads created by one import job, with just the fields the history view needs.
 * Ordered so the rows that still need attention (failed, then pending) surface
 * first, since that is what the user acts on.
 */
export async function listImportJobLeads(importJobId: number, limit = 200) {
  const db = await requireDb();
  return db.select({
    id: leads.id,
    companyName: leads.companyName,
    researchStatus: leads.researchStatus,
    scoreValue: leads.scoreValue,
    scoreLabel: leads.scoreLabel,
    stage: leads.stage,
    email: leads.email,
    phone: leads.phone,
  }).from(leads)
    .where(eq(leads.importJobId, importJobId))
    .orderBy(leads.id)
    .limit(limit);
}

/**
 * Reset every failed lead of an import job back to `pending` so the research
 * queue picks them up again. Returns how many rows were reset.
 */
export async function resetFailedImportJobLeads(importJobId: number, userId: number) {
  const db = await requireDb();
  const failed = await db.select({ id: leads.id }).from(leads).where(and(
    eq(leads.importJobId, importJobId),
    eq(leads.userId, userId),
    eq(leads.researchStatus, "failed"),
  ));
  if (failed.length === 0) return 0;
  await db.update(leads)
    .set({ researchStatus: "pending" })
    .where(and(
      eq(leads.importJobId, importJobId),
      eq(leads.userId, userId),
      eq(leads.researchStatus, "failed"),
    ));
  return failed.length;
}

/* ---------- Bulk action jobs (queued bulk lead actions) ---------- */
export async function createBulkJob(data: InsertBulkJob) {
  const db = await requireDb();
  const [res] = await db.insert(bulkJobs).values(data);
  return res.insertId;
}

export async function updateBulkJob(id: number, data: Partial<InsertBulkJob>) {
  const db = await requireDb();
  await db.update(bulkJobs).set(data).where(eq(bulkJobs.id, id));
}

export async function getBulkJob(id: number, userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(bulkJobs)
    .where(and(eq(bulkJobs.id, id), eq(bulkJobs.userId, userId))).limit(1);
  return rows[0];
}

/** Recent bulk jobs for a user, newest first. */

/**
 * Atomically move a job to its terminal state, returning true only for the
 * caller that actually performed the transition.
 *
 * The browser nudge and the cron drain can both observe a job as finished at the
 * same moment. Announcing completion from both produces duplicate owner
 * notifications, so the announcement has to be tied to a transition only one of
 * them can win. The `inArray(status, [queued, running])` predicate makes the
 * UPDATE itself the lock: the second caller matches zero rows and stays quiet.
 * It also means a job the user paused or cancelled is never resurrected into
 * "done" by a drain that started before the pause landed.
 */
export async function finishBulkJob(
  id: number,
  userId: number,
  status: "done" | "failed",
): Promise<boolean> {
  const db = await requireDb();
  const res = await db.update(bulkJobs)
    .set({ status, finishedAt: new Date() })
    .where(and(
      eq(bulkJobs.id, id),
      eq(bulkJobs.userId, userId),
      inArray(bulkJobs.status, ["queued", "running"]),
    ));
  // mysql2 returns a [ResultSetHeader, fields] tuple; drizzle may hand back the
  // header directly. Read whichever shape arrived rather than assuming one.
  const header = (Array.isArray(res) ? res[0] : res) as { affectedRows?: number } | undefined;
  return (header?.affectedRows ?? 0) > 0;
}

export async function listBulkJobs(userId: number, productId?: number, limit = 20) {
  const db = await requireDb();
  const cond = productId
    ? and(eq(bulkJobs.userId, userId), eq(bulkJobs.productId, productId))
    : eq(bulkJobs.userId, userId);
  return db.select().from(bulkJobs).where(cond).orderBy(desc(bulkJobs.createdAt)).limit(limit);
}

/**
 * Jobs still owing work, across all users — the cron drains these.
 * Oldest first so a queue never starves behind newer submissions.
 */
export async function listActiveBulkJobs(limit = 25) {
  const db = await requireDb();
  return db.select().from(bulkJobs)
    .where(inArray(bulkJobs.status, ["queued", "running"]))
    .orderBy(bulkJobs.createdAt)
    .limit(limit);
}

/** Unfinished jobs of one user, used to surface live progress in the UI. */
export async function listUnfinishedBulkJobs(userId: number, productId?: number) {
  const db = await requireDb();
  // `done`, `failed` and `cancelled` are all terminal, so none of them belong
  // in the strip of jobs the user can still resume.
  const base = inArray(bulkJobs.status, ["queued", "running", "paused"]);
  const cond = productId
    ? and(eq(bulkJobs.userId, userId), eq(bulkJobs.productId, productId), base)
    : and(eq(bulkJobs.userId, userId), base);
  return db.select().from(bulkJobs).where(cond).orderBy(bulkJobs.createdAt);
}

/* ---------- Outreach messages ---------- */
export async function upsertOutreachMessage(data: InsertOutreachMessage) {
  const db = await requireDb();
  const existing = await db.select().from(outreachMessages).where(and(
    eq(outreachMessages.leadId, data.leadId),
    eq(outreachMessages.userId, data.userId),
    eq(outreachMessages.channel, data.channel),
  )).limit(1);
  if (existing.length > 0) {
    await db.update(outreachMessages)
      .set({ subject: data.subject, body: data.body })
      .where(eq(outreachMessages.id, existing[0].id));
    return existing[0].id;
  }
  const [res] = await db.insert(outreachMessages).values(data);
  return res.insertId;
}

export async function listOutreachMessages(userId: number, leadId: number) {
  const db = await requireDb();
  return db.select().from(outreachMessages).where(and(
    eq(outreachMessages.userId, userId),
    eq(outreachMessages.leadId, leadId),
  ));
}

export async function getOutreachMessage(id: number, userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(outreachMessages).where(and(eq(outreachMessages.id, id), eq(outreachMessages.userId, userId))).limit(1);
  return rows[0];
}

export async function updateOutreachMessage(id: number, userId: number, data: Partial<InsertOutreachMessage>) {
  const db = await requireDb();
  await db.update(outreachMessages).set(data).where(and(eq(outreachMessages.id, id), eq(outreachMessages.userId, userId)));
}

export async function countMessagesByStatus(userId: number, productId?: number) {
  const db = await requireDb();
  const rows = await db.select({
    status: outreachMessages.status,
    count: sql<number>`count(*)`,
  }).from(outreachMessages)
    .innerJoin(leads, eq(outreachMessages.leadId, leads.id))
    .where(productId
      ? and(eq(outreachMessages.userId, userId), eq(leads.productId, productId))
      : eq(outreachMessages.userId, userId))
    .groupBy(outreachMessages.status);
  return rows;
}

/* ---------- Sequence steps ---------- */
export async function createSequenceSteps(rows: InsertSequenceStep[]) {
  if (rows.length === 0) return;
  const db = await requireDb();
  await db.insert(sequenceSteps).values(rows);
}

export async function listSequenceSteps(userId: number, leadId: number) {
  const db = await requireDb();
  return db.select().from(sequenceSteps).where(and(
    eq(sequenceSteps.userId, userId),
    eq(sequenceSteps.leadId, leadId),
  )).orderBy(sequenceSteps.stepNumber);
}

export async function getSequenceStep(id: number, userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(sequenceSteps).where(and(eq(sequenceSteps.id, id), eq(sequenceSteps.userId, userId))).limit(1);
  return rows[0];
}

export async function updateSequenceStep(id: number, userId: number, data: Partial<InsertSequenceStep>) {
  const db = await requireDb();
  await db.update(sequenceSteps).set(data).where(and(eq(sequenceSteps.id, id), eq(sequenceSteps.userId, userId)));
}

export async function hasSequence(userId: number, leadId: number) {
  const db = await requireDb();
  const rows = await db.select({ id: sequenceSteps.id }).from(sequenceSteps).where(and(
    eq(sequenceSteps.userId, userId),
    eq(sequenceSteps.leadId, leadId),
  )).limit(1);
  return rows.length > 0;
}

/** All pending steps whose scheduled time has arrived — for the cron job (all users). */
export async function listDueSequenceSteps(now: Date) {
  const db = await requireDb();
  return db.select().from(sequenceSteps).where(and(
    eq(sequenceSteps.status, "pending"),
    lte(sequenceSteps.scheduledFor, now),
  ));
}

export async function skipRemainingSteps(userId: number, leadId: number) {
  const db = await requireDb();
  await db.update(sequenceSteps).set({ status: "skipped" }).where(and(
    eq(sequenceSteps.userId, userId),
    eq(sequenceSteps.leadId, leadId),
    eq(sequenceSteps.status, "pending"),
  ));
}

/**
 * How many follow-up emails this user has had sent so far in the current UTC day.
 *
 * Backs the cron's per-user daily send ceiling. Derived by counting `sent` steps
 * via `sentAt` instead of keeping a separate counter, so the number stays correct
 * across restarts, redeploys and repeated cron ticks — there is no extra state to
 * fall out of sync. The window is UTC-based, matching how every timestamp in this
 * app is stored, so the cap resets at a fixed instant.
 *
 * A slight over-count is possible: a step marked `sent` whose provider call
 * failed still counts. That errs toward sending less, which is the safe
 * direction for sender reputation.
 */
export async function countFollowupEmailsSentToday(userId: number, now: Date) {
  const db = await requireDb();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
  const rows = await db
    .select({ n: sql<number>`count(*)` })
    .from(sequenceSteps)
    .where(and(
      eq(sequenceSteps.userId, userId),
      eq(sequenceSteps.status, "sent"),
      eq(sequenceSteps.channel, "email"),
      gte(sequenceSteps.sentAt, dayStart),
    ));
  return Number(rows[0]?.n ?? 0);
}

/* ---------- Activities ---------- */
export async function logActivity(data: InsertActivity) {
  const db = await requireDb();
  await db.insert(activities).values(data);
}

export async function listActivities(userId: number, limit = 30) {
  const db = await requireDb();
  return db.select().from(activities).where(eq(activities.userId, userId)).orderBy(desc(activities.createdAt)).limit(limit);
}
/** Returns activities for a specific lead, newest first. */
export async function listLeadActivities(leadId: number, userId: number, limit = 20) {
  const db = await requireDb();
  return db
    .select()
    .from(activities)
    .where(and(eq(activities.leadId, leadId), eq(activities.userId, userId)))
    .orderBy(desc(activities.createdAt))
    .limit(limit);
}

/* ---------- App settings ---------- */
/**
 * Records one rung attempt in the AI provider ladder.
 *
 * Never throws, and never awaited on the hot path by callers who cannot afford
 * it: an audit write failing must not turn a successful AI answer into a
 * user-visible error. The point of this table is observability, and
 * observability that can break the thing it observes is worse than none.
 */
export async function recordLlmUsage(row: {
  provider: string;
  model?: string | null;
  label?: string | null;
  ok: boolean;
  outcome?: string | null;
  detail?: string | null;
  ms?: number;
  /** Tenant the call was made for; null for system/cron paths. */
  userId?: number | null;
}): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    // Local calendar day, denormalised on write — see the column comment for why
    // this is not derived from createdAt at read time.
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    await db.insert(llmUsage).values({
      userId: row.userId ?? null,
      provider: row.provider.slice(0, 32),
      model: row.model ? row.model.slice(0, 128) : null,
      label: row.label ? row.label.slice(0, 96) : null,
      ok: row.ok ? 1 : 0,
      outcome: row.outcome ? row.outcome.slice(0, 32) : null,
      detail: row.detail ? row.detail.slice(0, 500) : null,
      ms: Math.max(0, Math.round(row.ms ?? 0)),
      day,
    });
  } catch (err) {
    console.warn(`[llmUsage] failed to record ${row.provider} attempt:`, err instanceof Error ? err.message : err);
  }
}

/**
 * Per-provider counters for one day. Aggregated in SQL so the read stays a single
 * round trip no matter how many attempts the day accumulated.
 */
export async function getLlmUsageForDay(day: string) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      provider: llmUsage.provider,
      attempts: sql<number>`count(*)`,
      successes: sql<number>`sum(${llmUsage.ok})`,
      quotaRefusals: sql<number>`sum(case when ${llmUsage.outcome} = 'quota' then 1 else 0 end)`,
      unreachable: sql<number>`sum(case when ${llmUsage.outcome} = 'unreachable' then 1 else 0 end)`,
      avgMs: sql<number>`round(avg(${llmUsage.ms}))`,
    })
    .from(llmUsage)
    .where(eq(llmUsage.day, day))
    .groupBy(llmUsage.provider);
}

/** The most recent ladder attempts across all providers, for a health panel. */
export async function getRecentLlmUsage(limit = 20) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(llmUsage).orderBy(desc(llmUsage.createdAt)).limit(limit);
}

/**
 * Per-provider counters for one day, scoped to a single tenant.
 *
 * This is deliberately separate from `getLlmUsageForDay` rather than a widened
 * version of it: that function backs the admin health panel and must keep
 * counting unattributed system rows, whereas this one must never leak another
 * tenant's activity into a user-facing meter. Rows with a NULL `userId`
 * (cron/system paths) belong to no tenant and are excluded here by the
 * equality predicate, which is the intent.
 */
export async function getLlmUsageForUserDay(userId: number, day: string) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      provider: llmUsage.provider,
      attempts: sql<number>`count(*)`,
      successes: sql<number>`sum(${llmUsage.ok})`,
      quotaRefusals: sql<number>`sum(case when ${llmUsage.outcome} = 'quota' then 1 else 0 end)`,
      avgMs: sql<number>`round(avg(${llmUsage.ms}))`,
    })
    .from(llmUsage)
    .where(and(eq(llmUsage.userId, userId), eq(llmUsage.day, day)))
    .groupBy(llmUsage.provider);
}

/**
 * Day-by-day totals for one tenant over a window ending today, for a trend row.
 *
 * Returns one row per day that has activity — days with no calls are simply
 * absent rather than zero-filled, so the caller decides how to render gaps.
 */
export async function getLlmUsageTrendForUser(userId: number, days: string[]) {
  const db = await getDb();
  if (!db || days.length === 0) return [];
  return db
    .select({
      day: llmUsage.day,
      attempts: sql<number>`count(*)`,
      successes: sql<number>`sum(${llmUsage.ok})`,
      quotaRefusals: sql<number>`sum(case when ${llmUsage.outcome} = 'quota' then 1 else 0 end)`,
    })
    .from(llmUsage)
    .where(and(eq(llmUsage.userId, userId), inArray(llmUsage.day, days)))
    .groupBy(llmUsage.day)
    .orderBy(llmUsage.day);
}

/**
 * When the AI ladder last served a call successfully, across every provider.
 *
 * Deliberately NOT scoped to a tenant, and deliberately not restricted to a
 * day. The question this answers is "does the ladder currently have capacity?",
 * which is a property of the providers rather than of one user's activity: a
 * successful call made by the cron path (userId NULL) is exactly as good as
 * evidence that quota exists. Scoping it per user would report "no capacity"
 * for anyone who happens not to have run anything today, which is the opposite
 * of the fact being measured.
 *
 * Used to age out a stored quota failure: a success recorded after the failure
 * was written proves the refusal is history, so the lead needs a re-run rather
 * than a new API key.
 */
export async function getLastLlmSuccessAt(): Promise<Date | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ createdAt: llmUsage.createdAt })
    .from(llmUsage)
    // `ok` is an int column (1 = usable validated answer), not a boolean.
    .where(eq(llmUsage.ok, 1))
    .orderBy(desc(llmUsage.createdAt))
    .limit(1);
  return rows[0]?.createdAt ?? null;
}

export async function getSetting(key: string) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(appSettings)
    .where(and(eq(appSettings.settingKey, key), isNull(appSettings.userId)))
    .limit(1);
  return rows[0];
}

export async function setSetting(key: string, value: string | null, cronTaskUid?: string | null) {
  const db = await requireDb();
  const existing = await getSetting(key);
  if (existing) {
    await db.update(appSettings).set({
      settingValue: value,
      ...(cronTaskUid !== undefined ? { scheduleCronTaskUid: cronTaskUid } : {}),
    }).where(and(eq(appSettings.settingKey, key), isNull(appSettings.userId)));
  } else {
    await db.insert(appSettings).values({
      settingKey: key,
      settingValue: value,
      scheduleCronTaskUid: cronTaskUid ?? null,
    });
  }
}

/**
 * Per-tenant setting read with global fallback.
 *
 * Resolution order is deliberate: a tenant's own value wins, otherwise the
 * platform-wide row (`userId IS NULL`) applies. That ordering is what lets one
 * user paste their own provider key without disturbing anyone else, while users
 * who have not supplied one keep working off the shared default.
 *
 * Passing `userId = null` reads only the global row, which is what background
 * jobs with no owning user want.
 */
export async function getUserSetting(userId: number | null | undefined, key: string) {
  const db = await requireDb();
  if (userId != null) {
    const own = await db
      .select()
      .from(appSettings)
      .where(and(eq(appSettings.settingKey, key), eq(appSettings.userId, userId)))
      .limit(1);
    // An explicitly blank value is a real answer ("I cleared my key"), but it
    // should not shadow the global default, so only a non-empty value wins here.
    if (own[0]?.settingValue) return own[0];
  }
  return getSetting(key);
}

/** Write (or clear) a setting owned by one tenant, leaving the global row alone. */
export async function setUserSetting(userId: number, key: string, value: string | null) {
  const db = await requireDb();
  const existing = await db
    .select()
    .from(appSettings)
    .where(and(eq(appSettings.settingKey, key), eq(appSettings.userId, userId)))
    .limit(1);
  if (existing[0]) {
    await db
      .update(appSettings)
      .set({ settingValue: value })
      .where(and(eq(appSettings.settingKey, key), eq(appSettings.userId, userId)));
  } else {
    await db.insert(appSettings).values({ settingKey: key, settingValue: value, userId });
  }
}

/**
 * Reads ONLY the tenant's own row, with no global/env fallback.
 *
 * Deliberately separate from `getUserSetting`, which falls back to the global
 * row and is therefore the wrong tool for answering "did this user supply their
 * own key?" — it would return the platform key and report yes for everybody.
 * Used by the quota prompt, which must not tell a user to add a key they added.
 */
export async function getOwnUserSettingValue(
  userId: number | null | undefined,
  key: string,
): Promise<string | null> {
  if (userId == null) return null;
  const db = await requireDb();
  const own = await db
    .select()
    .from(appSettings)
    .where(and(eq(appSettings.settingKey, key), eq(appSettings.userId, userId)))
    .limit(1);
  const raw = own[0]?.settingValue;
  return raw && raw.trim().length > 0 ? raw : null;
}

/* ---------- Analytics ---------- */
export async function getAnalytics(userId: number, productId?: number) {
  const db = await requireDb();
  const leadCond = productId
    ? and(eq(leads.userId, userId), eq(leads.productId, productId))
    : eq(leads.userId, userId);

  const allLeads = await db.select({
    id: leads.id,
    stage: leads.stage,
    scoreLabel: leads.scoreLabel,
    meetingStatus: leads.meetingStatus,
    createdAt: leads.createdAt,
  }).from(leads).where(leadCond);

  const msgCounts = await countMessagesByStatus(userId, productId);

  return { allLeads, msgCounts };
}

/* ---------- Registry cache (official company registers) ---------- */

/**
 * Cache of register lookups. This is a cache, not a source of truth: every row
 * keeps the register's own `sourceAsOf` alongside our `capturedAt`, so a stale
 * row can always be identified and the UI can date what it shows.
 */
export async function findCachedEntity(jurisdiction: string, registryNumber: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(companyEntities)
    .where(and(
      eq(companyEntities.jurisdiction, jurisdiction),
      eq(companyEntities.registryNumber, registryNumber),
    ))
    .limit(1);
  return rows[0] ?? null;
}

/** Cached entities whose normalised name matches, for repeat searches. */
export async function findCachedEntitiesByName(jurisdiction: string, normalizedName: string, limit = 10) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(companyEntities)
    .where(and(
      eq(companyEntities.jurisdiction, jurisdiction),
      eq(companyEntities.normalizedName, normalizedName),
    ))
    .limit(limit);
}

/** Insert or refresh a cached entity, returning its row id. */
export async function upsertCompanyEntity(data: InsertCompanyEntity): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;
  const existing = await findCachedEntity(data.jurisdiction, data.registryNumber);
  if (existing) {
    await db.update(companyEntities)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(companyEntities.id, existing.id));
    return existing.id;
  }
  const res = await db.insert(companyEntities).values(data);
  const insertId = (res as unknown as { insertId?: number })?.insertId
    ?? (Array.isArray(res) ? (res[0] as { insertId?: number })?.insertId : undefined);
  return insertId ?? null;
}

/** Replace the officer set for an entity (registers are authoritative, so full replace). */
export async function replaceCompanyOfficers(entityId: number, rows: InsertCompanyOfficer[]) {
  const db = await getDb();
  if (!db) return;
  await db.delete(companyOfficers).where(eq(companyOfficers.entityId, entityId));
  if (rows.length) await db.insert(companyOfficers).values(rows);
}

export async function listCompanyOfficers(entityId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(companyOfficers)
    .where(eq(companyOfficers.entityId, entityId))
    .orderBy(companyOfficers.seniorityRank);
}

/* ---------- Pipeline Brain (read-only aggregates) ---------- */

/**
 * Lead rows for the Brain graph, capped and ordered by recency.
 *
 * Returns the capped slice AND the uncapped total as separate values, because
 * the screen is required to print `showing 300 of N` rather than truncate
 * silently. Deriving the total from the slice length would make the cap
 * invisible exactly when it starts mattering.
 *
 * `verifiedExtract` is selected because the surviving-address count per lead can
 * only be read out of that JSON payload; nothing persists it as a column.
 */
export async function listBrainLeads(userId: number, productId: number | undefined, cap: number) {
  const db = await requireDb();
  const cond = productId
    ? and(eq(leads.userId, userId), eq(leads.productId, productId))
    : eq(leads.userId, userId);

  const [rows, totalRows] = await Promise.all([
    db.select({
      id: leads.id,
      companyName: leads.companyName,
      productId: leads.productId,
      stage: leads.stage,
      scoreLabel: leads.scoreLabel,
      scoreValue: leads.scoreValue,
      source: leads.source,
      researchStatus: leads.researchStatus,
      enrichmentStatus: leads.enrichmentStatus,
      verifiedExtractStatus: leads.verifiedExtractStatus,
      verifiedExtractAt: leads.verifiedExtractAt,
      verifiedExtract: leads.verifiedExtract,
      meetingStatus: leads.meetingStatus,
      hotAlertSent: leads.hotAlertSent,
      email: leads.email,
      updatedAt: leads.updatedAt,
    }).from(leads).where(cond).orderBy(desc(leads.updatedAt)).limit(cap),
    db.select({ n: sql<number>`count(*)` }).from(leads).where(cond),
  ]);

  return { rows, total: Number(totalRows[0]?.n ?? 0) };
}

/**
 * Pipeline-wide status tallies computed in SQL rather than in JS.
 *
 * The gate ladder needs counts over EVERY lead, not just the 300 shown in the
 * graph, otherwise the ladder would silently describe a subset while claiming to
 * describe the pipeline. Doing it as grouped counts keeps that correct without
 * pulling every row into memory.
 */
export async function getBrainStatusCounts(userId: number, productId?: number) {
  const db = await requireDb();
  const cond = productId
    ? and(eq(leads.userId, userId), eq(leads.productId, productId))
    : eq(leads.userId, userId);

  const [research, enrichment, extract, score, stage, source, total] = await Promise.all([
    db.select({ k: leads.researchStatus, n: sql<number>`count(*)` }).from(leads).where(cond).groupBy(leads.researchStatus),
    db.select({ k: leads.enrichmentStatus, n: sql<number>`count(*)` }).from(leads).where(cond).groupBy(leads.enrichmentStatus),
    db.select({ k: leads.verifiedExtractStatus, n: sql<number>`count(*)` }).from(leads).where(cond).groupBy(leads.verifiedExtractStatus),
    db.select({ k: leads.scoreLabel, n: sql<number>`count(*)` }).from(leads).where(cond).groupBy(leads.scoreLabel),
    db.select({ k: leads.stage, n: sql<number>`count(*)` }).from(leads).where(cond).groupBy(leads.stage),
    db.select({ k: leads.source, n: sql<number>`count(*)` }).from(leads).where(cond).groupBy(leads.source),
    db.select({ n: sql<number>`count(*)` }).from(leads).where(cond),
  ]);

  const tally = (rows: Array<{ k: string | null; n: number }>) => {
    const out: Record<string, number> = {};
    for (const r of rows) out[r.k ?? "null"] = Number(r.n);
    return out;
  };

  return {
    total: Number(total[0]?.n ?? 0),
    research: tally(research),
    enrichment: tally(enrichment),
    extract: tally(extract),
    score: tally(score),
    stage: tally(stage),
    source: tally(source),
  };
}

/**
 * Whether the deliverability table holds anything at all, plus the send-evidence
 * counters the Evidence Core gauge needs.
 *
 * `deliverability.stats` already aggregates grades, but it returns all-zeros both
 * when the table is empty and when the DB is unreachable — so it cannot answer
 * "has this ever run". That distinction is the whole point of this screen, hence
 * this separate row-presence probe.
 */
export async function getBrainDeliverabilityPresence() {
  const db = await getDb();
  if (!db) return null;
  const [rows] = await db
    .select({
      n: sql<number>`count(*)`,
      sends: sql<number>`coalesce(sum(${emailDeliverability.sentCount}), 0)`,
      delivered: sql<number>`coalesce(sum(${emailDeliverability.deliveredCount}), 0)`,
      hardBounces: sql<number>`coalesce(sum(${emailDeliverability.hardBounceCount}), 0)`,
      softBounces: sql<number>`coalesce(sum(${emailDeliverability.softBounceCount}), 0)`,
      complaints: sql<number>`coalesce(sum(${emailDeliverability.complaintCount}), 0)`,
      withSendGrade: sql<number>`sum(case when ${emailDeliverability.sendGrade} is not null then 1 else 0 end)`,
    })
    .from(emailDeliverability);
  return {
    rowCount: Number(rows?.n ?? 0),
    sends: Number(rows?.sends ?? 0),
    delivered: Number(rows?.delivered ?? 0),
    hardBounces: Number(rows?.hardBounces ?? 0),
    softBounces: Number(rows?.softBounces ?? 0),
    complaints: Number(rows?.complaints ?? 0),
    withSendGrade: Number(rows?.withSendGrade ?? 0),
  };
}

/**
 * Outreach send/reply tallies, used by the send and webhook rungs.
 *
 * `productId` matters for honesty rather than for performance: every other block
 * the Brain reads is scoped to the selected product, so an unscoped tally here
 * would print account-wide sends beside product-scoped survivors and silently
 * change the denominator between two panels of the same ladder. Neither
 * `outreach_messages` nor `replies` carries a productId column, so the scope is
 * applied by joining through the owning lead.
 */
export async function getBrainOutreachCounts(userId: number, productId?: number) {
  const db = await requireDb();
  const outreachScope = productId
    ? and(eq(outreachMessages.userId, userId), eq(leads.productId, productId))
    : eq(outreachMessages.userId, userId);
  const replyScope = productId
    ? and(eq(replies.userId, userId), eq(leads.productId, productId))
    : eq(replies.userId, userId);

  const outreachFrom = () => {
    const q = db.select({ k: outreachMessages.status, n: sql<number>`count(*)` }).from(outreachMessages);
    return productId ? q.innerJoin(leads, eq(leads.id, outreachMessages.leadId)) : q;
  };
  const perLeadFrom = () => {
    const q = db
      .select({ leadId: outreachMessages.leadId, lastSentAt: sql<Date | null>`max(${outreachMessages.sentAt})` })
      .from(outreachMessages);
    return productId ? q.innerJoin(leads, eq(leads.id, outreachMessages.leadId)) : q;
  };
  const repliesFrom = () => {
    const q = db.select({ k: replies.sentiment, n: sql<number>`count(*)` }).from(replies);
    return productId ? q.innerJoin(leads, eq(leads.id, replies.leadId)) : q;
  };

  const [byStatus, replyRows, sentLeads] = await Promise.all([
    outreachFrom().where(outreachScope).groupBy(outreachMessages.status),
    repliesFrom().where(replyScope).groupBy(replies.sentiment),
    perLeadFrom().where(outreachScope).groupBy(outreachMessages.leadId),
  ]);

  const tally = (rows: Array<{ k: string | null; n: number }>) => {
    const out: Record<string, number> = {};
    for (const r of rows) out[r.k ?? "null"] = Number(r.n);
    return out;
  };

  const openRepliesQuery = db.select({ n: sql<number>`count(*)` }).from(replies);
  const [openReplies] = await (productId
    ? openRepliesQuery
        .innerJoin(leads, eq(leads.id, replies.leadId))
        .where(and(eq(replies.userId, userId), eq(replies.status, "open"), eq(leads.productId, productId)))
    : openRepliesQuery.where(and(eq(replies.userId, userId), eq(replies.status, "open"))));

  return {
    byStatus: tally(byStatus),
    sentiment: tally(replyRows),
    openReplies: Number(openReplies?.n ?? 0),
    perLead: sentLeads.map(r => ({
      leadId: r.leadId,
      lastSentAt: r.lastSentAt ? new Date(r.lastSentAt).getTime() : null,
    })),
  };
}

/** Lead ids that have at least one reply, for the "sent, no reply" stall lane. */
export async function listBrainRepliedLeadIds(userId: number) {
  const db = await requireDb();
  const rows = await db.select({ leadId: replies.leadId })
    .from(replies).where(eq(replies.userId, userId)).groupBy(replies.leadId);
  return rows.map(r => r.leadId);
}

/**
 * Effective-grade distribution for the donut.
 *
 * The effective grade is send evidence when present, otherwise the DNS
 * assessment — the same precedence `effectiveGrade` applies per row. Expressing
 * it as one grouped count keeps the donut consistent with the detail views
 * without loading every address.
 */
export async function getBrainGradeDistribution() {
  const db = await getDb();
  if (!db) return null;
  // Grouping by the two raw columns rather than by the COALESCE expression: this
  // database runs with `ONLY_FULL_GROUP_BY`, which rejects selecting a projected
  // expression built from columns that are not themselves in the GROUP BY. The
  // precedence fold (send evidence beats DNS assessment) is applied in JS below,
  // which produces exactly the same buckets from at most a few dozen rows.
  const rows = await db
    .select({
      sendGrade: emailDeliverability.sendGrade,
      assessedGrade: emailDeliverability.assessedGrade,
      n: sql<number>`count(*)`,
    })
    .from(emailDeliverability)
    .groupBy(emailDeliverability.sendGrade, emailDeliverability.assessedGrade);
  const out: Record<string, number> = {};
  for (const r of rows) {
    const key = r.sendGrade ?? r.assessedGrade ?? "ungraded";
    out[key] = (out[key] ?? 0) + Number(r.n);
  }
  return out;
}
