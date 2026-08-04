/**
 * Adapters between the `leadgen.analytics.brain.*` payloads and the pure
 * geometry modules.
 *
 * These live apart from the page for one reason: every decision here is a
 * truth-preservation decision — which absence stays an absence, which label is
 * quoted verbatim from the server, which subsystem is allowed to claim it is
 * live. Those rules are worth unit tests, and a React component is a poor place
 * to test them.
 *
 * Nothing in this file invents a number. Where the API says `null`, the output
 * says `null`, and the renderer draws an absence.
 */
import type { GraphEdgeInput, GraphNodeInput, ScoreLabel } from "./brainGraph";
import type { SubsystemInput, RingStatus } from "./evidenceCore";
import type { GradeSliceInput } from "./gradeDonut";
import type { QueueHubInput } from "./queueSpine";

/* ------------------------------------------------------------------ *
 * Graph inputs
 * ------------------------------------------------------------------ */

/** A lead row exactly as `brain.graph` returns it. */
export interface BrainGraphLead {
  id: number;
  companyName: string;
  stage: string;
  scoreLabel: ScoreLabel;
  scoreValue: number | null;
  source: string | null;
  researchStatus: string;
  enrichmentStatus: string;
  verifiedExtractStatus: string;
  meetingStatus: string | null;
  hotAlertSent: boolean | null;
  hasEmail: boolean;
  survivingAddresses: number;
  confirmedMailboxes: number;
  hasOutreach: boolean;
  lastSentAt: Date | string | number | null;
  hasReply: boolean;
  updatedAt: number;
}

export interface GraphInputsArgs {
  leads: BrainGraphLead[];
  /** The active product, which is the single root of the graph. */
  productLabel: string;
  /** Labels quoted from the server, never shortened here. */
  stageLabels: Record<string, string>;
  sourceLabels: Record<string, string>;
  /** Grade histogram from `brain.counts`. Null when nothing is graded. */
  grades: Record<string, number> | null;
  gradeLabels: Record<string, string>;
}

export interface GraphInputs {
  nodes: GraphNodeInput[];
  edges: GraphEdgeInput[];
}

/** Leads with no `source` are a real state, so they get their own bucket. */
export const UNKNOWN_SOURCE_KEY = "unknown";

/**
 * Fan the lead rows out into the five tiers the graph draws.
 *
 * Grade nodes come from the aggregate histogram rather than from the leads,
 * because grades live per address in `email_deliverability` and a lead may own
 * several addresses — attaching grades to leads here would silently imply a
 * one-to-one relationship that does not exist. The grade tier is therefore
 * connected to the leads that actually have a confirmed mailbox, and no further.
 */
export function buildGraphInputs(args: GraphInputsArgs): GraphInputs {
  const { leads, productLabel, stageLabels, sourceLabels, grades, gradeLabels } = args;
  const nodes: GraphNodeInput[] = [];
  const edges: GraphEdgeInput[] = [];

  const productId = "product:active";
  nodes.push({
    id: productId,
    kind: "product",
    label: productLabel,
    meta: { leads: leads.length },
  });

  // Sources, in first-seen order so the layout is stable across refetches.
  const sourceCounts = new Map<string, number>();
  for (const l of leads) {
    const key = l.source ?? UNKNOWN_SOURCE_KEY;
    sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of Array.from(sourceCounts.entries())) {
    const id = `source:${key}`;
    nodes.push({
      id,
      kind: "source",
      label: sourceLabels[key] ?? (key === UNKNOWN_SOURCE_KEY ? "Source not recorded" : key),
      sourceKey: key,
      meta: { leads: count },
    });
    edges.push({ from: productId, to: id, kind: "product_source" });
  }

  // Stages, from the label map so the order matches the pipeline everywhere else.
  const stageCounts = new Map<string, number>();
  for (const l of leads) stageCounts.set(l.stage, (stageCounts.get(l.stage) ?? 0) + 1);
  for (const key of Object.keys(stageLabels)) {
    if (!stageCounts.has(key)) continue;
    nodes.push({
      id: `stage:${key}`,
      kind: "stage",
      label: stageLabels[key],
      meta: { leads: stageCounts.get(key) ?? 0 },
    });
  }
  // A stage value the label map does not know is surfaced, not dropped.
  for (const key of Array.from(stageCounts.keys())) {
    if (stageLabels[key] !== undefined) continue;
    nodes.push({
      id: `stage:${key}`,
      kind: "stage",
      label: key,
      meta: { leads: stageCounts.get(key) ?? 0, unmappedStage: true },
    });
  }

  for (const l of leads) {
    const id = `lead:${l.id}`;
    nodes.push({
      id,
      kind: "lead",
      label: l.companyName,
      // Null stays null: an unscored lead must draw as an absence, not as cold.
      scoreValue: l.scoreValue,
      scoreLabel: l.scoreLabel,
      leadId: l.id,
      meta: {
        stage: stageLabels[l.stage] ?? l.stage,
        source: l.source ? (sourceLabels[l.source] ?? l.source) : null,
        researchStatus: l.researchStatus,
        enrichmentStatus: l.enrichmentStatus,
        verifiedExtractStatus: l.verifiedExtractStatus,
        meetingStatus: l.meetingStatus,
        hasEmail: l.hasEmail,
        survivingAddresses: l.survivingAddresses,
        confirmedMailboxes: l.confirmedMailboxes,
        hasOutreach: l.hasOutreach,
        hasReply: l.hasReply,
        hotAlertSent: l.hotAlertSent,
        updatedAt: l.updatedAt,
      },
    });
    edges.push({
      from: `source:${l.source ?? UNKNOWN_SOURCE_KEY}`,
      to: id,
      kind: "source_lead",
    });
    edges.push({
      from: id,
      to: `stage:${l.stage}`,
      kind: "lead_stage",
      // In flight only while research or enrichment is actually running.
      active: l.researchStatus === "running" || l.enrichmentStatus === "running",
    });
  }

  // Grade tier. Keys and labels are quoted from the server verbatim.
  if (grades) {
    for (const [key, value] of Object.entries(grades)) {
      if (value <= 0) continue;
      nodes.push({
        id: `grade:${key}`,
        kind: "grade",
        label: gradeLabels[key] ?? key,
        gradeKey: key,
        meta: { addresses: value },
      });
    }
    // Only leads with a proven mailbox may point at the proof tier.
    const proven = leads.filter(l => l.confirmedMailboxes > 0);
    if (grades.confirmed_deliverable && grades.confirmed_deliverable > 0) {
      for (const l of proven) {
        edges.push({ from: `lead:${l.id}`, to: "grade:confirmed_deliverable", kind: "lead_grade" });
      }
    }
  }

  return { nodes, edges };
}

/* ------------------------------------------------------------------ *
 * Evidence Core subsystems
 * ------------------------------------------------------------------ */

export interface SubsystemArgs {
  /** AI config as `settings.getAiConfig` returns it. Undefined while loading. */
  ai?: { provider: string; baseUrl: string; model: string };
  cron: {
    schedules: Array<{ name: string; state: string; detail: string }> | null;
    unavailableReason?: string;
    statement: string;
    degraded: boolean;
  };
  registry: Array<{
    label: string;
    sourceRegister: string;
    available: boolean;
    reason?: string;
  }>;
  hubs: QueueHubInput[];
  smtpEgress: { known: boolean; ok?: boolean; detail?: string };
  /** Null when the deliverability table has never held a row. */
  deliverability: { rowCount: number; withSendGrade: number } | null;
  /** Real sends, from `brain.counts.outreach.sent`. */
  sent: number;
}

/**
 * Five rings, innermost outward: AI, register lookup, queue drains, SMTP
 * egress, webhook.
 *
 * The webhook ring carries `emphasis` because it is the single gate between a
 * send and any address ever earning proof, and its caption is the live cron
 * statement rather than a sentence written here.
 */
export function buildSubsystems(args: SubsystemArgs): SubsystemInput[] {
  const { ai, cron, registry, hubs, smtpEgress, deliverability, sent } = args;

  const unavailable = registry.filter(r => !r.available);
  const registerDetail =
    unavailable.length === 0
      ? `${registry.length} jurisdictions reachable · ${registry.map(r => r.sourceRegister).join(" · ")}`
      : // Name the literal missing key, quoting the adapter's own reason.
        unavailable.map(r => `${r.label}: ${r.reason ?? "unavailable"}`).join(" · ");

  const drains = hubs.filter(h => h.draining).length;
  const queueVolume = hubs.reduce<number | null>((acc, h) => {
    if (h.total === null) return acc;
    return (acc ?? 0) + h.total;
  }, null);

  const webhookStatus: RingStatus = sent === 0 ? "unknown" : cron.degraded ? "degraded" : "live";

  return [
    {
      key: "ai",
      label: "AI engine",
      status: ai ? "live" : "unknown",
      detail: ai
        ? `${ai.provider === "builtin" ? "Manus built-in" : "self-hosted"} · ${ai.model} · per-call fallback is not recorded, so this ring cannot report it`
        : "AI configuration not read yet",
      // Nothing persists a per-model call count, so claiming a volume here
      // would be an invention.
      volume: null,
    },
    {
      key: "register",
      label: "Company register",
      status: unavailable.length === 0 ? "live" : unavailable.length === registry.length ? "offline" : "degraded",
      detail: registerDetail,
      volume: null,
    },
    {
      key: "queues",
      label: "Queue drains",
      // `live` means work is advancing right now, not merely that rows exist.
      status: drains > 0 ? "live" : queueVolume === null ? "unknown" : "degraded",
      detail:
        drains > 0
          ? `${drains} of ${hubs.length} queues advancing`
          : queueVolume === null
            ? "no queue has ever run, so there is nothing to drain"
            : cron.statement,
      volume: queueVolume,
    },
    {
      key: "smtp",
      label: "SMTP egress",
      status: !smtpEgress.known ? "unknown" : smtpEgress.ok ? "live" : "offline",
      detail: smtpEgress.known
        ? (smtpEgress.detail ??
          (smtpEgress.ok ? "port 25 reachable" : "port 25 blocked, so no mailbox can be probed directly"))
        : "port 25 reachability has not been probed",
      volume: null,
    },
    {
      key: "webhook",
      label: "Resend webhook",
      status: webhookStatus,
      detail:
        sent === 0
          ? `No send has occurred, so no webhook event could have fired. ${cron.statement}`
          : cron.statement,
      volume: deliverability ? deliverability.withSendGrade : null,
      emphasis: true,
    },
  ];
}

/* ------------------------------------------------------------------ *
 * Grade slices
 * ------------------------------------------------------------------ */

/**
 * Build donut slices from the histogram.
 *
 * Every key the label map knows is emitted even at zero, because a grade
 * sitting at zero is a finding the legend should carry. `ungraded` is appended
 * last so it reads as the remainder it is.
 */
export function buildGradeSlices(
  grades: Record<string, number> | null,
  gradeLabels: Record<string, string>,
  ungraded?: number | null,
): GradeSliceInput[] {
  if (!grades) return [];
  const slices: GradeSliceInput[] = Object.keys(gradeLabels).map(key => ({
    key,
    label: gradeLabels[key],
    value: grades[key] ?? 0,
  }));
  // A key present in the data but absent from the label map is shown under its
  // raw key rather than dropped, so an unmapped grade cannot hide.
  for (const [key, value] of Object.entries(grades)) {
    if (gradeLabels[key] !== undefined) continue;
    if (key === "ungraded") continue;
    slices.push({ key, label: key, value });
  }
  if (ungraded !== null && ungraded !== undefined && ungraded > 0) {
    slices.push({ key: "ungraded", label: "Ungraded", value: ungraded });
  }
  return slices;
}

/* ------------------------------------------------------------------ *
 * Page subtitle
 * ------------------------------------------------------------------ */

export type SubtitleTone = "neutral" | "warn" | "err";

export interface SubtitlePart {
  text: string;
  tone: SubtitleTone;
}

export interface SubtitleArgs {
  totalLeads: number;
  unscored: number;
  confirmedDeliverable: number | null;
  cronDegraded: boolean;
  /** Number of schedules not in a healthy state. Null when unreadable. */
  schedulesBroken: number | null;
}

/**
 * Bad news first.
 *
 * The order is fixed rather than sorted by magnitude: a reader returning to this
 * screen should find the same fact in the same position, and "which of my
 * problems is numerically largest" is not a useful ranking.
 */
export function subtitleParts(args: SubtitleArgs): SubtitlePart[] {
  const parts: SubtitlePart[] = [];
  if (args.cronDegraded || (args.schedulesBroken !== null && args.schedulesBroken > 0)) {
    parts.push({
      text:
        args.schedulesBroken === null
          ? "cron state unreadable"
          : `${args.schedulesBroken} schedule${args.schedulesBroken === 1 ? "" : "s"} not running`,
      tone: "err",
    });
  } else {
    /**
     * The scheduling fact is stated unconditionally, per §8: the reader must be
     * able to answer "do queues advance while I am away?" from the subtitle
     * alone. Saying nothing when healthy would make silence mean two different
     * things — cron fine, or cron never checked — which is exactly the ambiguity
     * this screen exists to remove.
     */
    parts.push({ text: "queues advance on a schedule", tone: "neutral" });
  }
  if (args.confirmedDeliverable === null) {
    parts.push({ text: "no address assessed", tone: "err" });
  } else if (args.confirmedDeliverable === 0) {
    parts.push({ text: "0 confirmed_deliverable", tone: "err" });
  } else {
    parts.push({ text: `${args.confirmedDeliverable.toLocaleString()} confirmed_deliverable`, tone: "neutral" });
  }
  if (args.unscored > 0) {
    parts.push({ text: `${args.unscored.toLocaleString()} unscored`, tone: "warn" });
  }
  parts.push({
    text: `${args.totalLeads.toLocaleString()} lead${args.totalLeads === 1 ? "" : "s"}`,
    tone: "neutral",
  });
  return parts;
}

/* ------------------------------------------------------------------ *
 * Missing metrics
 * ------------------------------------------------------------------ */

export interface MissingMetric {
  label: string;
  /** Where the number would come from, named so the gap is actionable. */
  source: string;
  /** Why it is absent right now. */
  reason: string;
}

export interface MissingMetricsArgs {
  probeRan: boolean;
  deliverabilityRows: number | null;
  sent: number;
  cronSchedules: Array<{ name: string; state: string }> | null;
  registry: Array<{ label: string; available: boolean; reason?: string }>;
}

/**
 * The metrics this screen would show if the underlying subsystem had ever run.
 *
 * Giving absences their own panel is deliberate: hiding a metric because it has
 * no data makes the screen look complete when it is not.
 */
export function missingMetrics(args: MissingMetricsArgs): MissingMetric[] {
  const out: MissingMetric[] = [];
  if (!args.probeRan) {
    out.push({
      label: "Mailbox probe outcomes",
      source: "verifyEmailDeep",
      reason: "no probe outcome is persisted, so pass, reject and inconclusive are all unknown",
    });
  }
  if (args.deliverabilityRows === null || args.deliverabilityRows === 0) {
    out.push({
      label: "Grade distribution",
      source: "email_deliverability",
      reason:
        args.deliverabilityRows === null
          ? "database unreachable, so no grade can be read"
          : "no address has been assessed or sent to yet",
    });
  }
  if (args.sent === 0) {
    out.push({
      label: "Bounce and complaint rate",
      source: "Resend webhook",
      reason:
        "Set RESEND_WEBHOOK_SECRET in the environment. Without it /api/webhooks/resend cannot verify events, so no address can reach confirmed_deliverable.",
    });
  }
  if (args.cronSchedules === null) {
    out.push({
      label: "Schedule freshness",
      source: "Heartbeat scheduler",
      reason: "schedule state could not be read, so last and next execution are unknown",
    });
  }
  for (const r of args.registry) {
    if (r.available) continue;
    out.push({
      label: `${r.label} register lookups`,
      source: r.label,
      reason: r.reason ?? "adapter reported itself unavailable without naming a reason",
    });
  }
  return out;
}
