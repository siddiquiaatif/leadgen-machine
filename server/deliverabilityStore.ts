import { and, desc, eq, gt, sql } from "drizzle-orm";
import { getDb } from "./db";
import { emailDeliverability, type EmailDeliverability } from "../drizzle/schema";
import {
  assessDeliverability,
  GRADE_LABELS,
  type DeliverabilityAssessment,
  type DeliverabilityGrade,
  type DeliverabilitySignal,
} from "./deliverability";

/* ------------------------------------------------------------------ *
 * Persistence + merge layer for deliverability evidence.
 *
 * The rule this module exists to enforce: a `confirmed_*` grade may only ever
 * come from `sendGrade`, which is written exclusively by real send feedback.
 * The free DNS assessment writes `assessedGrade` and can never reach confirmed.
 * `effectiveGrade()` is the single place those two are combined.
 * ------------------------------------------------------------------ */

/** How long a free DNS assessment stays usable before it should be redone. */
export const ASSESSMENT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface EffectiveDeliverability {
  email: string;
  domain: string;
  grade: DeliverabilityGrade;
  gradeLabel: string;
  summary: string;
  /** Where the grade came from — this is what the UI must show honestly. */
  evidenceBasis: "real_send" | "dns_assessment" | "none";
  /** Plain-language statement of what was actually proven. */
  provenStatement: string;
  signals: DeliverabilitySignal[];
  suppressed: boolean;
  suppressedReason?: string;
  provider?: string;
  isRoleAddress: boolean;
  isFreeProvider: boolean;
  suggestedDomain?: string;
  sentCount: number;
  deliveredCount: number;
  hardBounceCount: number;
  softBounceCount: number;
  complaintCount: number;
  assessedAt?: number;
  sendEvidenceAt?: number;
}

function parseSignals(raw: string | null): DeliverabilitySignal[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DeliverabilitySignal[]) : [];
  } catch {
    return [];
  }
}

/**
 * Combine stored assessment and send evidence into one honest verdict.
 *
 * Send evidence always wins: a real bounce disproves any amount of promising
 * DNS, and a real delivery proves what DNS never could.
 */
export function effectiveGrade(row: EmailDeliverability): EffectiveDeliverability {
  const signals = parseSignals(row.assessedSignals);
  const sendGrade = row.sendGrade as DeliverabilityGrade | null;
  const assessedGrade = row.assessedGrade as DeliverabilityGrade | null;

  let grade: DeliverabilityGrade;
  let evidenceBasis: EffectiveDeliverability["evidenceBasis"];
  let summary: string;
  let provenStatement: string;

  if (sendGrade === "confirmed_invalid") {
    grade = "confirmed_invalid";
    evidenceBasis = "real_send";
    summary = row.sendEvidence || "A real send to this address bounced permanently.";
    provenStatement =
      "Proven undeliverable: the receiving mail server permanently rejected a real message sent to this address.";
  } else if (sendGrade === "confirmed_deliverable") {
    grade = "confirmed_deliverable";
    evidenceBasis = "real_send";
    summary = row.sendEvidence || "A real message sent to this address was accepted for delivery.";
    provenStatement =
      "Proven deliverable: the receiving mail server accepted a real message sent to this address.";
  } else if (assessedGrade) {
    grade = assessedGrade;
    evidenceBasis = "dns_assessment";
    summary = row.assessedSummary || GRADE_LABELS[assessedGrade];
    provenStatement =
      grade === "hard_invalid"
        ? "Disproven without sending: the address or its domain cannot receive mail at all."
        : "Not proven: only the address format and the domain's mail configuration were checked. The mailbox itself was never contacted.";
  } else {
    grade = "risky";
    evidenceBasis = "none";
    summary = "This address has not been assessed yet.";
    provenStatement = "Nothing has been checked for this address yet.";
  }

  // A soft bounce says nothing about existence, but repeated ones are a warning
  // the UI should carry without upgrading or downgrading the grade itself.
  if (evidenceBasis !== "real_send" && row.softBounceCount > 0) {
    summary += ` Note: ${row.softBounceCount} temporary delivery failure${row.softBounceCount > 1 ? "s" : ""} recorded (mailbox full or greylisted), which does not indicate the address is wrong.`;
  }

  return {
    email: row.email,
    domain: row.domain,
    grade,
    gradeLabel: GRADE_LABELS[grade],
    summary,
    evidenceBasis,
    provenStatement,
    signals,
    suppressed: row.suppressed === 1,
    suppressedReason: row.suppressedReason ?? undefined,
    provider: row.provider ?? undefined,
    isRoleAddress: row.isRoleAddress === 1,
    isFreeProvider: row.isFreeProvider === 1,
    suggestedDomain: row.suggestedDomain ?? undefined,
    sentCount: row.sentCount,
    deliveredCount: row.deliveredCount,
    hardBounceCount: row.hardBounceCount,
    softBounceCount: row.softBounceCount,
    complaintCount: row.complaintCount,
    assessedAt: row.assessedAt ? row.assessedAt.getTime() : undefined,
    sendEvidenceAt: row.sendEvidenceAt ? row.sendEvidenceAt.getTime() : undefined,
  };
}

export async function getDeliverabilityRow(email: string): Promise<EmailDeliverability | undefined> {
  const key = (email || "").trim().toLowerCase();
  if (!key) return undefined;
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db.select().from(emailDeliverability).where(eq(emailDeliverability.email, key)).limit(1);
  return rows[0];
}

/** Persist a fresh free assessment, leaving any existing send evidence intact. */
export async function saveAssessment(a: DeliverabilityAssessment): Promise<void> {
  const email = a.email.trim().toLowerCase();
  if (!email) return;
  const db = await getDb();
  if (!db) return;

  const values = {
    email,
    domain: a.domain || "",
    assessedGrade: a.grade,
    assessedSummary: a.summary,
    assessedSignals: JSON.stringify(a.signals),
    provider: a.provider,
    hasSpf: a.hasSpf ? 1 : 0,
    hasDmarc: a.hasDmarc ? 1 : 0,
    isRoleAddress: a.isRoleAddress ? 1 : 0,
    isFreeProvider: a.isFreeProvider ? 1 : 0,
    isDisposable: a.isDisposable ? 1 : 0,
    nullMx: a.nullMx ? 1 : 0,
    suggestedDomain: a.suggestedDomain ?? null,
    assessedAt: new Date(a.assessedAt),
  };

  await db
    .insert(emailDeliverability)
    .values(values)
    .onDuplicateKeyUpdate({
      set: {
        domain: values.domain,
        assessedGrade: values.assessedGrade,
        assessedSummary: values.assessedSummary,
        assessedSignals: values.assessedSignals,
        provider: values.provider,
        hasSpf: values.hasSpf,
        hasDmarc: values.hasDmarc,
        isRoleAddress: values.isRoleAddress,
        isFreeProvider: values.isFreeProvider,
        isDisposable: values.isDisposable,
        nullMx: values.nullMx,
        suggestedDomain: values.suggestedDomain,
        assessedAt: values.assessedAt,
      },
    });
}

/**
 * Get the effective verdict for an address, reusing a recent assessment and
 * only hitting DNS when the cached one is missing or stale.
 *
 * `force` re-runs the DNS assessment regardless of age. Send evidence is never
 * discarded by a re-assessment.
 */
export async function getOrAssess(
  email: string,
  opts: { force?: boolean; ttlMs?: number } = {},
): Promise<EffectiveDeliverability> {
  const key = (email || "").trim().toLowerCase();
  const ttl = opts.ttlMs ?? ASSESSMENT_TTL_MS;
  const existing = await getDeliverabilityRow(key);

  const fresh =
    existing?.assessedAt && Date.now() - existing.assessedAt.getTime() < ttl && existing.assessedGrade;

  if (existing && fresh && !opts.force) return effectiveGrade(existing);

  const assessment = await assessDeliverability(key);
  await saveAssessment(assessment);

  // Build the verdict from what we already know instead of re-reading the row we
  // just wrote. `saveAssessment` only ever touches the assessed_* columns, so
  // overlaying the fresh assessment onto the row we already read reproduces the
  // post-write state exactly — including any send evidence, which is preserved
  // untouched and still wins inside `effectiveGrade`. This removes one remote
  // round trip per address without changing a single verdict.
  if (existing) {
    return effectiveGrade({
      ...existing,
      domain: assessment.domain || existing.domain,
      assessedGrade: assessment.grade,
      assessedSummary: assessment.summary,
      assessedSignals: JSON.stringify(assessment.signals),
      provider: assessment.provider ?? existing.provider,
      hasSpf: assessment.hasSpf ? 1 : 0,
      hasDmarc: assessment.hasDmarc ? 1 : 0,
      isRoleAddress: assessment.isRoleAddress ? 1 : 0,
      isFreeProvider: assessment.isFreeProvider ? 1 : 0,
      isDisposable: assessment.isDisposable ? 1 : 0,
      nullMx: assessment.nullMx ? 1 : 0,
      suggestedDomain: assessment.suggestedDomain ?? null,
      assessedAt: new Date(assessment.assessedAt),
    });
  }

  // Database unavailable — still return the honest in-memory verdict.
  return {
    email: assessment.email,
    domain: assessment.domain,
    grade: assessment.grade,
    gradeLabel: GRADE_LABELS[assessment.grade],
    summary: assessment.summary,
    evidenceBasis: "dns_assessment",
    provenStatement:
      assessment.grade === "hard_invalid"
        ? "Disproven without sending: the address or its domain cannot receive mail at all."
        : "Not proven: only the address format and the domain's mail configuration were checked. The mailbox itself was never contacted.",
    signals: assessment.signals,
    suppressed: false,
    provider: assessment.provider,
    isRoleAddress: assessment.isRoleAddress,
    isFreeProvider: assessment.isFreeProvider,
    suggestedDomain: assessment.suggestedDomain,
    sentCount: 0,
    deliveredCount: 0,
    hardBounceCount: 0,
    softBounceCount: 0,
    complaintCount: 0,
    assessedAt: assessment.assessedAt,
  };
}

/* --------------------- send-outcome recording --------------------- */

/** Ensure a row exists so counters can be incremented against it. */
async function ensureRow(email: string): Promise<void> {
  const domain = email.includes("@") ? email.slice(email.lastIndexOf("@") + 1) : "";
  const db = await getDb();
  if (!db) return;
  await db
    .insert(emailDeliverability)
    .values({ email, domain })
    .onDuplicateKeyUpdate({ set: { domain: sql`${emailDeliverability.domain}` } });
}

/** Record that a message was handed to the provider for this address. */
export async function recordSent(email: string, providerMessageId?: string): Promise<void> {
  const key = (email || "").trim().toLowerCase();
  if (!key) return;
  const db = await getDb();
  if (!db) return;
  await ensureRow(key);
  await db
    .update(emailDeliverability)
    .set({
      sentCount: sql`${emailDeliverability.sentCount} + 1`,
      providerMessageId: providerMessageId ?? null,
    })
    .where(eq(emailDeliverability.email, key));
}

/**
 * Record a successful delivery. This is the only path to
 * `confirmed_deliverable`: the receiving server accepted the message.
 */
export async function recordDelivered(email: string, providerMessageId?: string): Promise<void> {
  const key = (email || "").trim().toLowerCase();
  if (!key) return;
  const db = await getDb();
  if (!db) return;
  await ensureRow(key);
  await db
    .update(emailDeliverability)
    .set({
      deliveredCount: sql`${emailDeliverability.deliveredCount} + 1`,
      sendGrade: "confirmed_deliverable",
      sendEvidence: "A real message sent to this address was accepted by the receiving mail server.",
      sendEvidenceAt: new Date(),
      providerMessageId: providerMessageId ?? null,
      bounceType: null,
      bounceSubType: null,
    })
    .where(eq(emailDeliverability.email, key));
}

/**
 * Record a bounce.
 *
 * Only a Permanent bounce proves the address is wrong. Transient and
 * Undetermined bounces (full mailbox, greylisting, temporary block) say nothing
 * about whether the mailbox exists, so they must never set a confirmed grade —
 * they only increment the soft counter.
 */
export async function recordBounce(opts: {
  email: string;
  bounceType?: string;
  bounceSubType?: string;
  message?: string;
  providerMessageId?: string;
}): Promise<{ hard: boolean }> {
  const key = (opts.email || "").trim().toLowerCase();
  if (!key) return { hard: false };
  const db = await getDb();
  if (!db) return { hard: false };
  await ensureRow(key);

  const isPermanent = (opts.bounceType || "").toLowerCase() === "permanent";

  if (!isPermanent) {
    await db
      .update(emailDeliverability)
      .set({
        softBounceCount: sql`${emailDeliverability.softBounceCount} + 1`,
        bounceType: opts.bounceType ?? null,
        bounceSubType: opts.bounceSubType ?? null,
        providerMessageId: opts.providerMessageId ?? null,
      })
      .where(eq(emailDeliverability.email, key));
    return { hard: false };
  }

  const reason = opts.message?.trim()
    ? `Permanent bounce from the receiving mail server: ${opts.message.trim()}`
    : "The receiving mail server permanently rejected a real message sent to this address.";

  await db
    .update(emailDeliverability)
    .set({
      hardBounceCount: sql`${emailDeliverability.hardBounceCount} + 1`,
      sendGrade: "confirmed_invalid",
      sendEvidence: reason,
      sendEvidenceAt: new Date(),
      bounceType: opts.bounceType ?? "Permanent",
      bounceSubType: opts.bounceSubType ?? null,
      providerMessageId: opts.providerMessageId ?? null,
      suppressed: 1,
      suppressedReason: "Permanent bounce — sending again would damage sender reputation",
    })
    .where(eq(emailDeliverability.email, key));

  return { hard: true };
}

/**
 * Record a spam complaint. The address exists (someone read it and objected),
 * so this does NOT make it invalid — but it must be suppressed permanently.
 */
export async function recordComplaint(email: string, providerMessageId?: string): Promise<void> {
  const key = (email || "").trim().toLowerCase();
  if (!key) return;
  const db = await getDb();
  if (!db) return;
  await ensureRow(key);
  await db
    .update(emailDeliverability)
    .set({
      complaintCount: sql`${emailDeliverability.complaintCount} + 1`,
      // The mailbox demonstrably exists — a human marked the message as spam.
      sendGrade: "confirmed_deliverable",
      sendEvidence:
        "The recipient marked a message as spam. The mailbox exists, but this address must not be contacted again.",
      sendEvidenceAt: new Date(),
      providerMessageId: providerMessageId ?? null,
      suppressed: 1,
      suppressedReason: "Recipient marked a message as spam",
    })
    .where(eq(emailDeliverability.email, key));
}

/** Addresses that must never be sent to again. */
export async function isSuppressed(email: string): Promise<{ suppressed: boolean; reason?: string }> {
  const row = await getDeliverabilityRow(email);
  if (!row || row.suppressed !== 1) return { suppressed: false };
  return { suppressed: true, reason: row.suppressedReason ?? "Previously suppressed" };
}

/**
 * Record that the recipient asked never to be contacted again.
 *
 * Written by the public opt-out route. Two deliberate choices:
 *
 * - `sendGrade` becomes `confirmed_deliverable`, exactly as for a complaint.
 *   Using an unsubscribe link is proof a human received and read the message,
 *   which is stronger evidence the mailbox is real than any DNS check could be.
 *   Recording it keeps the evidence trail honest even though the address will
 *   never be used again.
 * - Idempotent by construction: re-running on an already-suppressed address
 *   rewrites the same values, so a recipient clicking twice — or a mail client
 *   pre-fetching the link — cannot produce an error.
 *
 * Returns whether the address was already suppressed before this call, so the
 * route can say "you're unsubscribed" vs "you already were" truthfully.
 */
export async function recordUnsubscribe(email: string): Promise<{ alreadySuppressed: boolean }> {
  const key = (email || "").trim().toLowerCase();
  if (!key) return { alreadySuppressed: false };
  const db = await getDb();
  if (!db) return { alreadySuppressed: false };
  const before = await getDeliverabilityRow(key);
  const alreadySuppressed = before?.suppressed === 1;
  await ensureRow(key);
  await db
    .update(emailDeliverability)
    .set({
      sendGrade: "confirmed_deliverable",
      sendEvidence:
        "The recipient used the unsubscribe link. The mailbox exists, and this address must not be contacted again.",
      sendEvidenceAt: new Date(),
      suppressed: 1,
      suppressedReason: "Recipient unsubscribed",
    })
    .where(eq(emailDeliverability.email, key));
  return { alreadySuppressed };
}

/** Recently bounced or complained addresses, for a suppression list view. */
export async function listSuppressed(limit = 100): Promise<EmailDeliverability[]> {
  const db = await getDb();
  if (!db) return [];
  return db
    .select()
    .from(emailDeliverability)
    .where(eq(emailDeliverability.suppressed, 1))
    .orderBy(desc(emailDeliverability.sendEvidenceAt))
    .limit(limit);
}

/** Aggregate counts for a dashboard summary of real send outcomes. */
export async function deliverabilityStats(): Promise<{
  confirmedDeliverable: number;
  confirmedInvalid: number;
  suppressed: number;
  assessedOnly: number;
}> {
  const db = await getDb();
  if (!db) return { confirmedDeliverable: 0, confirmedInvalid: 0, suppressed: 0, assessedOnly: 0 };
  const [confirmedDeliverable, confirmedInvalid, suppressed, assessedOnly] = await Promise.all([
    db.select({ n: sql<number>`count(*)` }).from(emailDeliverability).where(eq(emailDeliverability.sendGrade, "confirmed_deliverable")),
    db.select({ n: sql<number>`count(*)` }).from(emailDeliverability).where(eq(emailDeliverability.sendGrade, "confirmed_invalid")),
    db.select({ n: sql<number>`count(*)` }).from(emailDeliverability).where(eq(emailDeliverability.suppressed, 1)),
    db
      .select({ n: sql<number>`count(*)` })
      .from(emailDeliverability)
      .where(and(sql`${emailDeliverability.sendGrade} is null`, gt(emailDeliverability.sentCount, -1))),
  ]);
  return {
    confirmedDeliverable: Number(confirmedDeliverable[0]?.n ?? 0),
    confirmedInvalid: Number(confirmedInvalid[0]?.n ?? 0),
    suppressed: Number(suppressed[0]?.n ?? 0),
    assessedOnly: Number(assessedOnly[0]?.n ?? 0),
  };
}
