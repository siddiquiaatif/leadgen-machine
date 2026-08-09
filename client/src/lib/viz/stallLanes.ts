/**
 * Stall Lanes geometry — vertical position encodes time since last activity.
 *
 * Gravity is the whole idea: a lead sinks as it goes quiet, so a glance at the
 * lane bottom finds the most neglected work without reading a single number.
 *
 * Two deliberate choices. Gravity saturates at a ceiling (21 days by default)
 * because otherwise one year-old lead compresses everything else into the top
 * few pixels. And horizontal placement is seeded from the lead id, never random,
 * so a re-render does not reshuffle the lane and imply the data changed.
 */
import { r2, seededRandom } from "./seed";

const DAY_MS = 86_400_000;

/** Past this many days quiet, a lead is drawn in `--err`. */
export const ALARM_DAYS = 21;
const WARN_DAYS = 7;

export type StallTone = "fresh" | "warn" | "alarm";

export interface StallLeadInput {
  id: number;
  companyName: string;
  scoreValue: number | null;
  scoreLabel: "hot" | "warm" | "cold" | null;
  updatedAt: number;
}

export interface StallLaneInput {
  key: string;
  label: string;
  /** Why this lane is a real failure mode. */
  note: string;
  leads: StallLeadInput[];
  /** Null when no lead ever met the lane's precondition. */
  eligible: number | null;
}

export interface StallDot extends StallLeadInput {
  x: number;
  y: number;
  radius: number;
  /** 0 fresh at the top, 1 fully sunk. */
  gravity: number;
  tone: StallTone;
  /** Whole days since `updatedAt`, for the label. */
  days: number;
}

export interface StallLane extends StallLaneInput {
  dots: StallDot[];
  /** True when the precondition was met and nobody is stuck — reads `quiet`. */
  quiet: boolean;
  /**
   * True when no lead ever met the precondition. Distinct from `quiet`: this
   * lane cannot report anything yet, rather than reporting nothing is wrong.
   */
  inapplicable: boolean;
  /** Deepest gravity in the lane, so lanes can be ordered by severity. */
  worst: number | null;
  index: number;
}

export interface StallLanesGeometry {
  lanes: StallLane[];
  laneWidth: number;
  laneHeight: number;
  /** True when every lane is empty or inapplicable. */
  empty: boolean;
  /** The legend text, which states the encoding it uses. */
  legend: string;
}

const MIN_R = 3.5;
const MAX_R = 9;

/**
 * Vertical fraction for a lead: 0 is fresh at the top, 1 is fully sunk.
 *
 * Kept as a fraction rather than pixels so the caller owns lane height.
 */
export function gravity(now: number, updatedAt: number, ceilingDays = ALARM_DAYS): number {
  const days = (now - updatedAt) / DAY_MS;
  if (!Number.isFinite(days) || days <= 0) return 0;
  return r2(Math.min(days / ceilingDays, 1));
}

export function toneFor(now: number, updatedAt: number): StallTone {
  const days = (now - updatedAt) / DAY_MS;
  if (days >= ALARM_DAYS) return "alarm";
  if (days >= WARN_DAYS) return "warn";
  return "fresh";
}

/** Dot radius from score, falling back to the minimum when unscored. */
export function dotRadius(scoreValue: number | null): number {
  if (scoreValue === null || !Number.isFinite(scoreValue)) return MIN_R;
  const clamped = Math.max(0, Math.min(100, scoreValue));
  return r2(MIN_R + (clamped / 100) * (MAX_R - MIN_R));
}

export function stallLanes(
  input: StallLaneInput[],
  now: number,
  laneWidth = 210,
  laneHeight = 260,
): StallLanesGeometry {
  const lanes: StallLane[] = input.map((lane, index) => {
    const dots: StallDot[] = lane.leads.map(l => {
      const g = gravity(now, l.updatedAt);
      const rng = seededRandom(`stall-${lane.key}-${l.id}`);
      const radius = dotRadius(l.scoreValue);
      // Inset by the radius so no dot is clipped by the lane edge.
      const inset = radius + 6;
      return {
        ...l,
        radius,
        gravity: g,
        tone: toneFor(now, l.updatedAt),
        days: Math.max(0, Math.floor((now - l.updatedAt) / DAY_MS)),
        x: r2(inset + rng() * Math.max(1, laneWidth - inset * 2)),
        y: r2(inset + g * Math.max(1, laneHeight - inset * 2)),
      };
    });

    return {
      ...lane,
      index,
      dots,
      quiet: lane.eligible !== null && dots.length === 0,
      inapplicable: lane.eligible === null,
      worst: dots.length ? Math.max(...dots.map(d => d.gravity)) : null,
    };
  });

  return {
    lanes,
    laneWidth,
    laneHeight,
    empty: lanes.every(l => l.dots.length === 0),
    legend: `sinks with time since updatedAt \u00b7 size = scoreValue \u00b7 red after ${ALARM_DAYS}d quiet`,
  };
}

