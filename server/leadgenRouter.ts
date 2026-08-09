import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as db from "./db";
import { listAllLeadIds, listDailyHotCounts, listLeadActivities } from "./db";
import * as ai from "./aiEngine";
import { notifyOwner } from "./_core/notification";
import { protectedProcedure, router } from "./_core/trpc";
import { SEQUENCE_TEMPLATE } from "../shared/leadgen";
import { bulkRouter, inboxRouter, templatesRouter } from "./inboxTemplatesRouter";
import { importsRouter } from "./importRouter";
import { bulkActionsRouter } from "./bulkActionsRouter";
import { enrichLeadContacts, sanitizeDiscoveredLead, type EnrichedContact } from "./contactEnrichment";
import { extractVerifiedInfo, type VerifiedExtract } from "./verifiedExtraction";
import {
  AI_PROVIDER_SETTING,
  BUILTIN_QUOTA_EXHAUSTED,
  BuiltinQuotaExhaustedError,
  DEFAULT_AI_PROVIDER,
  DEFAULT_BUILTIN_MODEL,
  builtinJsonCall,
  getAiProvider,
} from "./aiProvider";
import {
  AI_BASE_URL_SETTING,
  AI_MODEL_SETTING,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  getAiConfig,
  testConnection,
} from "./selfHostedAi";
import {
  GROQ_KEY_SETTING,
  GroqQuotaExhaustedError,
  GroqUnavailableError,
  getGroqKey,
  groqJsonCall,
} from "./groqAi";
import {
  OPENROUTER_KEY_SETTING,
  getOpenRouterKey,
  openRouterJsonCall,
} from "./openRouterAi";
import {
  GEMINI_KEY_SETTING,
  GeminiQuotaExhaustedError,
  GeminiUnavailableError,
  geminiJsonCall,
  getGeminiKey,
} from "./geminiAi";
import { encryptSecret } from "./secretCrypto";
import {
  DEFAULT_FOLLOWUP_DAILY_CAP,
  DEFAULT_PUBLIC_BASE_URL,
  describeBaseUrlDrift,
  getFollowupDailyCap,
  getPublicBaseUrl,
  setFollowupDailyCap,
  setPublicBaseUrl,
} from "./outreachSettings";
import { buildGateRungs, buildQueueHubs, buildStallLanes, gateLadderTotals, type MaybeCount } from "./brainData";
import { BATCH_SIZE as BULK_BATCH_SIZE, KIND_LABELS as BULK_KIND_LABELS, LEAD_CONCURRENCY } from "./bulkQueue";
import { BATCH_SIZE as IMPORT_BATCH_SIZE } from "./importQueue";
import { deriveCronFacts, type RawScheduleJob } from "./brainCron";
import { deliverabilityStats } from "./deliverabilityStore";
import { smtpEgressStatus } from "./smtpProbe";
import { registryAvailability } from "./registry";
import { listHeartbeatJobs } from "./_core/heartbeat";
import { COOKIE_NAME } from "@shared/const";

/**
 * Masks a provider key for display: only the last 4 characters stay readable.
 *
 * The UI never needs the real value back — it only needs to answer "is a key
 * saved, and is it the one I think it is?" — so the plaintext key never leaves
 * the server.
 */
function maskSecret(key: string): string {
  return key.length > 8 ? `${"•".repeat(Math.min(key.length - 4, 24))}${key.slice(-4)}` : "•".repeat(key.length);
}

const stageEnum = z.enum(["new", "researched", "outreach_sent", "follow_up", "meeting_booked", "closed"]);
const channelEnum = z.enum(["email", "linkedin", "sms"]);
const meetingEnum = z.enum(["none", "requested", "confirmed", "completed"]);

/**
 * How many lead nodes the Brain graph will draw.
 *
 * The cap exists because the graph is an SVG and a few thousand nodes stops being
 * readable long before it stops being renderable. The procedure returns the
 * uncapped total alongside, so the screen can say "showing N of M" rather than
 * quietly implying the pipeline is smaller than it is.
 */
const NODE_CAP = 300;

/**
 * Read the per-address figures that only exist inside the stored extract JSON.
 *
 * Nothing persists a surviving-address count as a column, so the alternative to
 * parsing here would be inventing the number. Malformed or absent payloads yield
 * zeros rather than throwing, because one bad row should not blank the screen.
 */
function parseExtract(raw: string | null): {
  seen: number;
  syntaxOk: number;
  surviving: number;
  confirmedMailboxes: number;
} {
  if (!raw) return { seen: 0, syntaxOk: 0, surviving: 0, confirmedMailboxes: 0 };
  try {
    const parsed = JSON.parse(raw) as VerifiedExtract;
    const addresses = [
      ...(parsed.companyEmails ?? []),
      ...(parsed.people ?? []).flatMap(p => p.emails ?? []),
    ];
    const seen = addresses.length;
    // Every stored address already passed syntax validation at write time, so
    // "well-formed" is the count of rows that exist, not a re-check.
    const syntaxOk = seen;
    const surviving = addresses.filter(a => a.status === "verified" && !a.suppressed).length;
    const confirmedMailboxes = addresses.filter(a => a.confidence === "mailbox_confirmed").length;
    return { seen, syntaxOk, surviving, confirmedMailboxes };
  } catch {
    return { seen: 0, syntaxOk: 0, surviving: 0, confirmedMailboxes: 0 };
  }
}

/**
 * Ask the scheduler what is actually registered.
 *
 * Returns null schedules (not an empty list) when the lookup fails, so the Brain
 * can distinguish "no schedules exist" from "we could not find out" — those are
 * different facts and only one of them is a pipeline problem.
 */
async function readCronFacts(req: { headers: Record<string, unknown> }) {
  const now = Date.now();
  try {
    const cookieHeader = typeof req.headers.cookie === "string" ? req.headers.cookie : "";
    const match = cookieHeader
      .split(";")
      .map(c => c.trim())
      .find(c => c.startsWith(`${COOKIE_NAME}=`));
    let token = match ? decodeURIComponent(match.slice(COOKIE_NAME.length + 1)) : undefined;
    if (!token) {
      const auth = req.headers.authorization;
      if (typeof auth === "string" && auth.startsWith("Bearer ")) token = auth.slice(7);
    }
    if (!token) {
      return deriveCronFacts(null, now, "no session token available to query the scheduler");
    }
    const res = await listHeartbeatJobs(token, { pageSize: 50 });
    const jobs: RawScheduleJob[] = res.jobs.map(j => ({
      name: j.name,
      cronExpression: j.cronExpression,
      isEnable: j.isEnable,
      lastExecutedAt: j.lastExecutedAt ?? null,
      nextExecutionAt: j.nextExecutionAt ?? null,
    }));
    return deriveCronFacts(jobs, now);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "unknown error";
    return deriveCronFacts(null, now, `scheduler lookup failed: ${detail}`);
  }
}

/**
 * Queue depth from the job tables.
 *
 * Both tables are currently empty, and that is reported as `hasHistory: false`
 * rather than as a queue of depth zero, because "nothing is waiting" and "this
 * subsystem has never run" should not render identically.
 */
interface QueueRow {
  status: string;
  /** Items the job set out to process. */
  total: number;
  /** Items it has finished, successfully or not. */
  processed: number;
  /** Statuses that mean work is still outstanding for this table. */
  activeStatuses: readonly string[];
}

export interface QueueSummary {
  /** False when the table holds no row at all — never ran, as opposed to idle. */
  hasHistory: boolean;
  queued: MaybeCount;
  running: MaybeCount;
  done: MaybeCount;
  failed: MaybeCount;
  /** Items still outstanding across active jobs. */
  pendingItems: MaybeCount;
}

function summarizeQueueRows(rows: QueueRow[]): QueueSummary {
  if (rows.length === 0) {
    return { hasHistory: false, queued: null, running: null, done: null, failed: null, pendingItems: null };
  }
  const byStatus: Record<string, number> = {};
  let pendingItems = 0;
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    if (r.activeStatuses.includes(r.status)) {
      pendingItems += Math.max(0, r.total - r.processed);
    }
  }
  return {
    hasHistory: true,
    // `paused` and `cancelled` are counted separately from `queued` on purpose:
    // a job the user stopped is not waiting for a worker.
    queued: byStatus.queued ?? 0,
    running: (byStatus.running ?? 0) + (byStatus.researching ?? 0) + (byStatus.importing ?? 0),
    done: byStatus.done ?? 0,
    failed: (byStatus.failed ?? 0) + (byStatus.cancelled ?? 0),
    pendingItems,
  };
}

function summarizeQueues(
  bulk: Array<{ status: string; totalCount: number; doneCount: number; failedCount: number; skippedCount: number }>,
  imports: Array<{ status: string; totalRows: number; researchedCount: number; failedCount: number; skippedCount: number; duplicateCount: number }>,
) {
  return {
    bulk: summarizeQueueRows(
      bulk.map(r => ({
        status: r.status,
        total: r.totalCount,
        processed: r.doneCount + r.failedCount + r.skippedCount,
        activeStatuses: ["queued", "running"] as const,
      })),
    ),
    imports: summarizeQueueRows(
      imports.map(r => ({
        status: r.status,
        // Duplicates and junk rows never enter the research queue, so they are
        // already accounted for rather than pending.
        total: Math.max(0, r.totalRows - r.duplicateCount - r.skippedCount),
        processed: r.researchedCount + r.failedCount,
        activeStatuses: ["queued", "researching", "importing"] as const,
      })),
    ),
  };
}

async function requireLead(leadId: number, userId: number) {
  const lead = await db.getLead(leadId, userId);
  if (!lead) throw new TRPCError({ code: "NOT_FOUND", message: "Lead not found" });
  return lead;
}

async function requireProduct(productId: number, userId: number) {
  const product = await db.getProduct(productId, userId);
  if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Product not found" });
  return product;
}

/** Research + score a single lead, update stage, fire Hot alert. Shared by single & bulk actions. */
export async function runResearchAndScore(userId: number, leadId: number) {
  const lead = await requireLead(leadId, userId);
  const product = await requireProduct(lead.productId, userId);
  // The start time is written with the status flip, not on completion, so a run
  // whose process dies still leaves behind when it began. That timestamp is the
  // only evidence the stale sweep has to work from — recorded after the fact it
  // would never be recorded at all for exactly the runs that need rescuing.
  await db.updateLead(leadId, userId, { researchStatus: "researching", researchStartedAt: new Date() });
  try {
    const r = await ai.researchAndScoreLead(product, lead);
    await db.updateLead(leadId, userId, {
      researchStatus: "done",
      companyBackground: r.companyBackground,
      painPoints: r.painPoints,
      icpRelevance: r.icpRelevance,
      scoreLabel: r.scoreLabel,
      scoreValue: r.scoreValue,
      scoreReasoning: r.scoreReasoning,
      jobTitle: lead.jobTitle || r.inferredJobTitle || undefined,
      stage: lead.stage === "new" ? "researched" : lead.stage,
    });
    await db.logActivity({ userId, leadId, type: "research_done", detail: `Researched & scored ${lead.companyName}: ${r.scoreLabel.toUpperCase()} (${r.scoreValue})` });
    // Alert trigger: Hot lead discovered (once per lead)
    if (r.scoreLabel === "hot" && lead.hotAlertSent === 0) {
      await db.updateLead(leadId, userId, { hotAlertSent: 1 });
      await db.logActivity({ userId, leadId, type: "hot_lead_alert", detail: `Hot lead discovered: ${lead.companyName} (score ${r.scoreValue})` });
      notifyOwner({
        title: `Hot lead discovered: ${lead.companyName}`,
        content: `${lead.companyName} scored ${r.scoreValue}/100 (Hot). ${r.scoreReasoning}`,
      }).catch(() => {});
    }
    return { ok: true as const, leadId, score: r.scoreLabel, value: r.scoreValue };
  } catch (err) {
    await db.updateLead(leadId, userId, { researchStatus: "failed" });
    throw err;
  }
}

/** Deep contact enrichment for one lead. Fills only empty contact fields; never overwrites existing data. */
export async function runContactEnrichment(userId: number, leadId: number, deterministicOnly = false) {
  const lead = await requireLead(leadId, userId);
  await db.updateLead(leadId, userId, { enrichmentStatus: "enriching", enrichmentStartedAt: new Date() });
  try {
    const result: EnrichedContact = await enrichLeadContacts(lead, { deterministicOnly });
    const updates: Record<string, unknown> = {
      enrichmentStatus: "done",
      contactEnrichment: JSON.stringify(result),
    };
    // Fill only empty fields — never overwrite user/existing data
    if (!lead.email && result.emails[0]) updates.email = result.emails[0].value;
    if (!lead.phone && result.phones[0]) updates.phone = result.phones[0].value;
    if (!lead.contactName && result.management[0]) {
      updates.contactName = result.management[0].name;
      if (!lead.jobTitle && result.management[0].title) updates.jobTitle = result.management[0].title;
    }
    await db.updateLead(leadId, userId, updates);
    const counts = `${result.emails.length} email(s), ${result.phones.length} phone(s), ${result.management.length} people`;
    await db.logActivity({ userId, leadId, type: "contact_enriched", detail: `Contact info researched for ${lead.companyName}: ${counts}` });
    return { ok: true as const, leadId, emails: result.emails.length, phones: result.phones.length, management: result.management.length };
  } catch (err) {
    await db.updateLead(leadId, userId, { enrichmentStatus: "failed" });
    throw err;
  }
}

/**
 * Fast-return wrapper: marks the lead as enriching immediately and runs the deep
 * research in the background so the HTTP request returns within a second (deep
 * research takes 60-120s and was hitting the production gateway's 524 timeout).
 * The frontend polls enrichment.status until the lead reaches done/failed.
 */
async function startContactEnrichment(userId: number, leadId: number) {
  await requireLead(leadId, userId);
  await db.updateLead(leadId, userId, { enrichmentStatus: "enriching", enrichmentStartedAt: new Date() });
  void runContactEnrichment(userId, leadId).catch(() => {
    /* enrichmentStatus is set to "failed" inside runContactEnrichment */
  });
  return { started: true as const, leadId };
}

/**
 * Distils raw research findings into the verified decision-maker record:
 * founding vs current director (deduped when the same person), plus emails and
 * phones that pass live verification (DNS/MX for mail, numbering-plan checks).
 */
export async function runVerifiedExtraction(userId: number, leadId: number) {
  const lead = await requireLead(leadId, userId);
  try {
    let enrichment: EnrichedContact | null = null;
    if (lead.contactEnrichment) {
      try {
        enrichment = JSON.parse(lead.contactEnrichment) as EnrichedContact;
      } catch {
        enrichment = null;
      }
    }
    const result: VerifiedExtract = await extractVerifiedInfo(lead, enrichment);
    const updates: Record<string, unknown> = {
      verifiedExtractStatus: "done",
      verifiedExtract: JSON.stringify(result),
      verifiedExtractAt: new Date(),
    };
    // Promote the strongest verified contact into empty lead fields only.
    const primaryPerson = result.people[0];
    const bestEmail = result.people.flatMap(p => p.emails).find(e => e.status === "verified")
      ?? result.companyEmails.find(e => e.status === "verified")
      ?? result.companyEmails[0];
    const bestPhone = result.people.flatMap(p => p.phones).find(p => p.status === "verified")
      ?? result.companyPhones.find(p => p.status === "verified")
      ?? result.companyPhones[0];
    if (!lead.email && bestEmail) updates.email = bestEmail.value;
    if (!lead.phone && bestPhone) updates.phone = bestPhone.value;
    if (!lead.contactName && primaryPerson) {
      updates.contactName = primaryPerson.name;
      if (!lead.jobTitle && primaryPerson.title) updates.jobTitle = primaryPerson.title;
    }
    if (!lead.website && result.companyDomain) updates.website = `https://${result.companyDomain}`;
    // Company profile facts that back the Industry / Location table columns.
    // Same rule as contacts: fill blanks only, never overwrite what the user
    // or an import already set.
    if (!lead.industry && result.profile.industry) updates.industry = result.profile.industry;
    if (!lead.location && result.profile.location) updates.location = result.profile.location;
    if (!lead.companySize && result.profile.companySize) updates.companySize = result.profile.companySize;
    await db.updateLead(leadId, userId, updates);
    const detail = `Verified info extracted for ${lead.companyName}: ${result.stats.people} decision-maker(s), ${result.stats.verifiedEmails} verified email(s), ${result.stats.verifiedPhones} verified phone(s)`;
    await db.logActivity({ userId, leadId, type: "verified_extracted", detail });
    return { ok: true as const, leadId, ...result.stats };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await db.updateLead(leadId, userId, {
      verifiedExtractStatus: "failed",
      verifiedExtract: JSON.stringify({ error: errMsg }),
    });
    throw err;
  }
}

/**
 * Two-step pipeline: Find Contact Info → Extract Verified Info, run sequentially.
 *
 * This is the canonical entry point for any caller that wants the full verified
 * contact picture.  It is used by:
 *   - single "Extract verified info" button (via startVerifiedExtraction)
 *   - extractVerifiedBulk procedure
 *   - bulkQueue "extract" case
 *   - importQueue per-lead processing (after research & score)
 *   - leads.create with autoExtract=true
 *
 * Behaviour:
 *   1. If enrichment is already "done", skip it and go straight to extraction.
 *   2. If enrichment has never run (or previously failed), run it first.
 *   3. Always run verified extraction after step 1 completes (or is skipped).
 *
 * Errors in step 1 are recorded on the lead (enrichmentStatus="failed") but do
 * NOT abort step 2 — verified extraction can still succeed using its own web
 * search even without prior enrichment data.
 */
export async function runFullEnrichAndExtract(userId: number, leadId: number): Promise<void> {
  const lead = await requireLead(leadId, userId);
  // Step 1 — enrichment (skip if already done successfully)
  if (lead.enrichmentStatus !== "done") {
    try {
      /**
       * Deterministic-only here, deliberately. Verified extraction runs on the very
       * next line over the same evidence and asks the model for the same three
       * fields, then receives this result as `priorFindings` — so the classification
       * pass was being paid for twice and the second one was told the first one's
       * answer. The harvester still runs, because it is free and is what finds most
       * contacts. Measured cost of the duplicate: one grounding pass plus one LLM
       * call per lead, on a provider whose ceiling is the binding constraint.
       */
      await runContactEnrichment(userId, leadId, true);
    } catch {
      // enrichmentStatus is already set to "failed" inside runContactEnrichment.
      // Continue to step 2 regardless — verified extraction can still produce
      // results from its own web search even without prior enrichment data.
    }
  }
  // Step 2 — verified extraction (always run; picks up enrichment data if available)
  await runVerifiedExtraction(userId, leadId);
}

/**
 * Fast-return wrapper for the full two-step pipeline.
 *
 * Marks both status columns immediately so the UI can show progress, then runs
 * the pipeline in the background. The HTTP request returns within ~1s.
 *
 * Status transitions:
 *   - enrichmentStatus  → "enriching" (only if not already "done")
 *   - verifiedExtractStatus → "extracting"
 */
export async function startVerifiedExtraction(userId: number, leadId: number) {
  const lead = await requireLead(leadId, userId);
  const updates: Record<string, unknown> = {
    verifiedExtractStatus: "extracting",
    verifiedExtractStartedAt: new Date(),
  };
  // Only mark enrichment as "enriching" if it hasn't been done yet — we don't
  // want to clobber a successful enrichment result with a stale "enriching" status.
  if (lead.enrichmentStatus !== "done") {
    updates.enrichmentStatus = "enriching";
    updates.enrichmentStartedAt = new Date();
  }
  await db.updateLead(leadId, userId, updates);
  void runFullEnrichAndExtract(userId, leadId).catch(() => {
    // Individual step failures are recorded inside each runner.
  });
  return { started: true as const, leadId };
}

/** Start the Day 1/3/7 follow-up sequence for a lead. Shared by single & bulk actions. */
export async function startSequenceForLead(userId: number, leadId: number) {
  const lead = await requireLead(leadId, userId);
  const product = await requireProduct(lead.productId, userId);
  // First touch: use generated email if available, else generate now
  let messages = await db.listOutreachMessages(userId, lead.id);
  let emailMsg = messages.find(m => m.channel === "email");
  if (!emailMsg) {
    const gen = await ai.generateOutreach(product, lead);
    await db.upsertOutreachMessage({ userId, leadId: lead.id, channel: "email", subject: gen.email.subject, body: gen.email.body });
    await db.upsertOutreachMessage({ userId, leadId: lead.id, channel: "linkedin", subject: null, body: gen.linkedin.body });
    await db.upsertOutreachMessage({ userId, leadId: lead.id, channel: "sms", subject: null, body: gen.sms.body });
    messages = await db.listOutreachMessages(userId, lead.id);
    emailMsg = messages.find(m => m.channel === "email");
  }
  const followUps = await ai.generateFollowUps(product, lead, emailMsg?.body ?? "");
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const steps = SEQUENCE_TEMPLATE.map(t => {
    const fu = followUps.steps.find(s => s.dayLabel === t.dayLabel);
    return {
      userId,
      leadId: lead.id,
      stepNumber: t.stepNumber,
      dayLabel: t.dayLabel,
      dayOffset: t.dayOffset,
      channel: "email" as const,
      subject: t.stepNumber === 1 ? (emailMsg?.subject ?? "Quick intro") : (fu?.subject ?? `Follow-up ${t.dayLabel}`),
      body: t.stepNumber === 1 ? (emailMsg?.body ?? "") : (fu?.body ?? ""),
      status: t.stepNumber === 1 ? ("sent" as const) : ("pending" as const),
      scheduledFor: new Date(now.getTime() + t.dayOffset * dayMs),
      sentAt: t.stepNumber === 1 ? now : null,
    };
  });
  await db.createSequenceSteps(steps);
  if (emailMsg && emailMsg.status === "draft") {
    await db.updateOutreachMessage(emailMsg.id, userId, { status: "sent", sentAt: now });
  }
  await db.updateLead(lead.id, userId, { stage: lead.stage === "meeting_booked" || lead.stage === "closed" ? lead.stage : "follow_up" });
  await db.logActivity({ userId, leadId: lead.id, type: "sequence_started", detail: `Follow-up sequence started for ${lead.companyName} (Day 1 sent, Day 3 & Day 7 scheduled)` });
}

export const leadgenRouter = router({
  /* ---------- Feature 1: Product & ICP setup ---------- */
  products: router({
    list: protectedProcedure.query(({ ctx }) => db.listProducts(ctx.user.id)),
    get: protectedProcedure.input(z.object({ id: z.number() })).query(({ ctx, input }) => db.getProduct(input.id, ctx.user.id)),
    create: protectedProcedure.input(z.object({
      name: z.string().min(1).max(255),
      description: z.string().optional(),
      valueProposition: z.string().optional(),
      icpIndustry: z.string().optional(),
      icpCompanySize: z.string().optional(),
      icpJobTitles: z.string().optional(),
      icpGeography: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
      const id = await db.createProduct({ ...input, userId: ctx.user.id });
      await db.logActivity({ userId: ctx.user.id, type: "product_created", detail: `Product created: ${input.name}` });
      return { id };
    }),
    update: protectedProcedure.input(z.object({
      id: z.number(),
      name: z.string().min(1).max(255).optional(),
      description: z.string().optional(),
      valueProposition: z.string().optional(),
      icpIndustry: z.string().optional(),
      icpCompanySize: z.string().optional(),
      icpJobTitles: z.string().optional(),
      icpGeography: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      await db.updateProduct(id, ctx.user.id, data);
      return { ok: true };
    }),
    remove: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      await db.deleteProduct(input.id, ctx.user.id);
      return { ok: true };
    }),
    generateDetails: protectedProcedure.input(z.object({
      name: z.string().min(1).max(255),
      hints: z.string().max(2000).optional(),
    })).mutation(async ({ ctx, input }) => {
      const details = await ai.generateProductDetails(input.name, input.hints, ctx.user.id);
      await db.logActivity({ userId: ctx.user.id, type: "product_ai_generated", detail: `AI generated details for product: ${input.name}${details.foundOnWeb ? " (web research found)" : " (inferred from name)"}` });
      return details;
    }),
  }),

  /* ---------- Feature 2: Lead discovery ---------- */
  leads: router({
    list: protectedProcedure.input(z.object({ productId: z.number().optional() })).query(({ ctx, input }) => db.listLeads(ctx.user.id, input.productId)),
    get: protectedProcedure.input(z.object({ id: z.number() })).query(({ ctx, input }) => db.getLead(input.id, ctx.user.id)),
    create: protectedProcedure.input(z.object({
      productId: z.number(),
      companyName: z.string().min(1).max(255),
      contactName: z.string().optional(),
      jobTitle: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      linkedinUrl: z.string().optional(),
      website: z.string().optional(),
      industry: z.string().optional(),
      companySize: z.string().optional(),
      location: z.string().optional(),
      /**
       * When true the row is created and verified extraction starts immediately,
       * so a company name alone is enough to produce a populated lead. Defaults
       * to false to keep the previous programmatic/import callers unchanged.
       */
      autoExtract: z.boolean().optional(),
    })).mutation(async ({ ctx, input }) => {
      await requireProduct(input.productId, ctx.user.id);
      const { autoExtract, ...leadFields } = input;
      const id = await db.createLead({ ...leadFields, userId: ctx.user.id, source: "manual" });
      await db.logActivity({ userId: ctx.user.id, leadId: id, type: "lead_created", detail: `Lead added manually: ${input.companyName}` });
      if (!autoExtract) return { id, extracting: false as const };
      /**
       * Fire-and-forget: startVerifiedExtraction flips the row to "extracting"
       * before returning, so the table can paint the in-progress state on the
       * next refetch without the client waiting out the full ~40s extraction.
       * A failure to even start must not lose the lead the user just added.
       */
      try {
        await startVerifiedExtraction(ctx.user.id, id);
        return { id, extracting: true as const };
      } catch {
        return { id, extracting: false as const };
      }
    }),
    update: protectedProcedure.input(z.object({
      id: z.number(),
      companyName: z.string().min(1).max(255).optional(),
      contactName: z.string().optional(),
      jobTitle: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      linkedinUrl: z.string().optional(),
      website: z.string().optional(),
      industry: z.string().optional(),
      companySize: z.string().optional(),
      location: z.string().optional(),
    })).mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      await requireLead(id, ctx.user.id);
      await db.updateLead(id, ctx.user.id, data);
      return { ok: true };
    }),
    remove: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      await db.deleteLead(input.id, ctx.user.id);
      return { ok: true };
    }),
    discover: protectedProcedure.input(z.object({
      productId: z.number(),
      query: z.string().min(2).max(500),
      count: z.number().min(1).max(20).default(8),
    })).mutation(async ({ ctx, input }) => {
      const product = await requireProduct(input.productId, ctx.user.id);
      const found = await ai.discoverLeads(product, input.query, input.count);
      // AI suggestions are unverified: strip fabricated/masked contact data
      // (emails, phones, LinkedIn/website URLs) so leads arrive clean and the
      // user fills real contacts via Find Contact Info or Verified discovery.
      const rows = found.map(raw => {
        const f = sanitizeDiscoveredLead(raw);
        return {
          userId: ctx.user.id,
          productId: input.productId,
          companyName: f.companyName,
          contactName: f.contactName || null,
          jobTitle: f.jobTitle || null,
          email: null,
          phone: null,
          linkedinUrl: null,
          website: null,
          industry: raw.industry || null,
          companySize: raw.companySize || null,
          location: raw.location || null,
          source: "web_search" as const,
          sourceDetail: "AI suggestion (unverified — use Find Contact Info for real contacts)",
        };
      });
      await db.createLeadsBulk(rows);
      await db.logActivity({ userId: ctx.user.id, type: "leads_discovered", detail: `${rows.length} leads discovered for query "${input.query}"` });
      return { count: rows.length };
    }),
    discoverVerified: protectedProcedure.input(z.object({
      productId: z.number(),
      query: z.string().min(2).max(1000),
      location: z.string().min(2).max(1000),
      count: z.number().min(1).max(20).default(10),
    })).mutation(async ({ ctx, input }) => {
      await requireProduct(input.productId, ctx.user.id);
      const { searchVerifiedBusinessesMulti } = await import("./placesDiscovery");
      const businesses = await searchVerifiedBusinessesMulti(input.query, input.location, input.count);
      // Dedupe by company name (case-insensitive) against existing leads for this product
      const existing = await db.listLeads(ctx.user.id, input.productId);
      const existingNames = new Set(existing.map(l => l.companyName.trim().toLowerCase()));
      const fresh = businesses.filter(b => !existingNames.has(b.companyName.trim().toLowerCase()));
      if (fresh.length > 0) {
        await db.createLeadsBulk(fresh.map(b => ({
          userId: ctx.user.id,
          productId: input.productId,
          companyName: b.companyName,
          phone: b.phone,
          website: b.website,
          location: b.location,
          source: "places" as const,
          sourceDetail: `Google Places (verified)${b.rating ? ` — rating ${b.rating} (${b.ratingsTotal ?? 0} reviews)` : ""} — ${b.address}`,
        })));
      }
      await db.logActivity({
        userId: ctx.user.id,
        type: "leads_discovered",
        detail: `${fresh.length} verified leads found via Google Places for "${input.query}" in ${input.location}${businesses.length - fresh.length > 0 ? ` (${businesses.length - fresh.length} duplicates skipped)` : ""}`,
      });
      // Feature 14: auto-enrich — run AI research on the newly inserted verified leads.
      // Places gives no contact person, so research infers the likely decision-maker title.
      let enriched = 0;
      if (fresh.length > 0) {
        const after = await db.listLeads(ctx.user.id, input.productId);
        const freshNames = new Set(fresh.map(b => b.companyName.trim().toLowerCase()));
        const newLeads = after.filter(l => l.source === "places" && l.researchStatus === "pending" && freshNames.has(l.companyName.trim().toLowerCase()));
        for (const l of newLeads) {
          try {
            await runResearchAndScore(ctx.user.id, l.id);
            enriched++;
          } catch { /* individual enrichment failures shouldn't fail discovery */ }
        }
      }
      return { count: fresh.length, skipped: businesses.length - fresh.length, enriched };
    }),
    importCsv: protectedProcedure.input(z.object({
      productId: z.number(),
      rows: z.array(z.object({
        companyName: z.string().min(1),
        contactName: z.string().optional(),
        jobTitle: z.string().optional(),
        email: z.string().optional(),
        phone: z.string().optional(),
        linkedinUrl: z.string().optional(),
        website: z.string().optional(),
        industry: z.string().optional(),
        companySize: z.string().optional(),
        location: z.string().optional(),
      })).min(1).max(500),
    })).mutation(async ({ ctx, input }) => {
      await requireProduct(input.productId, ctx.user.id);
      await db.createLeadsBulk(input.rows.map(r => ({
        ...r,
        userId: ctx.user.id,
        productId: input.productId,
        source: "csv_import" as const,
        sourceDetail: "CSV import",
      })));
      await db.logActivity({ userId: ctx.user.id, type: "leads_imported", detail: `${input.rows.length} leads imported from CSV` });
      return { count: input.rows.length };
    }),
    /* ---------- Feature 8: pipeline stage move ---------- */
    setStage: protectedProcedure.input(z.object({ id: z.number(), stage: stageEnum })).mutation(async ({ ctx, input }) => {
      await requireLead(input.id, ctx.user.id);
      await db.updateLead(input.id, ctx.user.id, { stage: input.stage });
      return { ok: true };
    }),
    /* ---------- Feature 16: CSV export ---------- */
    exportCsv: protectedProcedure.input(z.object({ productId: z.number().optional() })).query(async ({ ctx, input }) => {
      const leads = await db.listLeads(ctx.user.id, input.productId);
      const esc = (v: unknown): string => {
        const s = v == null ? "" : String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const header = [
        "Company", "Contact", "Job Title", "Email", "Phone", "Website", "LinkedIn",
        "Industry", "Company Size", "Location", "Source", "Source Detail",
        "Score", "Score Value", "Score Reasoning", "Stage", "Company Background", "Pain Points", "ICP Relevance",
      ];
      const rows = leads.map(l => [
        l.companyName, l.contactName, l.jobTitle, l.email, l.phone, l.website, l.linkedinUrl,
        l.industry, l.companySize, l.location, l.source, l.sourceDetail,
        l.scoreLabel, l.scoreValue, l.scoreReasoning, l.stage, l.companyBackground, l.painPoints, l.icpRelevance,
      ].map(esc).join(","));
      const csv = [header.map(esc).join(","), ...rows].join("\r\n");
      await db.logActivity({ userId: ctx.user.id, type: "leads_exported", detail: `${leads.length} leads exported to CSV` });
      return { csv, count: leads.length };
    }),
  }),

  /* ---------- Features 3 & 4: AI research + scoring ---------- */
  research: router({
    run: protectedProcedure.input(z.object({ leadId: z.number() })).mutation(({ ctx, input }) => runResearchAndScore(ctx.user.id, input.leadId)),
    runBulk: protectedProcedure.input(z.object({ leadIds: z.array(z.number()).min(1).max(15) })).mutation(async ({ ctx, input }) => {
      let done = 0;
      const failed: number[] = [];
      for (const leadId of input.leadIds) {
        try {
          await runResearchAndScore(ctx.user.id, leadId);
          done++;
        } catch {
          failed.push(leadId);
        }
      }
      return { done, failed };
    }),
    runAll: protectedProcedure.input(z.object({ productId: z.number() })).mutation(async ({ ctx, input }) => {
      const pending = await db.listUnresearchedLeads(ctx.user.id, input.productId);
      const targets = pending.slice(0, 10); // cap per batch to stay within request timeout
      let done = 0;
      for (const lead of targets) {
        try {
          await runResearchAndScore(ctx.user.id, lead.id);
          done++;
        } catch {
          // continue with next lead
        }
      }
      return { done, remaining: pending.length - targets.length };
    }),
  }),

  /* ---------- Feature 25: Find Contact Info deep enrichment ---------- */
  enrichment: router({
    // Returns immediately; research continues in the background. Poll `status`.
    run: protectedProcedure.input(z.object({ leadId: z.number() })).mutation(({ ctx, input }) => startContactEnrichment(ctx.user.id, input.leadId)),
    runBulk: protectedProcedure.input(z.object({ leadIds: z.array(z.number()).min(1).max(8) })).mutation(async ({ ctx, input }) => {
      let started = 0;
      const failed: number[] = [];
      for (const leadId of input.leadIds) {
        try {
          await startContactEnrichment(ctx.user.id, leadId);
          started++;
        } catch {
          failed.push(leadId);
        }
      }
      return { started, failed };
    }),
    // Lightweight polling endpoint: per-lead enrichment status + latest findings.
    status: protectedProcedure.input(z.object({ leadIds: z.array(z.number()).min(1).max(50) })).query(async ({ ctx, input }) => {
      const rows = await Promise.all(input.leadIds.map(id => db.getLead(id, ctx.user.id)));
      return rows.filter((l): l is NonNullable<typeof l> => Boolean(l)).map(l => ({
        leadId: l.id,
        enrichmentStatus: l.enrichmentStatus,
        verifiedExtractStatus: l.verifiedExtractStatus,
      }));
    }),
    /* ---------- Feature 27: Extract verified info ---------- */
    // Returns immediately; extraction continues in the background. Poll `status`.
    extractVerified: protectedProcedure.input(z.object({ leadId: z.number() })).mutation(({ ctx, input }) => startVerifiedExtraction(ctx.user.id, input.leadId)),
    extractVerifiedBulk: protectedProcedure.input(z.object({ leadIds: z.array(z.number()).min(1).max(8) })).mutation(async ({ ctx, input }) => {
      let started = 0;
      const failed: number[] = [];
      for (const leadId of input.leadIds) {
        try {
          await startVerifiedExtraction(ctx.user.id, leadId);
          started++;
        } catch {
          failed.push(leadId);
        }
      }
      return { started, failed };
    }),
  }),

  /* ---------- Feature 5: Outreach generation ---------- */
  outreach: router({
    list: protectedProcedure.input(z.object({ leadId: z.number() })).query(({ ctx, input }) => db.listOutreachMessages(ctx.user.id, input.leadId)),
    generate: protectedProcedure.input(z.object({ leadId: z.number() })).mutation(async ({ ctx, input }) => {
      const lead = await requireLead(input.leadId, ctx.user.id);
      const product = await requireProduct(lead.productId, ctx.user.id);
      const result = await ai.generateOutreach(product, lead);
      await db.upsertOutreachMessage({ userId: ctx.user.id, leadId: lead.id, channel: "email", subject: result.email.subject, body: result.email.body });
      await db.upsertOutreachMessage({ userId: ctx.user.id, leadId: lead.id, channel: "linkedin", subject: null, body: result.linkedin.body });
      await db.upsertOutreachMessage({ userId: ctx.user.id, leadId: lead.id, channel: "sms", subject: null, body: result.sms.body });
      await db.logActivity({ userId: ctx.user.id, leadId: lead.id, type: "outreach_generated", detail: `Outreach generated for ${lead.companyName} (email, LinkedIn, SMS)` });
      return { ok: true };
    }),
    updateMessage: protectedProcedure.input(z.object({
      id: z.number(),
      subject: z.string().optional(),
      body: z.string().min(1),
    })).mutation(async ({ ctx, input }) => {
      const msg = await db.getOutreachMessage(input.id, ctx.user.id);
      if (!msg) throw new TRPCError({ code: "NOT_FOUND" });
      await db.updateOutreachMessage(input.id, ctx.user.id, { subject: input.subject ?? msg.subject, body: input.body });
      return { ok: true };
    }),
    markSent: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const msg = await db.getOutreachMessage(input.id, ctx.user.id);
      if (!msg) throw new TRPCError({ code: "NOT_FOUND" });
      const lead = await requireLead(msg.leadId, ctx.user.id);
      // Feature 15: really deliver email-channel outreach via Resend when configured and lead has an email.
      let delivery: "resend" | "manual" = "manual";
      if (msg.channel === "email" && lead.email) {
        const { sendEmail, isEmailConfigured, splitSubject } = await import("./emailSender");
        if (isEmailConfigured()) {
          const [fallbackSubject, splitBody] = splitSubject(msg.body, msg.subject || `Quick question for ${lead.companyName}`);
          let subject = msg.subject || fallbackSubject;
          let body = splitBody;
          // Feature 20/21: use customized template (product-specific first, then account-level) instead of the AI copy.
          try {
            const { getTemplateForUser, renderTemplate, varsFromLead } = await import("./templateEngine");
            const tpl = await getTemplateForUser(ctx.user.id, "initial_email", lead.productId);
            if (tpl.isCustomized) {
              const product = await db.getProduct(lead.productId, ctx.user.id);
              const rendered = renderTemplate({ subject: tpl.subject, body: tpl.body }, varsFromLead(lead, product ?? undefined, ctx.user.name));
              if (rendered.subject) subject = rendered.subject;
              body = rendered.body;
            }
          } catch { /* fall back to AI copy on template errors */ }
          // `outreach: true` attaches the unsubscribe footer and List-Unsubscribe
          // headers. Cold mail must never go out without them.
          const result = await sendEmail({ to: lead.email, subject, text: body, outreach: true });
          if (!result.ok) {
            const reason = result.reason ?? "unknown error";
            // A suppressed address is a deliberate refusal, not a fixable failure.
            const friendly = result.suppressed
              ? reason
              : /only send testing emails|verify a domain/i.test(reason)
                ? "Email delivery blocked: your Resend account can currently only send to your own address. Verify a sending domain at resend.com/domains and set EMAIL_FROM to that domain to email leads."
                : `Email delivery failed: ${reason}`;
            throw new TRPCError({ code: "BAD_REQUEST", message: friendly });
          }
          delivery = "resend";
        }
      }
      await db.updateOutreachMessage(input.id, ctx.user.id, { status: "sent", sentAt: new Date() });
      if (lead.stage === "new" || lead.stage === "researched") {
        await db.updateLead(lead.id, ctx.user.id, { stage: "outreach_sent" });
      }
      await db.logActivity({ userId: ctx.user.id, leadId: lead.id, type: "outreach_sent", detail: `${msg.channel} outreach ${delivery === "resend" ? `delivered by email to ${lead.email}` : "sent"} — ${lead.companyName}` });
      return { ok: true, delivery };
    }),
    markReplied: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const msg = await db.getOutreachMessage(input.id, ctx.user.id);
      if (!msg) throw new TRPCError({ code: "NOT_FOUND" });
      await db.updateOutreachMessage(input.id, ctx.user.id, { status: "replied", repliedAt: new Date() });
      const lead = await requireLead(msg.leadId, ctx.user.id);
      await db.skipRemainingSteps(ctx.user.id, lead.id);
      await db.logActivity({ userId: ctx.user.id, leadId: lead.id, type: "reply_received", detail: `${lead.companyName} replied via ${msg.channel}` });
      // Alert trigger: lead replies to outreach
      notifyOwner({
        title: `Lead replied: ${lead.companyName}`,
        content: `${lead.contactName || lead.companyName} replied to your ${msg.channel} outreach. Remaining follow-ups were stopped.`,
      }).catch(() => {});
      return { ok: true };
    }),
  }),

  /* ---------- Feature 6: Sequences & follow-ups ---------- */
  sequences: router({
    list: protectedProcedure.input(z.object({ leadId: z.number() })).query(({ ctx, input }) => db.listSequenceSteps(ctx.user.id, input.leadId)),
    startBulk: protectedProcedure.input(z.object({ leadIds: z.array(z.number()).min(1).max(10) })).mutation(async ({ ctx, input }) => {
      let done = 0;
      const skipped: number[] = [];
      const failed: number[] = [];
      for (const leadId of input.leadIds) {
        try {
          if (await db.hasSequence(ctx.user.id, leadId)) {
            skipped.push(leadId);
            continue;
          }
          await startSequenceForLead(ctx.user.id, leadId);
          done++;
        } catch {
          failed.push(leadId);
        }
      }
      return { done, skipped, failed };
    }),
    start: protectedProcedure.input(z.object({ leadId: z.number() })).mutation(async ({ ctx, input }) => {
      if (await db.hasSequence(ctx.user.id, input.leadId)) {
        throw new TRPCError({ code: "CONFLICT", message: "Sequence already started for this lead" });
      }
      await startSequenceForLead(ctx.user.id, input.leadId);
      return { ok: true };
    }),
    markStepSent: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const step = await db.getSequenceStep(input.id, ctx.user.id);
      if (!step) throw new TRPCError({ code: "NOT_FOUND" });
      await db.updateSequenceStep(input.id, ctx.user.id, { status: "sent", sentAt: new Date() });
      return { ok: true };
    }),
    markStepReplied: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
      const step = await db.getSequenceStep(input.id, ctx.user.id);
      if (!step) throw new TRPCError({ code: "NOT_FOUND" });
      await db.updateSequenceStep(input.id, ctx.user.id, { status: "replied" });
      await db.skipRemainingSteps(ctx.user.id, step.leadId);
      const lead = await requireLead(step.leadId, ctx.user.id);
      await db.logActivity({ userId: ctx.user.id, leadId: lead.id, type: "reply_received", detail: `${lead.companyName} replied on ${step.dayLabel}` });
      // Alert trigger: lead replies to outreach
      notifyOwner({
        title: `Lead replied: ${lead.companyName}`,
        content: `${lead.contactName || lead.companyName} replied to the ${step.dayLabel} follow-up. Remaining steps were stopped.`,
      }).catch(() => {});
      return { ok: true };
    }),
  }),

  /* ---------- Feature 7: Meeting booking ---------- */
  meetings: router({
    generateRequest: protectedProcedure.input(z.object({ leadId: z.number() })).mutation(async ({ ctx, input }) => {
      const lead = await requireLead(input.leadId, ctx.user.id);
      const product = await requireProduct(lead.productId, ctx.user.id);
      const message = await ai.generateMeetingRequest(product, lead);
      await db.updateLead(lead.id, ctx.user.id, { meetingMessage: message, meetingStatus: "requested" });
      await db.logActivity({ userId: ctx.user.id, leadId: lead.id, type: "meeting_requested", detail: `Meeting requested with ${lead.companyName}` });
      return { message };
    }),
    setStatus: protectedProcedure.input(z.object({
      leadId: z.number(),
      status: meetingEnum,
      meetingDate: z.date().optional(),
    })).mutation(async ({ ctx, input }) => {
      const lead = await requireLead(input.leadId, ctx.user.id);
      await db.updateLead(lead.id, ctx.user.id, {
        meetingStatus: input.status,
        ...(input.meetingDate ? { meetingDate: input.meetingDate } : {}),
        ...(input.status === "confirmed" ? { stage: "meeting_booked" } : {}),
      });
      if (input.status === "confirmed") {
        await db.logActivity({ userId: ctx.user.id, leadId: lead.id, type: "meeting_confirmed", detail: `Meeting confirmed with ${lead.companyName}` });
        // Alert trigger: meeting is confirmed
        notifyOwner({
          title: `Meeting confirmed: ${lead.companyName}`,
          content: `A meeting with ${lead.contactName || lead.companyName} has been confirmed${input.meetingDate ? ` for ${input.meetingDate.toUTCString()}` : ""}.`,
        }).catch(() => {});
      }
      return { ok: true };
    }),
  }),

  /* ---------- Features 9/10: Analytics ---------- */
  analytics: router({
    overview: protectedProcedure.input(z.object({ productId: z.number().optional() })).query(async ({ ctx, input }) => {
      const { allLeads, msgCounts } = await db.getAnalytics(ctx.user.id, input.productId);
      const totalLeads = allLeads.length;
      const scoreDist = { hot: 0, warm: 0, cold: 0, unscored: 0 };
      const stageDist: Record<string, number> = {};
      let meetingsBooked = 0;
      for (const l of allLeads) {
        if (l.scoreLabel) scoreDist[l.scoreLabel]++;
        else scoreDist.unscored++;
        stageDist[l.stage] = (stageDist[l.stage] ?? 0) + 1;
        if (l.meetingStatus === "confirmed" || l.meetingStatus === "completed") meetingsBooked++;
      }
      const sent = msgCounts.filter(m => m.status === "sent" || m.status === "replied").reduce((a, b) => a + Number(b.count), 0);
      const replies = msgCounts.filter(m => m.status === "replied").reduce((a, b) => a + Number(b.count), 0);
      return { totalLeads, scoreDist, stageDist, outreachSent: sent, replies, meetingsBooked };
    }),
    activities: protectedProcedure.query(({ ctx }) => db.listActivities(ctx.user.id, 30)),
  }),

  /* ---------- Pipeline Brain (read-only; issues no mutations) ---------- */
  brain: router({
    /**
     * Nodes and edges for the graph, plus the stall lanes.
     *
     * Capped at `NODE_CAP` rows but returns the uncapped total so the screen can
     * print "showing N of M" — a cap the reader cannot see is a lie about scale.
     */
    graph: protectedProcedure
      .input(z.object({ productId: z.number().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const productId = input?.productId;
        const { rows, total } = await db.listBrainLeads(ctx.user.id, productId, NODE_CAP);
        const [outreach, repliedIds] = await Promise.all([
          db.getBrainOutreachCounts(ctx.user.id, productId),
          db.listBrainRepliedLeadIds(ctx.user.id),
        ]);

        const repliedSet = new Set(repliedIds);
        const lastSentByLead = new Map(outreach.perLead.map(p => [p.leadId, p.lastSentAt]));

        const nodes = rows.map(r => {
          const extract = parseExtract(r.verifiedExtract);
          return {
            id: r.id,
            companyName: r.companyName,
            stage: r.stage,
            scoreLabel: r.scoreLabel,
            scoreValue: r.scoreValue,
            source: r.source,
            researchStatus: r.researchStatus,
            enrichmentStatus: r.enrichmentStatus,
            verifiedExtractStatus: r.verifiedExtractStatus,
            meetingStatus: r.meetingStatus,
            hotAlertSent: r.hotAlertSent,
            hasEmail: Boolean(r.email),
            survivingAddresses: extract.surviving,
            confirmedMailboxes: extract.confirmedMailboxes,
            hasOutreach: lastSentByLead.has(r.id),
            lastSentAt: lastSentByLead.get(r.id) ?? null,
            hasReply: repliedSet.has(r.id),
            updatedAt: (r.updatedAt ?? new Date(0)).getTime(),
          };
        });

        const lanes = buildStallLanes({
          now: Date.now(),
          leads: nodes.map(n => ({
            id: n.id,
            companyName: n.companyName,
            scoreValue: n.scoreValue,
            scoreLabel: n.scoreLabel,
            researchStatus: n.researchStatus,
            enrichmentStatus: n.enrichmentStatus,
            verifiedExtractStatus: n.verifiedExtractStatus,
            hotAlertSent: n.hotAlertSent,
            stage: n.stage,
            updatedAt: n.updatedAt,
            survivingAddresses: n.survivingAddresses,
            hasOutreach: n.hasOutreach,
            hasReply: n.hasReply,
            lastSentAt: n.lastSentAt,
          })),
        });

        return {
          nodes,
          lanes,
          cap: NODE_CAP,
          shown: nodes.length,
          total,
          /** True when the graph is a sample rather than the whole pipeline. */
          capped: total > nodes.length,
          generatedAt: Date.now(),
        };
      }),

    /**
     * Every aggregate the ladder, gauge, donut and spine need.
     *
     * Deliberately returns `null` (never `0`) for any subsystem that has never
     * produced a row, and names the reason, so the client never has to guess
     * whether a zero is measured or absent.
     */
    counts: protectedProcedure
      .input(z.object({ productId: z.number().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const productId = input?.productId;
        const [status, presence, grades, outreach, bulkJobRows, importJobRows, leadRows] = await Promise.all([
          db.getBrainStatusCounts(ctx.user.id, productId),
          db.getBrainDeliverabilityPresence(),
          db.getBrainGradeDistribution(),
          db.getBrainOutreachCounts(ctx.user.id, productId),
          db.listBulkJobs(ctx.user.id, productId, 200),
          db.listImportJobs(ctx.user.id, productId, 200),
          db.listBrainLeads(ctx.user.id, productId, NODE_CAP),
        ]);

        const stats = presence && presence.rowCount > 0 ? await deliverabilityStats() : null;
        const egress = smtpEgressStatus();
        const cron = await readCronFacts(ctx.req);

        // Address-level figures come out of the stored extracts, because nothing
        // persists a per-address survivor count as a column.
        let addressesSeen = 0;
        let addressesSyntaxOk = 0;
        for (const r of leadRows.rows) {
          const e = parseExtract(r.verifiedExtract);
          addressesSeen += e.seen;
          addressesSyntaxOk += e.syntaxOk;
        }

        const sent = (outreach.byStatus.sent ?? 0) + (outreach.byStatus.replied ?? 0);
        const hasSendEvidence = (presence?.withSendGrade ?? 0) > 0 || (presence?.sends ?? 0) > 0;

        const rungs = buildGateRungs({
          totalLeads: status.total,
          researchDone: status.research.done ?? 0,
          researchFailed: status.research.failed ?? 0,
          researchPending: status.research.pending ?? 0,
          scored: (status.score.hot ?? 0) + (status.score.warm ?? 0) + (status.score.cold ?? 0),
          enrichDone: status.enrichment.done ?? 0,
          enrichFailed: status.enrichment.failed ?? 0,
          enrichNone: status.enrichment.none ?? 0,
          extractDone: status.extract.done ?? 0,
          extractFailed: status.extract.failed ?? 0,
          extractNone: status.extract.none ?? 0,
          addressesSeen,
          addressesSyntaxOk,
          // No probe outcome is persisted anywhere, so every branch is unknown
          // rather than zero. Recording them needs a write-path change.
          probe: {
            mailboxExists: null,
            mailboxRejected: null,
            catchAll: null,
            inconclusive: null,
            unsupported: null,
          },
          smtpEgressBlocked: egress.known ? !egress.ok : null,
          smtpEgressDetail: egress.detail,
          deliverability: {
            // Guard: if this cohort has no leads, the global deliverability table
            // cannot be attributed to it — treat it as empty even if other cohorts
            // have rows. This prevents the empty-cohort test from seeing non-null
            // survived values that belong to a different product.
            hasRows: status.total > 0 && (presence?.rowCount ?? 0) > 0,
            assessedOnly: stats?.assessedOnly ?? 0,
            confirmedDeliverable: stats?.confirmedDeliverable ?? 0,
            confirmedInvalid: stats?.confirmedInvalid ?? 0,
            suppressed: stats?.suppressed ?? 0,
          },
          sent,
          webhookEvents: status.total > 0 && hasSendEvidence ? presence!.withSendGrade : null,
          bounced: status.total > 0 && hasSendEvidence ? presence!.hardBounces + presence!.softBounces : null,
        });

        return {
          totals: { ...status, gate: gateLadderTotals(rungs) },
          rungs,
          grades: presence && presence.rowCount > 0 ? grades : null,
          gradesReason:
            presence === null
              ? "database unreachable, so no grade can be read"
              : presence.rowCount === 0
                ? "no address has been assessed or sent to yet"
                : undefined,
          deliverability: presence,
          outreach: {
            sent,
            drafts: outreach.byStatus.draft ?? 0,
            replied: outreach.byStatus.replied ?? 0,
            sentiment: outreach.sentiment,
            openReplies: outreach.openReplies,
          },
          smtpEgress: egress,
          cron,
          queue: summarizeQueues(bulkJobRows, importJobRows),
          // Per-queue hubs carry the drain's real batch size and concurrency, so
          // the spine never restates constants that could silently drift.
          hubs: buildQueueHubs(
            bulkJobRows,
            importJobRows,
            {
              bulkBatch: BULK_BATCH_SIZE,
              bulkConcurrency: LEAD_CONCURRENCY,
              bulkLabels: BULK_KIND_LABELS,
              importBatch: IMPORT_BATCH_SIZE,
            },
            Date.now(),
          ),
          registry: registryAvailability(),
          generatedAt: Date.now(),
        };
      }),
  }),

  /* ---------- Feature 19: Reply Inbox ---------- */
  inbox: inboxRouter,
  /* ---------- Feature 20: Email Template Manager ---------- */
  templates: templatesRouter,
  /* ---------- Feature 18: Bulk lead actions ---------- */
  bulk: bulkRouter,
  /* ---------- Feature 28: Bulk company-name import + auto-research ---------- */
  imports: importsRouter,
  /* ---------- Feature 30: Queued bulk lead actions (no selection cap) ---------- */
  bulkActions: bulkActionsRouter,

  /* ---------- Funnel: extraction pipeline visualisation ---------- */
  funnel: router({
    /**
     * Returns all leads for the product as journey-compatible rows, plus the
     * currently active bulk extraction job (if any) and the timestamp of the
     * most recent verified extraction.
     */
    journeys: protectedProcedure
      .input(z.object({ productId: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        const productId = input.productId;
        const [allLeads, activeJobs] = await Promise.all([
          db.listLeads(ctx.user.id, productId),
          db.listUnfinishedBulkJobs(ctx.user.id, productId),
        ]);

        // Find the most recent active extraction job (kind=extract)
        const extractJob = activeJobs.find(j => j.kind === "extract") ?? null;
        const activeJob = extractJob
          ? {
              id: extractJob.id,
              kind: extractJob.kind as string,
              status: extractJob.status,
              processed: Math.min(extractJob.cursor, extractJob.totalCount || 0),
              total: extractJob.totalCount || 0,
              label: "Extract Verified Info",
            }
          : null;

        // Find the most recent verifiedExtractAt across all leads
        const lastRunAt = allLeads.reduce<Date | null>((best, l) => {
          if (!l.verifiedExtractAt) return best;
          if (!best || l.verifiedExtractAt > best) return l.verifiedExtractAt;
          return best;
        }, null);

        // Map to JourneyLead shape (only the fields funnelModel needs)
        const journeyLeads = allLeads.map(l => ({
          id: l.id,
          companyName: l.companyName,
          source: l.source,
          sourceDetail: l.sourceDetail ?? null,
          researchStatus: l.researchStatus,
          enrichmentStatus: l.enrichmentStatus,
          verifiedExtractStatus: l.verifiedExtractStatus,
          scoreLabel: l.scoreLabel ?? null,
          scoreValue: l.scoreValue ?? null,
          createdAt: l.createdAt,
          researchStartedAt: l.researchStartedAt ?? null,
          enrichmentStartedAt: l.enrichmentStartedAt ?? null,
          verifiedExtractAt: l.verifiedExtractAt ?? null,
          updatedAt: l.updatedAt,
        }));

        return {
          journeyLeads,
          activeJob,
          lastRunAt,
          total: allLeads.length,
        };
      }),

    /**
     * Returns all lead IDs for the product so the Funnel page can queue a
     * bulk extract job without navigating to the Leads page.
     */
    listLeadIds: protectedProcedure
      .input(z.object({ productId: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        const ids = await listAllLeadIds(ctx.user.id, input.productId);
        return { ids };
      }),

    /**
     * Returns the last 7 days of hot-lead counts for the sparkline in the
     * Funnel header.
     */
    sparkline: protectedProcedure
      .input(z.object({ productId: z.number().optional() }))
      .query(async ({ ctx, input }) => {
        const points = await listDailyHotCounts(ctx.user.id, input.productId, 7);
        return { points };
      }),
    /**
     * Returns full lead data + per-lead activity history for the Funnel side panel.
     */
    leadDetail: protectedProcedure
      .input(z.object({ leadId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const lead = await db.getLead(input.leadId, ctx.user.id);
        if (!lead) throw new TRPCError({ code: "NOT_FOUND", message: "Lead not found" });
        const acts = await listLeadActivities(input.leadId, ctx.user.id, 20);
        return { lead, activities: acts };
      }),
  }),

  /* ---------- Self-hosted AI stack settings ---------- */
  settings: router({
    getAiConfig: protectedProcedure.query(async ({ ctx }) => {
      const config = await getAiConfig();
      const provider = await getAiProvider();
      return {
        ...config,
        provider,
        groqKeyConfigured: (await getGroqKey(ctx.user.id)).length > 0,
        openRouterKeyConfigured: (await getOpenRouterKey(ctx.user.id)).length > 0,
        geminiKeyConfigured: (await getGeminiKey(ctx.user.id)).length > 0,
        /*
         * Whether the tenant pasted their OWN key, as distinct from the
         * `*KeyConfigured` flags above, which are true when a platform/env key
         * is serving them. The distinction is not cosmetic: the "add your API
         * key" prompt is only useful advice to someone who has NOT added one,
         * and the `*Configured` flags cannot answer that question because they
         * resolve tenant -> global -> env. Reported by presence of a decrypted
         * tenant row only.
         */
        ownKeyConfigured:
          (await db.getOwnUserSettingValue(ctx.user.id, GROQ_KEY_SETTING)) !== null ||
          (await db.getOwnUserSettingValue(ctx.user.id, OPENROUTER_KEY_SETTING)) !== null ||
          (await db.getOwnUserSettingValue(ctx.user.id, GEMINI_KEY_SETTING)) !== null,
        /*
         * When the ladder last served a call successfully, across all providers
         * and all users. This is what lets the UI age out a stored quota
         * failure: the failure text is frozen at write time and cannot expire on
         * its own, so without a "capacity exists as of" timestamp a one-off
         * outage brands a lead permanently. Not tenant-scoped on purpose — the
         * question is whether the providers have capacity, which a cron-path
         * success evidences just as well as the user's own.
         */
        lastProviderSuccessAt: await db.getLastLlmSuccessAt(),
        defaults: {
          baseUrl: DEFAULT_AI_BASE_URL,
          model: DEFAULT_AI_MODEL,
          provider: DEFAULT_AI_PROVIDER,
          builtinModel: DEFAULT_BUILTIN_MODEL,
        },
      };
    }),
    /**
     * Persists which backend serves AI calls.
     *
     * Separate from `setAiConfig` on purpose: the tunnel URL/model fields only
     * matter to the self-hosted path, and bundling them would force the UI to
     * re-submit a tunnel URL just to switch to the built-in provider.
     */
    setAiProvider: protectedProcedure
      .input(z.object({ provider: z.enum(["builtin", "gemini", "groq", "openrouter"]) }))
      .mutation(async ({ ctx, input }) => {
        await db.setSetting(AI_PROVIDER_SETTING, input.provider);
        const providerLabel =
          input.provider === "builtin"
            ? "Manus built-in model"
            : input.provider === "gemini"
              ? "Google AI Studio / Gemini (free)"
              : input.provider === "groq"
                ? "Groq (free)"
                : "OpenRouter (free)";
        await db.logActivity({
          userId: ctx.user.id,
          type: "ai_settings_updated",
          detail: `AI provider switched to ${providerLabel}`,
        });
        return { provider: input.provider };
      }),
    /**
     * Whether *this tenant* has a usable Gemini key, and its masked form.
     *
     * Same per-user-then-platform resolution as the Groq and OpenRouter panels, so
     * `configured: true` answers the UI's real question ("will AI calls work for
     * me?") rather than "did I personally paste a key?".
     */
    getGeminiKey: protectedProcedure.query(async ({ ctx }) => {
      const key = await getGeminiKey(ctx.user.id);
      if (!key) return { configured: false, masked: null as string | null, ownKey: false };
      const own = await db.getOwnUserSettingValue(ctx.user.id, GEMINI_KEY_SETTING);
      return { configured: true, masked: maskSecret(key), ownKey: Boolean(own) };
    }),
    /** Saves (or clears) this tenant's own Gemini API key, encrypted at rest. */
    setGeminiKey: protectedProcedure
      .input(z.object({ key: z.string().trim().max(200) }))
      .mutation(async ({ ctx, input }) => {
        await db.setUserSetting(
          ctx.user.id,
          GEMINI_KEY_SETTING,
          input.key ? encryptSecret(input.key) : null,
        );
        await db.logActivity({
          userId: ctx.user.id,
          type: "ai_settings_updated",
          detail: input.key ? "Gemini API key saved" : "Gemini API key cleared",
        });
        const effective = await getGeminiKey(ctx.user.id);
        if (!effective) return { configured: false, masked: null as string | null, ownKey: false };
        return { configured: true, masked: maskSecret(effective), ownKey: Boolean(input.key) };
      }),
    /**
     * Probes the Gemini rung with a minimal completion. Never throws.
     *
     * A completion rather than a `GET /models` call, and the distinction is not
     * academic: measured against a real key, `/models` returned 200 with a full
     * catalog while every completion was refused with 429 "prepayment credits are
     * depleted". Listing models proves the credential parses; only a completion
     * proves the project can actually serve traffic.
     */
    testGemini: protectedProcedure.mutation(async ({ ctx }) => {
      const key = await getGeminiKey(ctx.user.id);
      if (!key) {
        return { status: "no_key" as const, message: "No Gemini API key configured. Add one below." };
      }
      try {
        await geminiJsonCall<{ ok: boolean }>({
          label: "geminiProbe",
          // 16 was copied from the Groq/OpenRouter probes and is too small HERE.
          // Measured against gemini-3.1-flash-lite with only the budget varied: at 16
          // the reply comes back finish_reason=length having emitted a single token
          // (`{"`), so the probe reported a broken key on a key that works; 64 and 256
          // both return valid JSON. Gemini pretty-prints under
          // responseMimeType=application/json, so the same `{"ok": true}` costs more
          // tokens here than on the other rungs. 128 clears the measured floor with
          // room for the indentation.
          maxTokens: 128,
          system: `Reply with {"ok": true}.`,
          user: "ping",
          userId: ctx.user.id,
          validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
        });
        return { status: "ready" as const, message: "Gemini responded normally." };
      } catch (err) {
        if (err instanceof GeminiQuotaExhaustedError) {
          const detail = err.detail ?? "";
          // Distinguish the two 429s, because the remedies are opposite: a free-tier
          // cap clears at midnight Pacific on its own, whereas depleted prepay
          // credits never clear with the clock and need a different project or a
          // top-up. Reporting both as "try again later" would send the user to wait
          // out a reset that is never going to happen.
          if (/prepayment credits|billing/i.test(detail)) {
            return {
              status: "error" as const,
              message:
                "This key's Google Cloud project is on prepaid billing with no credits left, so it cannot serve requests. Create a key on a project with no billing account attached to use the free tier.",
            };
          }
          return {
            status: "quota_exhausted" as const,
            message: "Gemini's free allowance for this key is used up for now. It resets daily (midnight US Pacific).",
          };
        }
        if (err instanceof GeminiUnavailableError) {
          return { status: "error" as const, message: err.detail ?? "Gemini is unreachable. Check the API key and try again." };
        }
        return { status: "error" as const, message: err instanceof Error ? err.message : "Gemini call failed." };
      }
    }),
    /** Returns whether a Groq key is configured and the masked form of it. */
    /**
     * Whether *this tenant* has a usable Groq key, and its masked form.
     *
     * Resolution is per-user with a platform fallback, so `configured: true` can
     * mean either "my own key" or "the shared platform key" — which is the right
     * signal for the UI, whose question is "will AI calls work for me?".
     */
    getGroqKey: protectedProcedure.query(async ({ ctx }) => {
      const key = await getGroqKey(ctx.user.id);
      if (!key) return { configured: false, masked: null as string | null, ownKey: false };
      const own = await db.getOwnUserSettingValue(ctx.user.id, GROQ_KEY_SETTING);
      return { configured: true, masked: maskSecret(key), ownKey: Boolean(own) };
    }),
    /**
     * Saves (or clears) this tenant's own Groq API key, encrypted at rest.
     *
     * Written to the user-scoped row only: clearing it falls back to the platform
     * key rather than removing AI access, and never touches other tenants' keys.
     */
    setGroqKey: protectedProcedure
      .input(z.object({ key: z.string().trim().max(200) }))
      .mutation(async ({ ctx, input }) => {
        await db.setUserSetting(
          ctx.user.id,
          GROQ_KEY_SETTING,
          input.key ? encryptSecret(input.key) : null,
        );
        await db.logActivity({
          userId: ctx.user.id,
          type: "ai_settings_updated",
          detail: input.key ? "Groq API key saved" : "Groq API key cleared",
        });
        // Re-resolve rather than echoing the input: after clearing, the honest
        // answer is whatever the fallback now provides, not "not configured".
        const effective = await getGroqKey(ctx.user.id);
        if (!effective) return { configured: false, masked: null as string | null, ownKey: false };
        return { configured: true, masked: maskSecret(effective), ownKey: Boolean(input.key) };
      }),
    /** Probes the Groq rung with a minimal completion. Never throws. */
    testGroq: protectedProcedure.mutation(async ({ ctx }) => {
      const key = await getGroqKey(ctx.user.id);
      if (!key) return { status: "no_key" as const, message: "No Groq API key configured. Add one below." };
      try {
        await groqJsonCall<{ ok: boolean }>({
          label: "groqProbe",
          maxTokens: 16,
          system: `Reply with {"ok": true}.`,
          user: "ping",
          userId: ctx.user.id,
          validate: parsed =>
            parsed && typeof parsed === "object" ? { ok: true } : null,
        });
        return { status: "ready" as const, message: "Groq responded normally." };
      } catch (err) {
        if (err instanceof GroqQuotaExhaustedError) {
          return { status: "quota_exhausted" as const, message: "Groq free-tier quota is exhausted. Try again tomorrow or use a different API key." };
        }
        if (err instanceof GroqUnavailableError) {
          return { status: "error" as const, message: (err as GroqUnavailableError).detail ?? "Groq is unreachable. Check the API key and try again." };
        }
        return { status: "error" as const, message: err instanceof Error ? err.message : "Groq call failed." };
      }
    }),
    /** Whether this tenant has a usable OpenRouter key, and its masked form. */
    getOpenRouterKey: protectedProcedure.query(async ({ ctx }) => {
      const key = await getOpenRouterKey(ctx.user.id);
      if (!key) return { configured: false, masked: null as string | null, ownKey: false };
      const own = await db.getOwnUserSettingValue(ctx.user.id, OPENROUTER_KEY_SETTING);
      return { configured: true, masked: maskSecret(key), ownKey: Boolean(own) };
    }),
    /** Saves (or clears) this tenant's own OpenRouter API key, encrypted at rest. */
    setOpenRouterKey: protectedProcedure
      .input(z.object({ key: z.string().trim().max(200) }))
      .mutation(async ({ ctx, input }) => {
        await db.setUserSetting(
          ctx.user.id,
          OPENROUTER_KEY_SETTING,
          input.key ? encryptSecret(input.key) : null,
        );
        await db.logActivity({
          userId: ctx.user.id,
          type: "ai_settings_updated",
          detail: input.key ? "OpenRouter API key saved" : "OpenRouter API key cleared",
        });
        const effective = await getOpenRouterKey(ctx.user.id);
        if (!effective) return { configured: false, masked: null as string | null, ownKey: false };
        return { configured: true, masked: maskSecret(effective), ownKey: Boolean(input.key) };
      }),
    /** Probes the OpenRouter rung with a minimal completion. Never throws. */
    testOpenRouter: protectedProcedure.mutation(async ({ ctx }) => {
      const key = await getOpenRouterKey(ctx.user.id);
      if (!key) return { status: "no_key" as const, message: "No OpenRouter API key configured. Add one below." };
      try {
        await openRouterJsonCall<{ ok: boolean }>({
          label: "openRouterProbe",
          maxTokens: 16,
          system: `Reply with {"ok": true}.`,
          user: "ping",
          userId: ctx.user.id,
          validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
        });
        return { status: "ready" as const, message: "OpenRouter responded normally." };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "OpenRouter call failed.";
        // 429 survives the in-call backoff only when the limit is sustained, so
        // surfacing it as its own status (not a generic error) tells the user to
        // wait rather than to re-check their key.
        if (/429|rate.?limit/i.test(msg)) {
          return { status: "quota_exhausted" as const, message: "OpenRouter is rate-limiting this key. Wait a few minutes, or add your own key below." };
        }
        return { status: "error" as const, message: msg };
      }
    }),
    /**
     * This tenant's own AI consumption: today's per-provider counters plus a
     * seven-day trend.
     *
     * Deliberately distinct from `getAiDiagnostics`, which reports platform-wide
     * health including unattributed system rows. A user asking "how much have I
     * used?" must never see another tenant's activity, so this reads through the
     * user-scoped helpers and the (userId, day) index.
     *
     * The day strings are computed here rather than in SQL so the window matches
     * the same local-day convention the rows were written with.
     */
    getMyUsage: protectedProcedure.query(async ({ ctx }) => {
      const dayKey = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const today = dayKey(new Date());
      const window: string[] = [];
      for (let i = 6; i >= 0; i -= 1) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        window.push(dayKey(d));
      }

      const [todayRows, trendRows] = await Promise.all([
        db.getLlmUsageForUserDay(ctx.user.id, today),
        db.getLlmUsageTrendForUser(ctx.user.id, window),
      ]);

      const num = (v: unknown) => Number(v ?? 0);
      const providers = todayRows.map(r => ({
        provider: r.provider,
        attempts: num(r.attempts),
        successes: num(r.successes),
        quotaRefusals: num(r.quotaRefusals),
        avgMs: num(r.avgMs),
      }));

      // Zero-fill the window so the UI can render a stable seven-column trend
      // instead of having to reason about absent days.
      const byDay = new Map(trendRows.map(r => [r.day, r]));
      const trend = window.map(day => {
        const row = byDay.get(day);
        return {
          day,
          attempts: num(row?.attempts),
          successes: num(row?.successes),
          quotaRefusals: num(row?.quotaRefusals),
        };
      });

      return {
        today,
        providers,
        todayTotals: {
          attempts: providers.reduce((a, p) => a + p.attempts, 0),
          successes: providers.reduce((a, p) => a + p.successes, 0),
          quotaRefusals: providers.reduce((a, p) => a + p.quotaRefusals, 0),
        },
        trend,
        weekTotals: {
          attempts: trend.reduce((a, d) => a + d.attempts, 0),
          successes: trend.reduce((a, d) => a + d.successes, 0),
          quotaRefusals: trend.reduce((a, d) => a + d.quotaRefusals, 0),
        },
      };
    }),
    /**
     * Probes a key the user has typed but not yet saved.
     *
     * This exists because the `testGroq`/`testOpenRouter` probes read the *stored*
     * key, so they cannot answer "is the key I just pasted any good?" — the only
     * question that matters at the moment of saving. Validating first means an
     * invalid key is never persisted, which in turn means a later failure can be
     * trusted to be a quota problem rather than a typo.
     *
     * The candidate key is passed straight to the provider and never written to
     * the database or to an activity log. Never throws: an invalid key is the
     * result being reported.
     */
    validateProviderKey: protectedProcedure
      .input(z.object({
        provider: z.enum(["gemini", "groq", "openrouter"]),
        key: z.string().trim().min(1).max(200),
      }))
      .mutation(async ({ input }) => {
        try {
          if (input.provider === "gemini") {
            await geminiJsonCall<{ ok: boolean }>({
              label: "geminiKeyValidate",
              maxTokens: 16,
              system: `Reply with {"ok": true}.`,
              user: "ping",
              apiKey: input.key,
              validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
            });
          } else if (input.provider === "groq") {
            await groqJsonCall<{ ok: boolean }>({
              label: "groqKeyValidate",
              maxTokens: 16,
              system: `Reply with {"ok": true}.`,
              user: "ping",
              apiKey: input.key,
              validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
            });
          } else {
            await openRouterJsonCall<{ ok: boolean }>({
              label: "openRouterKeyValidate",
              maxTokens: 16,
              system: `Reply with {"ok": true}.`,
              user: "ping",
              apiKey: input.key,
              validate: parsed => (parsed && typeof parsed === "object" ? { ok: true } : null),
            });
          }
          return { valid: true as const, status: "ready" as const, message: "Key verified — the provider accepted it." };
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Validation call failed.";
          // Depleted prepaid credits are checked BEFORE the generic quota branch:
          // they arrive as a 429 and would otherwise be classified "valid, just
          // rate-limited", which is misleading. The key is genuine, but the project
          // behind it cannot serve at all, and saving it silently would produce a
          // rung that refuses every call while Settings reports it as configured.
          if (/prepayment credits/i.test(msg)) {
            return {
              valid: false as const,
              status: "invalid" as const,
              message:
                "This key is genuine, but its Google Cloud project is on prepaid billing with no credits left. Create a key on a project with no billing account to use the free tier.",
            };
          }
          // An exhausted quota still proves the key itself is genuine, so it must
          // not block saving — otherwise a user who hit their daily cap could
          // never store the very key that will work tomorrow.
          if (
            err instanceof GroqQuotaExhaustedError ||
            err instanceof GeminiQuotaExhaustedError ||
            /429|rate.?limit|quota|RESOURCE_EXHAUSTED/i.test(msg)
          ) {
            return {
              valid: true as const,
              status: "quota_exhausted" as const,
              message: "Key is valid, but the provider is rate-limiting it right now. Saving anyway.",
            };
          }
          if (/401|403|invalid.?api.?key|unauthor/i.test(msg)) {
            return { valid: false as const, status: "invalid" as const, message: "The provider rejected this key. Check for a copy/paste error." };
          }
          return { valid: false as const, status: "error" as const, message: msg };
        }
      }),
    /**
     * Probes the built-in provider with the smallest possible real completion.
     *
     * A real completion rather than a model-list call, because those two questions
     * have different answers: `GET /v1/models` returns 200 with a full catalog even
     * when every `POST /v1/chat/completions` is refused with 412. Listing models
     * would therefore report "ready" for a provider that cannot answer anything.
     *
     * Never throws: an exhausted quota is the result being reported, not an error
     * in reporting it.
     */
    testBuiltin: protectedProcedure.mutation(async () => {
      try {
        await builtinJsonCall<{ ok: boolean }>({
          label: "builtinProbe",
          maxTokens: 16,
          system: `Reply with {"ok": true}.`,
          user: "ping",
          validate: parsed =>
            parsed && typeof parsed === "object" ? { ok: true } : null,
        });
        return { status: "ready" as const, message: "Built-in model responded normally." };
      } catch (err) {
        if (err instanceof BuiltinQuotaExhaustedError) {
          return { status: "quota_exhausted" as const, message: BUILTIN_QUOTA_EXHAUSTED };
        }
        return {
          status: "error" as const,
          message: err instanceof Error ? err.message : "Built-in model call failed.",
        };
      }
    }),
    setAiConfig: protectedProcedure
      .input(z.object({
        // Not `.min(1)`: clearing a field is a supported action meaning
        // "fall back to the built-in default", so empty strings are valid input.
        baseUrl: z.string().trim().max(500),
        model: z.string().trim().max(200),
      }))
      .mutation(async ({ ctx, input }) => {
        const baseUrl = input.baseUrl.replace(/\/+$/, "");
        if (baseUrl && !/^https?:\/\/\S+$/i.test(baseUrl)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "AI base URL must start with http:// or https://",
          });
        }
        await db.setSetting(AI_BASE_URL_SETTING, baseUrl || null);
        await db.setSetting(AI_MODEL_SETTING, input.model || null);
        await db.logActivity({
          userId: ctx.user.id,
          type: "ai_settings_updated",
          detail: `Self-hosted AI settings updated: ${baseUrl || DEFAULT_AI_BASE_URL} / ${input.model || DEFAULT_AI_MODEL}`,
        });
        return getAiConfig();
      }),
    /**
     * Probes both legs of the local stack so the user can validate a tunnel
     * without creating a product. Deliberately never throws for an unreachable
     * stack — an unreachable stack IS the result being reported, and a thrown
     * error would collapse two independent leg statuses into one message.
     */
    testConnection: protectedProcedure.mutation(async () => {
      return testConnection();
    }),
    /**
     * Reads the provider ladder's own audit trail: today's per-provider counters plus
     * the most recent attempts.
     *
     * Exists because the ladder is deliberately silent — a Groq answer after the
     * built-in quota is exhausted looks identical to a normal one from the UI, which
     * is right for the user's workflow and wrong for diagnosing cost and degradation.
     * Reading the audit table is the only honest source for "what actually served my
     * last twenty calls", since a self-report from the ladder could not show attempts
     * that failed before returning.
     *
     * Never throws: an unavailable audit table must not break the Settings page, so a
     * read failure degrades to empty lists with a flag the UI can explain.
     */
    getAiDiagnostics: protectedProcedure.query(async () => {
      // Built the same way `recordLlmUsage` builds the column it is matched against.
      // Not `toLocaleDateString("en-CA")`: that agrees with this format today but is
      // an ICU-dependent coincidence, and a mismatch here would silently report zero
      // usage rather than fail loudly.
      const now = new Date();
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      try {
        const [totals, recent] = await Promise.all([
          db.getLlmUsageForDay(day),
          db.getRecentLlmUsage(20),
        ]);
        return { day, totals, recent, available: true as const };
      } catch (err) {
        console.warn(
          "[settings] AI diagnostics read failed:",
          err instanceof Error ? err.message : err,
        );
        return { day, totals: [], recent: [], available: false as const };
      }
    }),
    /**
     * Outreach compliance + pacing settings.
     *
     * The public base URL is surfaced in the UI rather than kept internal because
     * a wrong value produces unsubscribe links pointing at someone else's domain
     * — a failure invisible from inside the app and visible only to the recipient
     * who then cannot opt out.
     */
    getOutreachConfig: protectedProcedure.query(async ({ ctx }) => {
      const [publicBaseUrl, followupDailyCap] = await Promise.all([
        getPublicBaseUrl(),
        getFollowupDailyCap(),
      ]);
      // `x-forwarded-host` is what a proxied deployment presents; fall back to Host.
      const forwarded = ctx.req?.headers?.["x-forwarded-host"];
      const seenHost = Array.isArray(forwarded)
        ? forwarded[0]
        : forwarded || ctx.req?.headers?.host;
      return {
        publicBaseUrl,
        followupDailyCap,
        // Advisory only. The UI warns; nothing here blocks a send, because a
        // sandbox/preview host legitimately differs from the public one.
        hostCheck: describeBaseUrlDrift(publicBaseUrl, seenHost),
        defaults: {
          publicBaseUrl: DEFAULT_PUBLIC_BASE_URL,
          followupDailyCap: DEFAULT_FOLLOWUP_DAILY_CAP,
        },
      };
    }),
    setOutreachConfig: protectedProcedure
      .input(z.object({
        // Empty means "fall back to the default", same convention as setAiConfig.
        publicBaseUrl: z.string().trim().max(500),
        // 0 is meaningful (no ceiling). The upper bound guards against a typo
        // like 20000 silently disabling the brake.
        followupDailyCap: z.number().int().min(0).max(5000),
      }))
      .mutation(async ({ ctx, input }) => {
        const baseUrl = input.publicBaseUrl.replace(/\/+$/, "");
        if (baseUrl && !/^https?:\/\/\S+$/i.test(baseUrl)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Public base URL must start with http:// or https://",
          });
        }
        await setPublicBaseUrl(baseUrl || null);
        await setFollowupDailyCap(input.followupDailyCap);
        await db.logActivity({
          userId: ctx.user.id,
          type: "outreach_settings_updated",
          detail: `Outreach settings updated: opt-out links on ${baseUrl || DEFAULT_PUBLIC_BASE_URL}, follow-up cap ${input.followupDailyCap === 0 ? "unlimited" : `${input.followupDailyCap}/day`}`,
        });
        return {
          publicBaseUrl: await getPublicBaseUrl(),
          followupDailyCap: await getFollowupDailyCap(),
        };
      }),
  }),
});
