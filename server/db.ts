import { and, desc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import {
  InsertUser, users, authAccounts, authSessions,
  InsertProduct, products,
  InsertLead, leads,
  InsertOutreachMessage, outreachMessages,
  InsertSequenceStep, sequenceSteps,
  InsertActivity, activities,
  appSettings,
} from "../drizzle/schema";
import { InsertImportJob, importJobs, InsertBulkJob, bulkJobs } from "../drizzle/schema";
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

export type GoogleIdentity = { subject: string; email: string; name: string | null };

/** Link a verified Google identity while retaining data on an existing email-matched account. */
export async function getOrCreateGoogleUser(identity: GoogleIdentity) {
  const db = await requireDb();
  const account = (await db.select({ userId: authAccounts.userId }).from(authAccounts)
    .where(and(eq(authAccounts.provider, "google"), eq(authAccounts.providerAccountId, identity.subject))).limit(1))[0];
  let user = account ? (await db.select().from(users).where(eq(users.id, account.userId)).limit(1))[0] : undefined;
  if (!user) user = (await db.select().from(users).where(eq(users.openId, `google:${identity.subject}`)).limit(1))[0];
  if (!user) user = (await db.select().from(users).where(eq(users.email, identity.email)).limit(1))[0];
  if (!user) {
    const [created] = await db.insert(users).values({
      openId: `google:${identity.subject}`, name: identity.name, email: identity.email,
      loginMethod: "google", emailVerified: 1, lastSignedIn: new Date(),
    });
    user = (await db.select().from(users).where(eq(users.id, Number(created.insertId))).limit(1))[0];
  }
  if (!user) throw new Error("Could not create Google user");
  if (!account) await db.insert(authAccounts).values({ userId: user.id, provider: "google", providerAccountId: identity.subject });
  await db.update(users).set({ name: identity.name ?? user.name, email: identity.email, loginMethod: "google", emailVerified: 1, lastSignedIn: new Date() }).where(eq(users.id, user.id));
  return (await db.select().from(users).where(eq(users.id, user.id)).limit(1))[0];
}

export async function createAuthSession(userId: number, metadata: { userAgent?: string | null; ipAddress?: string | null }) {
  const db = await requireDb();
  const token = (await import("node:crypto")).randomBytes(48).toString("base64url");
  await db.insert(authSessions).values({
    userId, token, expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30),
    userAgent: metadata.userAgent?.slice(0, 1000) ?? null, ipAddress: metadata.ipAddress?.slice(0, 64) ?? null,
  });
  return token;
}

export async function getUserByAuthSession(token: string) {
  const db = await requireDb();
  const session = (await db.select().from(authSessions).where(eq(authSessions.token, token)).limit(1))[0];
  if (!session) return undefined;
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.delete(authSessions).where(eq(authSessions.id, session.id));
    return undefined;
  }
  return (await db.select().from(users).where(eq(users.id, session.userId)).limit(1))[0];
}

export async function deleteAuthSession(token: string) {
  const db = await getDb();
  if (db && token) await db.delete(authSessions).where(eq(authSessions.token, token));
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

export async function getLead(id: number, userId: number) {
  const db = await requireDb();
  const rows = await db.select().from(leads).where(and(eq(leads.id, id), eq(leads.userId, userId))).limit(1);
  return rows[0];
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

/* ---------- Activities ---------- */
export async function logActivity(data: InsertActivity) {
  const db = await requireDb();
  await db.insert(activities).values(data);
}

export async function listActivities(userId: number, limit = 30) {
  const db = await requireDb();
  return db.select().from(activities).where(eq(activities.userId, userId)).orderBy(desc(activities.createdAt)).limit(limit);
}

/* ---------- App settings ---------- */
export async function getSetting(key: string) {
  const db = await requireDb();
  const rows = await db.select().from(appSettings).where(eq(appSettings.settingKey, key)).limit(1);
  return rows[0];
}

export async function setSetting(key: string, value: string | null, cronTaskUid?: string | null) {
  const db = await requireDb();
  const existing = await getSetting(key);
  if (existing) {
    await db.update(appSettings).set({
      settingValue: value,
      ...(cronTaskUid !== undefined ? { scheduleCronTaskUid: cronTaskUid } : {}),
    }).where(eq(appSettings.settingKey, key));
  } else {
    await db.insert(appSettings).values({
      settingKey: key,
      settingValue: value,
      scheduleCronTaskUid: cronTaskUid ?? null,
    });
  }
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
