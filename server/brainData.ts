/**
 * Pure derivation logic for the Pipeline Brain screen.
 *
 * Every function here is DB-free and side-effect-free so the honesty rules can
 * be unit-tested directly. The router does the querying; this module decides
 * what the numbers mean.
 *
 * The one rule that shapes every signature below: **a count of zero and an
 * absence of data are different facts**. `null` means the step has never
 * executed, `0` means it executed and found none. Collapsing those two is the
 * specific dishonesty this screen exists to avoid, so the distinction lives in
 * the types rather than in a rendering convention that a later edit could
 * quietly drop.
 */

/** A count that may legitimately be unknown. `null` = never ran. */
export type MaybeCount = number | null;

/** Where a number came from, mirroring the client-side `Provenance` union. */
export type Provenance = "measured" | "derived" | "estimate" | "unknown";

/* ------------------------------------------------------------------ *
 * Gate ladder
 * ------------------------------------------------------------------ */

/**
 * One outcome branch of a gate. `count === null` means this branch has never
 * been reached, which is why `reason` is required alongside it — a `—` with no
 * explanation is only marginally better than a false zero.
 */
export interface GateOutcome {
  key: string;
  label: string;
  count: MaybeCount;
  /** Why the count is null, or what the branch means when it is a number. */
  reason?: string;
  tone: "survivor" | "refused" | "neutral" | "proven";
}

export interface GateRung {
  key: string;
  label: string;
  /** How many leads/addresses arrived at this gate. Null = gate never reached. */
  entered: MaybeCount;
  /** How many passed. Null = never ran. */
  survived: MaybeCount;
  /** How many were refused, with reasons split out in `outcomes`. */
  refused: MaybeCount;
  /** True for the two heavy chokepoint rungs (verified extract, per-address gate). */
  chokepoint: boolean;
  /** Set only on the single rung permitted an --ok fill. */
  terminal?: boolean;
  outcomes: GateOutcome[];
  /** Caption printed under the rung. */
  note?: string;
  provenance: Provenance;
}

export interface GateLadderInput {
  totalLeads: number;
  researchDone: number;
  researchFailed: number;
  researchPending: number;
  scored: number;
  enrichDone: number;
  enrichFailed: number;
  enrichNone: number;
  extractDone: number;
  extractFailed: number;
  extractNone: number;
  /** Addresses observed inside verifiedExtract payloads. */
  addressesSeen: number;
  addressesSyntaxOk: number;
  /** Deep-probe outcome tallies. All null when no probe has ever run. */
  probe: {
    mailboxExists: MaybeCount;
    mailboxRejected: MaybeCount;
    catchAll: MaybeCount;
    inconclusive: MaybeCount;
    unsupported: MaybeCount;
  };
  /** True when outbound port 25 is known to be unavailable. */
  smtpEgressBlocked: boolean | null;
  smtpEgressDetail?: string;
  /** Deliverability table state. `hasRows` false means never assessed at all. */
  deliverability: {
    hasRows: boolean;
    assessedOnly: number;
    confirmedDeliverable: number;
    confirmedInvalid: number;
    suppressed: number;
  };
  sent: number;
  /** Null when nothing has ever been sent, so no webhook could have fired. */
  webhookEvents: MaybeCount;
  bounced: MaybeCount;
}

/**
 * Build the ten rungs of the ladder in pipeline order.
 *
 * Two rungs are chokepoints per the design: the verified extract and the
 * per-address deliverability gate. They are marked here rather than in the
 * renderer so the fact survives a restyle.
 */
export function buildGateRungs(input: GateLadderInput): GateRung[] {
  const d = input.deliverability;
  const anyProbe = Object.values(input.probe).some(v => v !== null);
  const probeTotal = anyProbe
    ? Object.values(input.probe).reduce<number>((a, b) => a + (b ?? 0), 0)
    : null;
  const probePassed = anyProbe ? input.probe.mailboxExists ?? 0 : null;
  const probeRefused = anyProbe ? input.probe.mailboxRejected ?? 0 : null;

  const graded = d.hasRows
    ? d.assessedOnly + d.confirmedDeliverable + d.confirmedInvalid
    : null;

  const rungs: GateRung[] = [
    {
      key: "acquired",
      label: "candidate acquired",
      entered: input.totalLeads,
      survived: input.totalLeads,
      refused: 0,
      chokepoint: false,
      provenance: "measured",
      note: "every row in leads, whatever its source",
      outcomes: [
        { key: "in", label: "acquired", count: input.totalLeads, tone: "survivor" },
      ],
    },
    {
      key: "research",
      label: "research and score",
      entered: input.totalLeads,
      survived: input.researchDone,
      refused: input.researchFailed,
      chokepoint: false,
      provenance: "measured",
      note: "scoreLabel null is unscored, never cold",
      outcomes: [
        { key: "done", label: "researched", count: input.researchDone, tone: "survivor" },
        { key: "scored", label: "scored", count: input.scored, tone: "neutral" },
        { key: "pending", label: "pending", count: input.researchPending, tone: "neutral", reason: "queued, not refused" },
        { key: "failed", label: "failed", count: input.researchFailed, tone: "refused" },
      ],
    },
    {
      key: "enrichment",
      label: "contact enrichment",
      entered: input.researchDone,
      survived: input.enrichDone,
      refused: input.enrichFailed,
      chokepoint: false,
      provenance: "measured",
      note: "masked and fabricated contacts are dropped at write time",
      outcomes: [
        { key: "done", label: "enriched", count: input.enrichDone, tone: "survivor" },
        { key: "none", label: "not attempted", count: input.enrichNone, tone: "neutral", reason: "enrichmentStatus none" },
        { key: "failed", label: "failed", count: input.enrichFailed, tone: "refused" },
      ],
    },
    {
      key: "extract",
      label: "verified extract grounding",
      entered: input.enrichDone,
      survived: input.extractDone,
      refused: input.extractFailed,
      chokepoint: true,
      provenance: "measured",
      note: "two-pass extract is unobserved against the live model",
      outcomes: [
        { key: "done", label: "extracted", count: input.extractDone, tone: "survivor" },
        { key: "none", label: "not attempted", count: input.extractNone, tone: "neutral", reason: "verifiedExtractStatus none" },
        { key: "failed", label: "failed", count: input.extractFailed, tone: "refused" },
        {
          key: "pagebody",
          label: "page-body evidence",
          count: null,
          tone: "neutral",
          reason: "snippet vs page-body split is not persisted per field",
        },
      ],
    },
    {
      key: "syntax",
      label: "syntax check",
      entered: input.addressesSeen || null,
      survived: input.addressesSeen ? input.addressesSyntaxOk : null,
      refused: input.addressesSeen ? input.addressesSeen - input.addressesSyntaxOk : null,
      chokepoint: false,
      provenance: "measured",
      note: input.addressesSeen ? undefined : "no address has been extracted yet",
      outcomes: [
        { key: "ok", label: "well-formed", count: input.addressesSeen ? input.addressesSyntaxOk : null, tone: "survivor", reason: input.addressesSeen ? undefined : "not run yet" },
        { key: "bad", label: "malformed", count: input.addressesSeen ? input.addressesSeen - input.addressesSyntaxOk : null, tone: "refused", reason: input.addressesSeen ? undefined : "not run yet" },
      ],
    },
    {
      key: "verifyDeep",
      label: "verifyEmailDeep",
      entered: probeTotal,
      survived: probePassed,
      refused: probeRefused,
      chokepoint: false,
      provenance: anyProbe ? "measured" : "unknown",
      note: smtpProbeNote(input.smtpEgressBlocked, input.smtpEgressDetail),
      outcomes: [
        { key: "mailbox_exists", label: "mailbox exists", count: input.probe.mailboxExists, tone: "survivor", reason: input.probe.mailboxExists === null ? "not run yet" : undefined },
        { key: "mailbox_rejected", label: "mailbox rejected", count: input.probe.mailboxRejected, tone: "refused", reason: input.probe.mailboxRejected === null ? "not run yet" : undefined },
        { key: "catch_all", label: "catch-all", count: input.probe.catchAll, tone: "neutral", reason: "acceptance proves nothing on a catch-all domain" },
        { key: "inconclusive", label: "inconclusive", count: input.probe.inconclusive, tone: "neutral", reason: "M365 / Yahoo / greylist / port 25 blocked" },
        { key: "unsupported", label: "unsupported", count: input.probe.unsupported, tone: "neutral", reason: "no MX, or outbound port 25 unavailable" },
      ],
    },
    {
      key: "assessment",
      label: "deliverability assessment",
      entered: graded,
      survived: d.hasRows ? d.assessedOnly + d.confirmedDeliverable : null,
      refused: d.hasRows ? d.confirmedInvalid : null,
      chokepoint: true,
      provenance: d.hasRows ? "measured" : "unknown",
      note: "plausible and risky are dns_assessment, not a real mailbox",
      outcomes: [
        { key: "assessed", label: "assessed (DNS only)", count: d.hasRows ? d.assessedOnly : null, tone: "neutral", reason: d.hasRows ? "dns_assessment" : "not run yet" },
        { key: "confirmed_invalid", label: "bounced", count: d.hasRows ? d.confirmedInvalid : null, tone: "refused", reason: d.hasRows ? undefined : "not run yet" },
      ],
    },
    {
      key: "suppression",
      label: "suppression check",
      entered: graded,
      survived: d.hasRows ? graded! - d.suppressed : null,
      refused: d.hasRows ? d.suppressed : null,
      chokepoint: false,
      provenance: d.hasRows ? "measured" : "unknown",
      note: "a suppressed address must never be sent to again",
      outcomes: [
        { key: "suppressed", label: "suppressed", count: d.hasRows ? d.suppressed : null, tone: "refused", reason: d.hasRows ? undefined : "not run yet" },
      ],
    },
    {
      key: "send",
      label: "send",
      entered: input.sent || null,
      survived: input.sent || null,
      refused: input.sent ? 0 : null,
      chokepoint: false,
      provenance: input.sent ? "measured" : "unknown",
      note: input.sent ? undefined : "no real outreach send has occurred",
      outcomes: [
        { key: "sent", label: "sent", count: input.sent || null, tone: "survivor", reason: input.sent ? undefined : "not run yet" },
      ],
    },
    {
      key: "webhook",
      label: "webhook outcome",
      entered: input.webhookEvents,
      survived: d.hasRows && d.confirmedDeliverable ? d.confirmedDeliverable : input.webhookEvents === null ? null : d.confirmedDeliverable,
      refused: input.bounced,
      chokepoint: false,
      terminal: true,
      provenance: input.webhookEvents === null ? "unknown" : "measured",
      note: "confirmed_deliverable is the only grade earned by a real send",
      outcomes: [
        {
          key: "confirmed_deliverable",
          label: "confirmed_deliverable",
          count: input.webhookEvents === null ? null : d.confirmedDeliverable,
          tone: "proven",
          reason: input.webhookEvents === null ? "no send, so no webhook event" : undefined,
        },
        {
          key: "bounced",
          label: "bounced",
          count: input.bounced,
          tone: "refused",
          reason: input.bounced === null ? "no send, so no webhook event" : undefined,
        },
      ],
    },
  ];

  return rungs;
}

/** Caption for the deep-probe rung, naming the cause rather than implying a check ran. */
export function smtpProbeNote(blocked: boolean | null, detail?: string): string {
  if (blocked === true) {
    return detail
      ? `outbound port 25 unavailable — ${detail}`
      : "outbound port 25 unavailable, so no probe can be conclusive";
  }
  if (blocked === null) return "port 25 egress not yet tested";
  return "inconclusive and unsupported are honest answers, not failures";
}

/**
 * Ladder totals. `survivalPct` is null unless a real denominator exists, so the
 * UI can print the denominator beside it instead of a bare percentage.
 */
export function gateLadderTotals(rungs: GateRung[]): {
  entered: number;
  survived: number;
  refused: number;
  survivalPct: number | null;
  denominator: number | null;
  neverRan: number;
} {
  const first = rungs[0];
  const executed = rungs.filter(r => r.entered !== null);
  const last = [...executed].reverse()[0];
  const entered = first?.entered ?? 0;
  const survived = last?.survived ?? 0;
  const refused = rungs.reduce<number>((a, r) => a + (r.refused ?? 0), 0);
  const denominator = entered > 0 ? entered : null;
  return {
    entered,
    survived,
    refused,
    survivalPct: denominator ? Math.round((survived / denominator) * 1000) / 10 : null,
    denominator,
    neverRan: rungs.filter(r => r.entered === null).length,
  };
}

/* ------------------------------------------------------------------ *
 * Stall lanes
 * ------------------------------------------------------------------ */

export interface StallLead {
  id: number;
  companyName: string;
  scoreValue: number | null;
  scoreLabel: "hot" | "warm" | "cold" | null;
  updatedAt: number;
}

export interface StallLane {
  key: string;
  label: string;
  /** Why this lane is a real failure mode, printed as the lane caption. */
  note: string;
  leads: StallLead[];
  /** Null when the lane's precondition was never met by any lead. */
  eligible: MaybeCount;
}

export interface StallLaneInput {
  now: number;
  leads: Array<{
    id: number;
    companyName: string;
    scoreValue: number | null;
    scoreLabel: "hot" | "warm" | "cold" | null;
    researchStatus: string;
    enrichmentStatus: string;
    verifiedExtractStatus: string;
    hotAlertSent: number;
    stage: string;
    updatedAt: number;
    /** Addresses that survived the gate inside this lead's extract. */
    survivingAddresses: number;
    hasOutreach: boolean;
    hasReply: boolean;
    lastSentAt: number | null;
  }>;
}

const DAY_MS = 86_400_000;

/**
 * Four lanes, each a failure mode the pipeline can actually produce.
 *
 * `eligible` is null when no lead has ever met the lane's precondition — that is
 * different from a lane whose precondition was met and which nobody is stuck in,
 * which reads `quiet`.
 */
export function buildStallLanes(input: StallLaneInput): StallLane[] {
  const pick = (l: StallLaneInput["leads"][number]): StallLead => ({
    id: l.id,
    companyName: l.companyName,
    scoreValue: l.scoreValue,
    scoreLabel: l.scoreLabel,
    updatedAt: l.updatedAt,
  });

  const researched = input.leads.filter(l => l.researchStatus === "done");
  const extracted = input.leads.filter(l => l.verifiedExtractStatus === "done");
  const sentPast7 = input.leads.filter(
    l => l.hasOutreach && l.lastSentAt !== null && input.now - l.lastSentAt > 7 * DAY_MS,
  );
  const hot = input.leads.filter(l => l.scoreLabel === "hot");

  return [
    {
      key: "researched_not_enriched",
      label: "researched, never enriched",
      note: "research finished and contact enrichment was never attempted",
      eligible: researched.length ? researched.length : null,
      leads: researched.filter(l => l.enrichmentStatus === "none").map(pick),
    },
    {
      key: "extract_no_address",
      label: "extract ran, no address survived",
      note: "the extract completed and produced nothing that passed the gate",
      eligible: extracted.length ? extracted.length : null,
      leads: extracted.filter(l => l.survivingAddresses === 0).map(pick),
    },
    {
      key: "sent_no_reply",
      label: "sent, no reply past day 7",
      note: "the sequence is exhausted and the lead never answered",
      eligible: sentPast7.length ? sentPast7.length : null,
      leads: sentPast7.filter(l => !l.hasReply).map(pick),
    },
    {
      key: "hot_never_contacted",
      label: "hot, never contacted",
      note: "hotAlertSent fires once, so a missed alert is otherwise invisible",
      eligible: hot.length ? hot.length : null,
      leads: hot.filter(l => !l.hasOutreach && l.hotAlertSent === 0).map(pick),
    },
  ];
}

/**
 * Vertical position for a stalled lead: 0 is fresh at the top, 1 is fully sunk.
 *
 * Saturates at 21 days so a lead untouched for a year does not compress every
 * other lead into the same pixel row.
 */
export function stallGravity(now: number, updatedAt: number, ceilingDays = 21): number {
  const days = (now - updatedAt) / DAY_MS;
  if (!Number.isFinite(days) || days <= 0) return 0;
  return Math.round(Math.min(days / ceilingDays, 1) * 100) / 100;
}

/** Past this many days quiet the lead is drawn in --err. */
export const STALL_ALARM_DAYS = 21;

export function stallTone(now: number, updatedAt: number): "fresh" | "warn" | "alarm" {
  const days = (now - updatedAt) / DAY_MS;
  if (days >= STALL_ALARM_DAYS) return "alarm";
  if (days >= 7) return "warn";
  return "fresh";
}

/* ------------------------------------------------------------------ *
 * Queue hubs — the real drain parameters, per queue
 * ------------------------------------------------------------------ */

/**
 * One row per queue that actually exists in the codebase, carrying the same
 * batch size and concurrency the drain really uses.
 *
 * The client must never restate these numbers: a hardcoded `batch 18` in the UI
 * would keep printing 18 after someone changed `BATCH_SIZE.research`, which is
 * exactly the kind of confident-but-wrong claim this screen exists to avoid.
 */
export interface QueueHub {
  key: string;
  label: string;
  batchSize: number;
  /** Null for queues that process rows one at a time with no fan-out. */
  concurrency: number | null;
  total: MaybeCount;
  done: MaybeCount;
  failed: MaybeCount;
  skipped: MaybeCount;
  pending: MaybeCount;
  draining: boolean;
}

/** A job row is only "draining right now" if a batch landed this recently. */
export const DRAINING_WINDOW_MS = 3 * 60 * 1000;

export interface BulkHubRow {
  kind: string;
  status: string;
  totalCount: number;
  doneCount: number;
  failedCount: number;
  skippedCount: number;
  lastBatchAt: Date | null;
}

export interface ImportHubRow {
  status: string;
  totalRows: number;
  researchedCount: number;
  failedCount: number;
  skippedCount: number;
  duplicateCount: number;
  lastBatchAt: Date | null;
}

function isDraining(status: string, lastBatchAt: Date | null, now: number, active: readonly string[]): boolean {
  if (!active.includes(status)) return false;
  if (!lastBatchAt) return false;
  return now - lastBatchAt.getTime() < DRAINING_WINDOW_MS;
}

/**
 * Build the spine hubs.
 *
 * Every counter stays null for a queue with no job history, because "this queue
 * has never run" and "this queue ran and completed nothing" are different facts
 * and the spine draws them differently.
 */
export function buildQueueHubs(
  bulk: BulkHubRow[],
  imports: ImportHubRow[],
  constants: {
    bulkBatch: Record<string, number>;
    bulkConcurrency: Record<string, number>;
    bulkLabels: Record<string, string>;
    importBatch: number;
  },
  now: number,
): QueueHub[] {
  const hubs: QueueHub[] = Object.keys(constants.bulkLabels).map(kind => {
    const rows = bulk.filter(r => r.kind === kind);
    if (rows.length === 0) {
      return {
        key: `bulk_${kind}`,
        label: constants.bulkLabels[kind],
        batchSize: constants.bulkBatch[kind],
        concurrency: constants.bulkConcurrency[kind] ?? null,
        total: null,
        done: null,
        failed: null,
        skipped: null,
        pending: null,
        draining: false,
      };
    }
    let total = 0, done = 0, failed = 0, skipped = 0, pending = 0, draining = false;
    for (const r of rows) {
      total += r.totalCount;
      done += r.doneCount;
      failed += r.failedCount;
      skipped += r.skippedCount;
      if (["queued", "running"].includes(r.status)) {
        pending += Math.max(0, r.totalCount - r.doneCount - r.failedCount - r.skippedCount);
      }
      if (isDraining(r.status, r.lastBatchAt, now, ["queued", "running"])) draining = true;
    }
    return {
      key: `bulk_${kind}`,
      label: constants.bulkLabels[kind],
      batchSize: constants.bulkBatch[kind],
      concurrency: constants.bulkConcurrency[kind] ?? null,
      total, done, failed, skipped, pending, draining,
    };
  });
  // The import research queue takes one company at a time, so it has a batch
  // size but genuinely no per-lead fan-out — hence `concurrency: null`.
  if (imports.length === 0) {
    hubs.push({
      key: "import_research",
      label: "Imported company research",
      batchSize: constants.importBatch,
      concurrency: null,
      total: null, done: null, failed: null, skipped: null, pending: null,
      draining: false,
    });
  } else {
    let total = 0, done = 0, failed = 0, skipped = 0, pending = 0, draining = false;
    for (const r of imports) {
      // Duplicates and junk rows never reach the research queue at all, so
      // counting them as this queue's work would understate its completion.
      const enqueued = Math.max(0, r.totalRows - r.duplicateCount - r.skippedCount);
      total += enqueued;
      done += r.researchedCount;
      failed += r.failedCount;
      skipped += r.duplicateCount + r.skippedCount;
      if (["queued", "researching", "importing"].includes(r.status)) {
        pending += Math.max(0, enqueued - r.researchedCount - r.failedCount);
      }
      if (isDraining(r.status, r.lastBatchAt, now, ["queued", "researching", "importing"])) draining = true;
    }
    hubs.push({
      key: "import_research",
      label: "Imported company research",
      batchSize: constants.importBatch,
      concurrency: null,
      total, done, failed, skipped, pending, draining,
    });
  }
  return hubs;
}
