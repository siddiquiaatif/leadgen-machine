/**
 * funnelModel.ts — pure extraction-pipeline funnel model for LeadLine.
 *
 * Every function here is deterministic and side-effect-free. Nothing imports
 * React. This file is the single source of truth for:
 *   - How a Lead row maps to a FunnelJourney (hub, segment, decay, likelihood)
 *   - How journeys are laid out on the Flow canvas (funnelSpaceModel)
 *   - How journeys are laid out on the Radial canvas (funnelRadialModel)
 *   - Attention queues (pushNow / saveNow)
 *   - Summary counts (funnelSummary)
 *
 * The extraction pipeline has exactly 5 hubs:
 *   0  Imported      — lead exists, research not yet done
 *   1  Researched    — researchStatus=done, enrichment not yet done
 *   2  Contacts Found — enrichmentStatus=done, verified not yet done
 *   3  Verified      — verifiedExtractStatus=done, not hot
 *   4  Hot Lead      — verifiedExtractStatus=done AND scoreLabel=hot
 */

// ─── Types ───────────────────────────────────────────────────────────────────

export type Relationship = "hot" | "warm" | "cold";
export type AcquisitionSegment = 0 | 1 | 2 | 3 | 4 | 5;

/** The raw shape we need from a Lead row — minimal surface. */
export interface JourneyLead {
  id: number;
  companyName: string;
  source: "web_search" | "csv_import" | "manual" | "places";
  sourceDetail: string | null;
  researchStatus: "pending" | "researching" | "done" | "failed";
  enrichmentStatus: "none" | "enriching" | "done" | "failed";
  verifiedExtractStatus: "none" | "extracting" | "done" | "failed";
  scoreLabel: "hot" | "warm" | "cold" | null;
  scoreValue: number | null;
  createdAt: Date | string | number;
  researchStartedAt: Date | string | number | null;
  enrichmentStartedAt: Date | string | number | null;
  verifiedExtractAt: Date | string | number | null;
  updatedAt: Date | string | number;
}

/** A synthesised journey node — what the canvas renders. */
export interface FunnelJourney {
  id: number;
  label: string;
  hub: 0 | 1 | 2 | 3 | 4;
  segment: AcquisitionSegment;
  relationship: Relationship;
  likelihood: number;         // 0-100
  lastTouchMs: number;        // UTC epoch ms of most recent stage entry
  createdAtMs: number;        // UTC epoch ms of lead creation
  decayFactor: number;        // 0=fresh … 1=fully decayed
  stalled: boolean;           // true when quiet > STALL_DAYS
  touches: TouchRecord[];
  /** Raw pipeline step statuses — used by the canvas to draw per-node progress arcs. */
  enrichmentStatus: "none" | "enriching" | "done" | "failed";
  verifiedExtractStatus: "none" | "extracting" | "done" | "failed";
  /** Score fields — used by hover tooltips. */
  scoreLabel: "hot" | "warm" | "cold" | null;
  scoreValue: number | null;
}

export interface TouchRecord {
  stage: "imported" | "researched" | "contacts_found" | "verified" | "hot";
  atMs: number;
}

/** Per-hub summary counts. */
export interface FunnelSummary {
  hubs: HubSummary[];
  total: number;
  converted: number;          // reached hub 4 (Hot)
  conversionRate: number;     // 0-1
}

export interface HubSummary {
  hub: number;
  label: string;
  reached: number;            // count of leads at or past this hub
  current: number;            // count of leads currently in this hub
}

// ─── Layout types ────────────────────────────────────────────────────────────

export interface FlowNode {
  journey: FunnelJourney;
  x: number;
  y: number;
  r: number;
  color: string;
  opacity: number;
}

export interface RadialNode {
  journey: FunnelJourney;
  x: number;
  y: number;
  r: number;
  color: string;
  opacity: number;
}

// ─── Constants ───────────────────────────────────────────────────────────────

export const HUB_LABELS = ["Imported", "Researched", "Contacts Found", "Verified", "Hot Lead"] as const;

/** Days of silence before a node is considered stalled (runs red halo). */
export const STALL_DAYS = 7;
/** Days of silence before a node starts fading off the canvas. */
export const DECAY_FADE_START = 21;
/** Days of silence before a node is fully invisible (archived). */
export const DECAY_DAYS = 90;

/** Attention queue caps. */
export const ATTENTION_CAP = 4;
/** Minimum likelihood to appear in "Push Now" queue. */
export const PUSH_LIKELIHOOD = 70;

// Flow canvas geometry
export const FLOW_W = 1100;
export const FLOW_H = 460;
export const FLOW_CY = 216;
export const HUB_X0 = 100;
export const HUB_GAP = 225;
export const HUB_RADII = [24, 24, 24, 24, 34] as const;

// Radial canvas geometry
export const RADIAL_W = 1100;
export const RADIAL_H = 680;
export const RADIAL_CX = 550;
export const RADIAL_CY = 340;
/** Ring radii per hub (hub 4 = innermost core). */
export const RING = [288, 228, 170, 114, 48] as const;

/** Golden angle in radians — used for orbit spread. */
export const GOLDEN = 2.399963;

// Animation timing (ms)
export const ENTER_DELAY = 500;
export const HOP_MS = 950;
export const DWELL_MS = 420;
export const PULSE_COUNT = 9;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function toMs(v: Date | string | number | null | undefined): number {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  return new Date(v).getTime();
}

/** Deterministic pseudo-random from a seed integer. */
export function rnd(seed: number): number {
  const x = Math.sin(seed + 1) * 43758.5453123;
  return x - Math.floor(x);
}

/** Smooth-step interpolation. */
export function smoothK(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/** Decay factor: 0 = fresh, 1 = fully decayed. */
export function decayFactor(lastTouchMs: number, nowMs: number): number {
  const silentDays = (nowMs - lastTouchMs) / 86_400_000;
  if (silentDays <= DECAY_FADE_START) return 0;
  return smoothK((silentDays - DECAY_FADE_START) / (DECAY_DAYS - DECAY_FADE_START));
}

/** Lerp a colour between two CSS variable strings based on t (0=a, 1=b). */
export function decayedColor(relationship: Relationship, decay: number): string {
  if (decay > 0.8) return "var(--text-3)";
  switch (relationship) {
    case "hot":  return "var(--funnel-hot)";
    case "warm": return "var(--funnel-warm)";
    default:     return "var(--funnel-cold)";
  }
}

/** Node visual radius from likelihood. */
export function nodeRadius(likelihood: number): number {
  return 2.5 + (Math.max(0, Math.min(100, likelihood)) / 100) * 3;
}

// ─── Acquisition segment classifier ──────────────────────────────────────────

const DIRECTORY_PATTERNS: [RegExp, AcquisitionSegment][] = [
  [/indiamart|justdial|tradeindia|sulekha|exportersindia/i, 4],
  [/linkedin/i, 1],
];

export function acquisitionFor(lead: Pick<JourneyLead, "source" | "sourceDetail">): AcquisitionSegment {
  if (lead.source === "places")     return 0;
  if (lead.source === "web_search") return 1;
  if (lead.source === "csv_import") return 2;
  if (lead.source === "manual") {
    const detail = lead.sourceDetail ?? "";
    for (const [pat, seg] of DIRECTORY_PATTERNS) {
      if (pat.test(detail)) return seg;
    }
    return 3;
  }
  return 5;
}

// ─── Hub classifier ───────────────────────────────────────────────────────────

export function hubFor(lead: Pick<JourneyLead, "researchStatus" | "enrichmentStatus" | "verifiedExtractStatus" | "scoreLabel">): 0 | 1 | 2 | 3 | 4 {
  if (lead.verifiedExtractStatus === "done") {
    return lead.scoreLabel === "hot" ? 4 : 3;
  }
  if (lead.enrichmentStatus === "done") return 2;
  if (lead.researchStatus === "done")   return 1;
  return 0;
}

// ─── Touch synthesis ──────────────────────────────────────────────────────────

export function synthesizeTouches(lead: JourneyLead): TouchRecord[] {
  const touches: TouchRecord[] = [];
  touches.push({ stage: "imported", atMs: toMs(lead.createdAt) });
  if (lead.researchStatus === "done") {
    touches.push({ stage: "researched", atMs: toMs(lead.researchStartedAt) || toMs(lead.updatedAt) });
  }
  if (lead.enrichmentStatus === "done") {
    touches.push({ stage: "contacts_found", atMs: toMs(lead.enrichmentStartedAt) || toMs(lead.updatedAt) });
  }
  if (lead.verifiedExtractStatus === "done") {
    touches.push({ stage: lead.scoreLabel === "hot" ? "hot" : "verified", atMs: toMs(lead.verifiedExtractAt) || toMs(lead.updatedAt) });
  }
  return touches;
}

// ─── Journey builder ──────────────────────────────────────────────────────────

export function buildJourney(lead: JourneyLead, nowMs: number): FunnelJourney {
  const touches = synthesizeTouches(lead);
  const lastTouchMs = touches.length > 0 ? Math.max(...touches.map(t => t.atMs)) : toMs(lead.createdAt);
  const silentDays = (nowMs - lastTouchMs) / 86_400_000;
  const decay = decayFactor(lastTouchMs, nowMs);
  const likelihood = Math.max(20, lead.scoreValue ?? 20);
  const relationship: Relationship = lead.scoreLabel === "hot" ? "hot" : lead.scoreLabel === "warm" ? "warm" : "cold";

  return {
    id: lead.id,
    label: lead.companyName,
    hub: hubFor(lead),
    segment: acquisitionFor(lead),
    relationship,
    likelihood,
    lastTouchMs,
    createdAtMs: toMs(lead.createdAt),
    decayFactor: decay,
    stalled: silentDays > STALL_DAYS,
    touches,
    enrichmentStatus: lead.enrichmentStatus,
    verifiedExtractStatus: lead.verifiedExtractStatus,
    scoreLabel: lead.scoreLabel ?? null,
    scoreValue: lead.scoreValue ?? null,
  };
}

export function buildJourneys(leads: JourneyLead[], nowMs = Date.now()): FunnelJourney[] {
  return leads.map(l => buildJourney(l, nowMs));
}

// ─── Summary ──────────────────────────────────────────────────────────────────

export function funnelSummary(journeys: FunnelJourney[]): FunnelSummary {
  const hubs: HubSummary[] = HUB_LABELS.map((label, hub) => ({
    hub,
    label,
    reached: journeys.filter(j => j.hub >= hub).length,
    current: journeys.filter(j => j.hub === hub).length,
  }));
  const converted = journeys.filter(j => j.hub === 4).length;
  return {
    hubs,
    total: journeys.length,
    converted,
    conversionRate: journeys.length > 0 ? converted / journeys.length : 0,
  };
}

// ─── Attention queues ─────────────────────────────────────────────────────────

/** Top-N leads that should be pushed now: high likelihood, not yet verified. */
export function pushNow(journeys: FunnelJourney[], cap = ATTENTION_CAP): FunnelJourney[] {
  return journeys
    .filter(j => j.hub < 4 && j.likelihood >= PUSH_LIKELIHOOD && !j.stalled)
    .sort((a, b) => b.likelihood - a.likelihood)
    .slice(0, cap);
}

/** Top-N leads that should be saved: stalled or decaying but not yet archived. */
export function saveNow(journeys: FunnelJourney[], cap = ATTENTION_CAP): FunnelJourney[] {
  return journeys
    .filter(j => j.stalled && j.decayFactor < 1 && j.relationship !== "hot")
    .sort((a, b) => b.lastTouchMs - a.lastTouchMs)
    .slice(0, cap);
}

/** Journeys that are fully decayed (archived). */
export function archivedJourneys(journeys: FunnelJourney[]): FunnelJourney[] {
  return journeys.filter(j => j.decayFactor >= 1);
}

/** Active (non-archived) journeys. */
export function activeJourneys(journeys: FunnelJourney[]): FunnelJourney[] {
  return journeys.filter(j => j.decayFactor < 1);
}

// ─── Flow canvas layout ───────────────────────────────────────────────────────

export function hubX(hub: number): number {
  return HUB_X0 + hub * HUB_GAP;
}

/**
 * Orbit spread: distribute nodes around a hub using the golden angle so they
 * never overlap even as the count grows. Returns (dx, dy) offsets from hub centre.
 */
export function orbitSpread(index: number, total: number, hubRadius: number): { dx: number; dy: number } {
  if (total === 1) return { dx: 0, dy: 0 };
  const angle = index * GOLDEN;
  // Radius grows with index so later nodes orbit further out
  const r = hubRadius + 8 + (index % 7) * 6;
  return { dx: Math.cos(angle) * r, dy: Math.sin(angle) * r };
}

export function funnelSpaceModel(journeys: FunnelJourney[], nowMs = Date.now()): FlowNode[] {
  // Group by hub
  const byHub = new Map<number, FunnelJourney[]>();
  for (const j of journeys) {
    if (!byHub.has(j.hub)) byHub.set(j.hub, []);
    byHub.get(j.hub)!.push(j);
  }

  const nodes: FlowNode[] = [];
  for (const [hub, group] of Array.from(byHub.entries())) {
    const cx = hubX(hub);
    const hubR = HUB_RADII[hub] ?? 24;
    group.forEach((j: FunnelJourney, i: number) => {
      const { dx, dy } = orbitSpread(i, group.length, hubR);
      const opacity = Math.max(0.12, 1 - j.decayFactor * 0.88);
      nodes.push({
        journey: j,
        x: cx + dx,
        y: FLOW_CY + dy,
        r: nodeRadius(j.likelihood),
        color: decayedColor(j.relationship, j.decayFactor),
        opacity,
      });
    });
  }
  return nodes;
}

// ─── Radial canvas layout ─────────────────────────────────────────────────────

export function funnelRadialModel(journeys: FunnelJourney[], nowMs = Date.now()): RadialNode[] {
  const byHubR = new Map<number, FunnelJourney[]>();
  for (const j of journeys) {
    if (!byHubR.has(j.hub)) byHubR.set(j.hub, []);
    byHubR.get(j.hub)!.push(j);
  }

  const nodes: RadialNode[] = [];
  for (const [hub, group] of Array.from(byHubR.entries())) {
    const ringR = RING[hub] ?? RING[0];
    group.forEach((j: FunnelJourney, _i: number) => {
      // Distribute within the ring using golden angle, seeded by id for stability
      const angle = (j.id * GOLDEN) % (2 * Math.PI);
      // Slight radial jitter so nodes don't stack on the ring line
      const jitter = (rnd(j.id * 7) - 0.5) * 18;
      const r = ringR + jitter;
      const opacity = Math.max(0.12, 1 - j.decayFactor * 0.88);
      nodes.push({
        journey: j,
        x: RADIAL_CX + Math.cos(angle) * r,
        y: RADIAL_CY + Math.sin(angle) * r,
        r: nodeRadius(j.likelihood),
        color: decayedColor(j.relationship, j.decayFactor),
        opacity,
      });
    });
  }
  return nodes;
}

// ─── Segment colours (for Radial wedges) ─────────────────────────────────────

export const SEGMENT_COLORS = [
  "var(--funnel-s0)",
  "var(--funnel-s1)",
  "var(--funnel-s2)",
  "var(--funnel-s3)",
  "var(--funnel-s4)",
  "var(--funnel-s5)",
] as const;

export const SEGMENT_LABELS = [
  "Google Verified",
  "AI Discovery",
  "CSV Import",
  "Manual",
  "Directory",
  "Unknown",
] as const;
