import { int, mysqlEnum, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";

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
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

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
  companyBackground: text("companyBackground"),
  painPoints: text("painPoints"),
  icpRelevance: text("icpRelevance"),
  // Contact enrichment (Find Contact Info) — JSON payload with emails/phones/management/sources
  contactEnrichment: text("contactEnrichment"),
  enrichmentStatus: mysqlEnum("enrichmentStatus", ["none", "enriching", "done", "failed"]).default("none").notNull(),
  // Extract verified info — distilled JSON: founding/current directors + API-verified emails/phones
  verifiedExtract: text("verifiedExtract"),
  verifiedExtractStatus: mysqlEnum("verifiedExtractStatus", ["none", "extracting", "done", "failed"]).default("none").notNull(),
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
  settingKey: varchar("settingKey", { length: 100 }).notNull().unique(),
  settingValue: text("settingValue"),
  scheduleCronTaskUid: varchar("schedule_cron_task_uid", { length: 65 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type AppSetting = typeof appSettings.$inferSelect;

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
  status: mysqlEnum("status", ["queued", "running", "paused", "done", "failed"]).default("queued").notNull(),
  lastError: varchar("lastError", { length: 500 }),
  lastBatchAt: timestamp("lastBatchAt"),
  finishedAt: timestamp("finishedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type BulkJob = typeof bulkJobs.$inferSelect;
export type InsertBulkJob = typeof bulkJobs.$inferInsert;
