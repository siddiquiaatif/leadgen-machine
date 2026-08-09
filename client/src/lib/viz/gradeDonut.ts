/**
 * Grade Donut geometry.
 *
 * Wraps the existing `donut()` primitive with the grade-specific policy the
 * spec requires: ungraded addresses are a slice in their own right, the ring is
 * capped at six slices with an honest `Other`, and slice colours ride the
 * `--ramp-*` tokens so the same DOM renders greyscale on the default theme and
 * polychrome on the light one.
 */
import { donut, type DonutGeometry } from "./donut";

/** The five real grades plus the synthetic ungraded bucket. */
export type GradeKey =
  | "confirmed_deliverable"
  | "plausible"
  | "risky"
  | "confirmed_invalid"
  | "bounced"
  | "ungraded";

export interface GradeSliceInput {
  key: string;
  /** Exact label from `deliverability.gradeLabels` — never a shorthand. */
  label: string;
  value: number;
}

export interface GradeSlice extends GradeSliceInput {
  path: string;
  share: number;
  /** Percent with one decimal, for the legend column. */
  percent: number;
  /** Which `--ramp-N` token paints this slice. */
  rampIndex: number;
  /** True for the folded remainder slice. */
  isOther?: boolean;
  /** Which grades were folded in, so `Other` can state its own contents. */
  folded?: string[];
}

export interface GradeDonutGeometry {
  slices: GradeSlice[];
  /** Legend rows, including zero-valued grades the ring cannot draw. */
  legend: Array<GradeSliceInput & { percent: number; rampIndex: number; drawn: boolean }>;
  geometry: DonutGeometry;
  total: number;
  /** True when nothing has been graded at all. */
  empty: boolean;
  /** Sum actually represented, which must equal `total`. */
  accounted: number;
}

/** Maximum slices on the ring before folding; the sixth is `Other`. */
export const MAX_SLICES = 6;

/**
 * Fixed ramp assignment per grade.
 *
 * Hard-coding the index rather than using position means a grade keeps its
 * colour when another grade drops to zero and leaves the ring — otherwise every
 * slice would change hue whenever the distribution shifted, implying a change
 * of meaning where none occurred.
 */
const RAMP_BY_KEY: Record<string, number> = {
  confirmed_deliverable: 4,
  plausible: 1,
  risky: 2,
  confirmed_invalid: 5,
  bounced: 0,
  ungraded: 3,
};

export function rampFor(key: string, fallbackIndex: number): number {
  return RAMP_BY_KEY[key] ?? fallbackIndex % 7;
}

export function gradeDonut(
  input: GradeSliceInput[],
  size = 160,
  thickness = 18,
): GradeDonutGeometry {
  const total = input.reduce((s, d) => s + d.value, 0);

  // Fold beyond the cap, keeping the largest slices, so `Other` is genuinely a
  // remainder rather than an arbitrary alphabetical tail.
  const sorted = [...input].sort((a, b) => b.value - a.value);
  let working: GradeSliceInput[] = sorted;
  let folded: string[] = [];
  if (sorted.length > MAX_SLICES) {
    const kept = sorted.slice(0, MAX_SLICES - 1);
    const rest = sorted.slice(MAX_SLICES - 1);
    folded = rest.map(r => r.label);
    working = [
      ...kept,
      {
        key: "other",
        label: "Other",
        value: rest.reduce((s, d) => s + d.value, 0),
      },
    ];
  }

  const geometry = donut(
    working.map(w => ({ label: w.label, value: w.value })),
    size,
    thickness,
  );

  const pctOf = (v: number) => (total > 0 ? Math.round((v / total) * 1000) / 10 : 0);

  // `donut()` drops zero-valued rows from the ring, so match arcs back by label
  // rather than by index.
  const slices: GradeSlice[] = working
    .map((w, i) => {
      const arc = geometry.arcs.find(a => a.label === w.label);
      if (!arc) return null;
      const slice: GradeSlice = {
        ...w,
        path: arc.path,
        share: arc.share,
        percent: pctOf(w.value),
        rampIndex: rampFor(w.key, i),
        ...(w.key === "other" ? { isOther: true, folded } : {}),
      };
      return slice;
    })
    .filter((s): s is GradeSlice => s !== null);

  return {
    slices,
    // The legend keeps every row, including the zeroes the ring cannot show, so
    // a grade at zero is visibly at zero rather than simply missing.
    legend: working.map((w, i) => ({
      ...w,
      percent: pctOf(w.value),
      rampIndex: rampFor(w.key, i),
      drawn: w.value > 0,
    })),
    geometry,
    total,
    empty: total <= 0,
    accounted: working.reduce((s, d) => s + d.value, 0),
  };
}
