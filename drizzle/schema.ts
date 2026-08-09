import { index, int, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 * Extend this file with additional tables as your product grows.
 * Columns use camelCase to match both database fields and generated types.
 */
export const users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  /**
   * scrypt hash of the account password; `null` for accounts that only ever
   * signed in through an OAuth provider. A null here is meaningful — password
   * login must answer "use Google" rather than "wrong password".
   */
  passwordHash: varchar("passwordHash", { length: 255 }),
  phone: varchar("phone", { length: 32 }),
  /**
   * 1 once the address is proven. An int rather than a boolean because that is
   * what the live column already is. Provider-backed accounts are trusted via
   * their provider and are not held behind this gate.
   */
  emailVerified: int("emailVerified").default(0).notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Local email/password + Google sign-in tables. Defined in their own file to
 * keep the auth surface legible, re-exported here so every existing
 * `from "../drizzle/schema"` import keeps working.
 */
export {
  authSessions,
  authTokens,
  authAccounts,
} from "./authSchema";
export type {
  AuthSession,
  InsertAuthSession,
  AuthToken,
  InsertAuthToken,
  AuthAccount,
  InsertAuthAccount,
} from "./authSchema";

/** Products with ICP definition — the lead engine configuration */
export const products = mysqlTable("products", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  valueProposition: text("valueProposition"),
  icpIndustry: text("icpIndustry"),
  icpCompanySize: text("icpCompanySize"),
  icpJobTitles: text("icpJobTitles"),
  icpGeography: text("icpGeography"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Product = typeof products.$inferSelect;
export type InsertProduct = typeof products.$inferInsert;

/** Leads discovered/imported for a product */
export const leads = mysqlTable("leads", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  productId: int("productId").notNull(),
  companyName: varchar("companyName", { length: 255 }).notNull(),
  contactName: varchar("contactName", { length: 255 }),
  jobTitle: varchar("jobTitle", { length: 255 }),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 50 }),
  linkedinUrl: varchar("linkedinUrl", { length: 500 }),
  website: varchar("website", { length: 500 }),
  industry: varchar("industry", { length: 255 }),
  companySize: varchar("companySize", { length: 100 }),
  location: varchar("location", { length: 255 }),
  source: mysqlEnum("source", ["web_search", "csv_import", "manual", "places"]).default("manual").notNull(),
  sourceDetail: varchar("sourceDetail", { length: 500 }),
  /** Set when the lead came from a bulk file import (Feature 28) */
  importJobId: int("importJobId"),
  // Pipeline stage — labels exactly: New, Researched, Outreach Sent, Follow-Up, Meeting Booked, Closed
  stage: mysqlEnum("stage", ["new", "researched", "outreach_sent", "follow_up", "meeting_booked", "closed"]).default("new").notNull(),
  // AI research
  researchStatus: mysqlEnum("researchStatus", ["pending", "researching", "done", "failed"]).default("pending").notNull(),
  /**
   * When the row most recently entered `researching`. Written on the status flip
   * rather than on completion, so a sweep can tell a run that started ten
   * seconds ago from one whose process died days ago. See `staleJobs.ts`.
   */
  researchStartedAt: timestamp("researchStartedAt"),
  companyBackground: text("companyBackground"),
  painPoints: text("painPoints"),
  icpRelevance: text("icpRelevance"),
  // Contact enrichment (Find Contact Info) — JSON payload with emails/phones/management/sources
  contactEnrichment: text("contactEnrichment"),
  enrichmentStatus: mysqlEnum("enrichmentStatus", ["none", "enriching", "done", "failed"]).default("none").notNull(),
  /** When the row most recently entered `enriching`. See `researchStartedAt`. */
  enrichmentStartedAt: timestamp("enrichmentStartedAt"),
  // Extract verified info — distilled JSON: founding/current directors + API-verified emails/phones
  verifiedExtract: text("verifiedExtract"),
  verifiedExtractStatus: mysqlEnum("verifiedExtractStatus", ["none", "extracting", "done", "failed"]).default("none").notNull(),
  /**
   * When the row most recently entered `extracting`. Distinct from
   * `verifiedExtractAt`, which is only written on success and therefore cannot
   * date an in-flight or abandoned run.
   */
  verifiedExtractStartedAt: timestamp("verifiedExtractStartedAt"),
  verifiedExtractAt: timestamp("verifiedExtractAt"),
  // AI scoring — labels exactly: Hot, Warm, Cold
  scoreLabel: mysqlEnum("scoreLabel", ["hot", "warm", "cold"]),
  scoreValue: int("scoreValue"),
  scoreReasoning: text("scoreReasoning"),
  // Meeting booking — labels exactly: Requested, Confirmed, Completed
  meetingStatus: mysqlEnum("meetingStatus", ["none", "requested", "confirmed", "completed"]).default("none").notNull(),
  meetingMessage: text("meetingMessage"),
  meetingDate: timestamp("meetingDate"),
  hotAlertSent: int("hotAlertSent").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Lead = typeof leads.$inferSelect;
export type InsertLead = typeof leads.$inferInsert;

/** Generated outreach messages per lead per channel */
export const outreachMessages = mysqlTable("outreach_messages", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  leadId: int("leadId").notNull(),
  channel: mysqlEnum("channel", ["email", "linkedin", "sms"]).notNull(),
  subject: varchar("subject", { length: 500 }),
  body: text("body").notNull(),
  status: mysqlEnum("status", ["draft", "sent", "replied"]).default("draft").notNull(),
  sentAt: timestamp("sentAt"),
  repliedAt: timestamp("repliedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type OutreachMessage = typeof outreachMessages.$inferSelect;
export type InsertOutreachMessage = typeof outreachMessages.$inferInsert;

/** Follow-up sequence steps — Day 1, Day 3, Day 7 */
export const sequenceSteps = mysqlTable("sequence_steps", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  leadId: int("leadId").notNull(),
  stepNumber: int("stepNumber").notNull(),
  dayLabel: varchar("dayLabel", { length: 20 }).notNull(), // "Day 1", "Day 3", "Day 7"
  dayOffset: int("dayOffset").notNull(), // 0, 2, 6 days after sequence start
  channel: mysqlEnum("channel", ["email", "linkedin", "sms"]).default("email").notNull(),
  subject: varchar("subject", { length: 500 }),
  body: text("body"),
  status: mysqlEnum("status", ["pending", "sent", "replied", "skipped"]).default("pending").notNull(),
  scheduledFor: timestamp("scheduledFor"),
  sentAt: timestamp("sentAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SequenceStep = typeof sequenceSteps.$inferSelect;
export type InsertSequenceStep = typeof sequenceSteps.$inferInsert;

/** Activity log / alert history */
export const activities = mysqlTable("activities", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  leadId: int("leadId"),
  type: varchar("type", { length: 100 }).notNull(), // e.g. lead_created, research_done, scored, outreach_sent, reply_received, meeting_confirmed, hot_lead_alert, followup_auto_sent
  detail: text("detail"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Activity = typeof activities.$inferSelect;
export type InsertActivity = typeof activities.$inferInsert;

/** Captured lead replies with AI-suggested responses (Reply Inbox) */
export const replies = mysqlTable("replies", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  leadId: int("leadId").notNull(),
  channel: mysqlEnum("channel", ["email", "linkedin", "sms", "phone", "other"]).default("email").notNull(),
  body: text("body").notNull(),
  sentiment: mysqlEnum("sentiment", ["positive", "neutral", "negative", "objection"]),
  aiSuggestion: text("aiSuggestion"),
  suggestionStatus: mysqlEnum("suggestionStatus", ["pending", "generating", "ready", "failed"]).default("pending").notNull(),
  status: mysqlEnum("status", ["open", "handled"]).default("open").notNull(),
  receivedAt: timestamp("receivedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Reply = typeof replies.$inferSelect;
export type InsertReply = typeof replies.$inferInsert;

/** Customizable message templates for outreach + follow-ups */
export const emailTemplates = mysqlTable("email_templates", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  /** null = account-level default template; set = product-specific override */
  productId: int("productId"),
  templateKey: mysqlEnum("templateKey", ["initial_email", "followup_day3", "followup_day7"]).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  subject: varchar("subject", { length: 500 }),
  body: text("body").notNull(),
  isCustomized: int("isCustomized").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type EmailTemplate = typeof emailTemplates.$inferSelect;
export type InsertEmailTemplate = typeof emailTemplates.$inferInsert;

/** App-level settings, e.g. cron task uid */
export const appSettings = mysqlTable("app_settings", {
  id: int("id").autoincrement().primaryKey(),
  settingKey: varchar("settingKey", { length: 100 }).notNull(),
  settingValue: text("settingValue"),
  userId: int("userId"), // NULL = global setting, non-null = per-user override
  scheduleCronTaskUid: varchar("schedule_cron_task_uid", { length: 65 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  settingUserUnique: uniqueIndex("uk_setting_user").on(table.settingKey, table.userId),
}));

export type AppSetting = typeof appSettings.$inferSelect;
export type InsertAppSetting = typeof appSettings.$inferInsert;

/**
 * Feature 28 — bulk company-name import jobs.
 * A job is created per uploaded file; imported leads reference it, and the
 * auto-research queue walks the job's leads in small rate-limited batches.
 */
export const importJobs = mysqlTable("import_jobs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  productId: int("productId").notNull(),
  filename: varchar("filename", { length: 255 }).notNull(),
  companyColumn: varchar("companyColumn", { length: 255 }),
  /** Rows found in the file (after junk rows were skipped) */
  totalRows: int("totalRows").default(0).notNull(),
  /** Leads actually created */
  createdCount: int("createdCount").default(0).notNull(),
  /** Rows dropped because the company already existed for this product */
  duplicateCount: int("duplicateCount").default(0).notNull(),
  /** Rows dropped as unusable (blank/junk values) */
  skippedCount: int("skippedCount").default(0).notNull(),
  /** Whether the automatic contact research queue should run for this job */
  autoResearch: int("autoResearch").default(1).notNull(),
  status: mysqlEnum("status", ["importing", "queued", "researching", "done", "failed"]).default("importing").notNull(),
  /** Progress of the background research queue */
  researchedCount: int("researchedCount").default(0).notNull(),
  failedCount: int("failedCount").default(0).notNull(),
  lastBatchAt: timestamp("lastBatchAt"),
  finishedAt: timestamp("finishedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ImportJob = typeof importJobs.$inferSelect;
export type InsertImportJob = typeof importJobs.$inferInsert;

/**
 * Queued bulk lead actions — research / find contacts / extract verified /
 * start sequence — for selections of any size.
 *
 * Each lead is a slow web-grounded AI call (~5-25s), so a large selection
 * cannot be processed in one request without exceeding the platform's 180s
 * budget. A job stores the selected lead ids and a cursor; workers drain it in
 * server-safe batches, driven by the cron and by the UI's progress poller.
 */
export const bulkJobs = mysqlTable("bulk_jobs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  productId: int("productId").notNull(),
  kind: mysqlEnum("kind", ["research", "enrich", "extract", "sequence"]).notNull(),
  /** JSON array of lead ids, in the order the user selected them */
  leadIds: text("leadIds").notNull(),
  /** How many of leadIds have been handed to a worker so far */
  cursor: int("cursor").default(0).notNull(),
  totalCount: int("totalCount").default(0).notNull(),
  doneCount: int("doneCount").default(0).notNull(),
  failedCount: int("failedCount").default(0).notNull(),
  /** Leads the action did not apply to (e.g. a sequence was already running) */
  skippedCount: int("skippedCount").default(0).notNull(),
  /**
   * `cancelled` is deliberately distinct from `done`: a job the user stopped
   * early must never be reported as completed, because the difference between
   * "62 of 62 extracted" and "1 of 62 extracted, stopped" is the whole point of
   * the progress strip.
   */
  status: mysqlEnum("status", ["queued", "running", "paused", "done", "failed", "cancelled"]).default("queued").notNull(),
  lastError: varchar("lastError", { length: 500 }),
  lastBatchAt: timestamp("lastBatchAt"),
  finishedAt: timestamp("finishedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type BulkJob = typeof bulkJobs.$inferSelect;
export type InsertBulkJob = typeof bulkJobs.$inferInsert;

/**
 * A legally real company, identified by the number a government register gave it.
 * One row = one entity in one jurisdiction. Facts here come only from official
 * registers — never from AI inference — and every row records where it came from
 * and how fresh that source was.
 */
export const companyEntities = mysqlTable("company_entities", {
  id: int("id").autoincrement().primaryKey(),
  /** ISO country code of the register: IN, GB, FR */
  jurisdiction: varchar("jurisdiction", { length: 2 }).notNull(),
  /** CIN (India), company number (UK), SIREN (France). Unique within jurisdiction. */
  registryNumber: varchar("registryNumber", { length: 64 }).notNull(),
  /** Exact legal name as filed */
  legalName: varchar("legalName", { length: 500 }).notNull(),
  /** Normalised name used for matching (lowercase, suffixes/punctuation stripped) */
  normalizedName: varchar("normalizedName", { length: 500 }).notNull(),
  /** Register status mapped to a common vocabulary */
  status: mysqlEnum("status", ["active", "dormant", "dissolved", "struck_off", "liquidation", "unknown"]).default("unknown").notNull(),
  /** Verbatim status string from the register, for display and audit */
  statusRaw: varchar("statusRaw", { length: 120 }),
  incorporationDate: varchar("incorporationDate", { length: 20 }),
  dissolutionDate: varchar("dissolutionDate", { length: 20 }),
  registeredAddress: text("registeredAddress"),
  postalCode: varchar("postalCode", { length: 20 }),
  region: varchar("region", { length: 120 }),
  /** JSON array of activity codes (SIC for UK, NAF for FR, principal activity for IN) */
  activityCodes: text("activityCodes"),
  /** Size signals as filed: capital, employee band, accounts category, revenue */
  paidUpCapital: varchar("paidUpCapital", { length: 60 }),
  employeeBand: varchar("employeeBand", { length: 120 }),
  sizeCategory: varchar("sizeCategory", { length: 60 }),
  reportedRevenue: varchar("reportedRevenue", { length: 60 }),
  vatNumber: varchar("vatNumber", { length: 40 }),
  /** Contact email the company filed with the register (India publishes this; UK/FR do not) */
  registeredEmail: varchar("registeredEmail", { length: 320 }),
  latitude: varchar("latitude", { length: 32 }),
  longitude: varchar("longitude", { length: 32 }),
  /** Which register this came from, e.g. "INSEE/RNE", "Companies House", "MCA" */
  sourceRegister: varchar("sourceRegister", { length: 120 }).notNull(),
  /** Date the SOURCE data is current as of (may be far older than capturedAt for snapshots) */
  sourceAsOf: varchar("sourceAsOf", { length: 40 }),
  /**
   * Marketing suppression, persisted rather than recomputed.
   *
   * If this were derived on read, a cached row could be served as marketable
   * after the register had already flagged the person as protected. The legal
   * answer has to survive a cache hit, so it is stored with the record.
   */
  suppressed: int("suppressed").default(0).notNull(),
  suppressionReason: varchar("suppressionReason", { length: 300 }),
  /** Former/historic filed names, as a JSON array of { name, from, to }. */
  formerNames: text("formerNames"),
  /** When we fetched it */
  capturedAt: timestamp("capturedAt").defaultNow().notNull(),
  /** Full source payload for audit, so we never have to guess what the register said */
  rawPayload: text("rawPayload"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CompanyEntity = typeof companyEntities.$inferSelect;
export type InsertCompanyEntity = typeof companyEntities.$inferInsert;

/**
 * Officers/directors of an entity, as filed.
 *
 * Officer currency works differently per register, so `isCurrent` is set by the
 * adapter rather than inferred here:
 *  - UK: resignedOn is published, so isCurrent = (resignedOn is null)
 *  - FR: the register publishes only present officers, so isCurrent = true
 *  - IN: snapshot only — isCurrent reflects the snapshot date, not today
 */
export const companyOfficers = mysqlTable("company_officers", {
  id: int("id").autoincrement().primaryKey(),
  entityId: int("entityId").notNull(),
  name: varchar("name", { length: 300 }).notNull(),
  /** Role verbatim from the register, e.g. "Directeur Général", "Managing Director" */
  role: varchar("role", { length: 200 }),
  /** Seniority rank computed from role: lower = more senior. 999 = not a decision-maker. */
  seniorityRank: int("seniorityRank").default(999).notNull(),
  /** Officer identifier where the register issues one (DIN in India) */
  officerNumber: varchar("officerNumber", { length: 64 }),
  appointedOn: varchar("appointedOn", { length: 20 }),
  resignedOn: varchar("resignedOn", { length: 20 }),
  isCurrent: int("isCurrent").default(1).notNull(),
  /** True when the officer is an organisation rather than a person */
  isCorporate: int("isCorporate").default(0).notNull(),
  birthYear: varchar("birthYear", { length: 8 }),
  nationality: varchar("nationality", { length: 80 }),
  sourceRegister: varchar("sourceRegister", { length: 120 }).notNull(),
  sourceAsOf: varchar("sourceAsOf", { length: 40 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type CompanyOfficer = typeof companyOfficers.$inferSelect;
export type InsertCompanyOfficer = typeof companyOfficers.$inferInsert;

/**
 * Durable per-address deliverability evidence.
 *
 * Two very different kinds of evidence live here, and keeping them in separate
 * columns is the entire point of the table:
 *  - `assessedGrade` is what free DNS/syntax checking concluded. It can never
 *    exceed "plausible", because no amount of DNS proves a mailbox exists.
 *  - `sendGrade` is ground truth from a real send outcome reported by the Resend
 *    webhook, and is the ONLY source of a "confirmed_*" grade.
 *
 * A row may hold one, the other, or both. The effective grade always prefers
 * send evidence, because an actual bounce outranks any inference.
 */
export const emailDeliverability = mysqlTable("email_deliverability", {
  id: int("id").autoincrement().primaryKey(),
  /** Lower-cased address; unique so evidence accumulates instead of duplicating. */
  email: varchar("email", { length: 320 }).notNull().unique(),
  domain: varchar("domain", { length: 255 }).notNull(),

  /* --- free assessment: hard_invalid | risky | plausible (never confirmed_*) --- */
  assessedGrade: varchar("assessedGrade", { length: 32 }),
  assessedSummary: text("assessedSummary"),
  /** JSON array of DeliverabilitySignal */
  assessedSignals: text("assessedSignals"),
  provider: varchar("provider", { length: 32 }),
  hasSpf: int("hasSpf"),
  hasDmarc: int("hasDmarc"),
  isRoleAddress: int("isRoleAddress"),
  isFreeProvider: int("isFreeProvider"),
  isDisposable: int("isDisposable"),
  nullMx: int("nullMx"),
  suggestedDomain: varchar("suggestedDomain", { length: 255 }),
  assessedAt: timestamp("assessedAt"),

  /* --- ground truth from real sends: confirmed_deliverable | confirmed_invalid --- */
  sendGrade: varchar("sendGrade", { length: 32 }),
  /** Why the send verdict was reached, e.g. the provider's bounce reason */
  sendEvidence: text("sendEvidence"),
  /** Resend bounce classification: Permanent | Transient | Undetermined */
  bounceType: varchar("bounceType", { length: 32 }),
  bounceSubType: varchar("bounceSubType", { length: 64 }),
  /** Provider message id that produced the verdict, for audit */
  providerMessageId: varchar("providerMessageId", { length: 128 }),
  sendEvidenceAt: timestamp("sendEvidenceAt"),

  /* --- running counters; a repeatedly-bouncing address deserves suppression --- */
  sentCount: int("sentCount").default(0).notNull(),
  deliveredCount: int("deliveredCount").default(0).notNull(),
  hardBounceCount: int("hardBounceCount").default(0).notNull(),
  softBounceCount: int("softBounceCount").default(0).notNull(),
  complaintCount: int("complaintCount").default(0).notNull(),

  /** Once true, this address must never be sent to again */
  suppressed: int("suppressed").default(0).notNull(),
  suppressedReason: varchar("suppressedReason", { length: 255 }),

  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type EmailDeliverability = typeof emailDeliverability.$inferSelect;
export type InsertEmailDeliverability = typeof emailDeliverability.$inferInsert;

/**
 * One row per web-grounding attempt, including the ones that cost nothing.
 *
 * This table exists because the SearXNG-vs-BYO-key question was being argued
 * from a projected 30k searches/month while nothing was counting. Counting
 * SEARCHES alone would measure the wrong scarcity: at ~90k tokens for a single
 * provider-side search, the daily token quota breaks long before any search
 * quota does. So every row carries both, and the binding constraint becomes
 * visible instead of assumed.
 *
 * Cache hits are recorded as `rung = "cache"` with zero tokens and zero credits.
 * That is deliberate: a hit is a real answer served, so omitting it would make
 * the cache look like a fall in demand rather than a saving. With the row
 * present, cache leverage reads directly off the same table.
 */
export const groundingUsage = mysqlTable("grounding_usage", {
  id: int("id").autoincrement().primaryKey(),
  /** "cache" | "retrieve-then-prompt" | "provider-side" */
  rung: varchar("rung", { length: 32 }).notNull(),
  /** Whether the rung produced a usable answer; failed attempts are counted too. */
  ok: int("ok").notNull(),
  /** Model tokens consumed. The binding budget, hence never nullable. */
  tokens: int("tokens").default(0).notNull(),
  /** Search-provider credits (Tavily); zero for provider-side and cache. */
  credits: int("credits").default(0).notNull(),
  ms: int("ms").default(0).notNull(),
  /** Model that produced the prose, for cost attribution across providers. */
  provider: varchar("provider", { length: 64 }),
  model: varchar("model", { length: 128 }),
  /** Truncated query text — enough to spot repeated work, not a full log. */
  queryPreview: varchar("queryPreview", { length: 255 }),
  /** Failure reason when ok = 0, so quota exhaustion is distinguishable. */
  error: varchar("error", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type GroundingUsage = typeof groundingUsage.$inferSelect;
export type InsertGroundingUsage = typeof groundingUsage.$inferInsert;

/**
 * Cached research output keyed by normalised company identity.
 *
 * Caching the FINAL research output rather than raw search results is what makes
 * this cut both budgets at once: a hit skips the retrieval spend and the model
 * spend together. Caching search results would have saved credits while still
 * paying full tokens on every repeat, which is the smaller half of the problem.
 *
 * Keyed by normalised identity rather than lead id on purpose — two users
 * researching the same company are doing identical work, and the second should
 * pay nothing for it.
 */
export const researchCache = mysqlTable("research_cache", {
  id: int("id").autoincrement().primaryKey(),
  /** Normalised company key: domain when known, else slugged name + region. */
  cacheKey: varchar("cacheKey", { length: 255 }).notNull().unique(),
  /** Human-readable identity behind the key, for debugging key collisions. */
  identity: varchar("identity", { length: 500 }),
  /** JSON payload of the research notes and their citations. */
  payload: text("payload").notNull(),
  /** Rung that originally produced this, so cache value can be attributed. */
  sourceRung: varchar("sourceRung", { length: 32 }),
  /** Tokens the original miss cost — what each subsequent hit saves. */
  sourceTokens: int("sourceTokens").default(0).notNull(),
  hitCount: int("hitCount").default(0).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ResearchCache = typeof researchCache.$inferSelect;
export type InsertResearchCache = typeof researchCache.$inferInsert;

/**
 * One row per rung attempt in the AI provider ladder.
 *
 * Rows, not a counter column: a counter would have to be read-modify-written on
 * every call, which races under the concurrent bulk jobs this app runs, and it
 * would discard exactly the information needed to answer "why is today's research
 * worse than yesterday's" — namely which rung served it and why the rung above
 * declined. Aggregating rows by day is one GROUP BY; recovering per-rung history
 * from a bumped integer is impossible.
 *
 * Failed attempts are recorded too. A ladder that silently fell through two rungs
 * before answering looks identical to a healthy first-rung answer when only
 * successes are logged, and that difference is the whole point of the audit.
 */
export const llmUsage = mysqlTable("llm_usage", {
  id: int("id").autoincrement().primaryKey(),
  /**
   * User who triggered the call. Nullable because system/cron paths and legacy
   * rows have no owning user; per-user metering treats NULL as unattributed.
   */
  userId: int("userId"),
  /** Rung identity: "builtin" | "groq" | "selfhosted". */
  provider: varchar("provider", { length: 32 }).notNull(),
  /** Model actually asked, so cost/quality can be attributed within a provider. */
  model: varchar("model", { length: 128 }),
  /** Caller label (e.g. "research", "score"), for per-feature attribution. */
  label: varchar("label", { length: 96 }),
  /** 1 when this rung produced a usable, validated answer. */
  ok: int("ok").notNull(),
  /**
   * Why this rung did not answer, drawn from a small vocabulary rather than free
   * text so the ladder's behaviour stays queryable:
   * "quota" | "unreachable" | "empty" | "error".
   */
  outcome: varchar("outcome", { length: 32 }),
  /** Truncated diagnostic; never the full prompt or reply. */
  detail: varchar("detail", { length: 500 }),
  ms: int("ms").default(0).notNull(),
  /**
   * Local calendar day as YYYY-MM-DD, denormalised on write. Free-tier limits
   * reset on a daily boundary, so the day is the unit these rows are read by;
   * deriving it from `createdAt` at query time would make every dashboard read
   * depend on the server's timezone at that moment rather than at call time.
   */
  day: varchar("day", { length: 10 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  userDayIdx: index("idx_user_day").on(table.userId, table.day),
}));

export type LlmUsage = typeof llmUsage.$inferSelect;
export type InsertLlmUsage = typeof llmUsage.$inferInsert;
