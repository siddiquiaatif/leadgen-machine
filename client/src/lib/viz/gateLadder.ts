/**
 * Gate Ladder geometry.
 *
 * The ladder is the most load-bearing element on the Brain screen, so the
 * arithmetic lives here, DOM-free and unit-tested, rather than inside JSX where
 * a refactor could quietly change what a bar means.
 *
 * Two invariants this module exists to protect:
 *
 * 1. A rung that never executed is NOT a rung that refused everybody. The first
 *    yields `null` widths and `state: "not_run"`; the second yields a full-width
 *    refusal band. Collapsing them is the single most misleading thing this
 *    screen could do, because "we never tried" and "we tried and everything
 *    died" call for opposite actions.
 * 2. Width is share-of-entered, never share-of-the-largest-rung. Normalising to
 *    the widest rung would make a late gate that processed 3 addresses look as
 *    significant as the acquisition gate that processed 3,000.
 */
import { r2 } from "./seed";

/** Mirrors `MaybeCount` on the server: `null` means never measured. */
export type MaybeCount = number | null;

export type Provenance = "measured" | "derived" | "estimate" | "unknown";

/** One outcome branch of a gate, as delivered by the server. */
export interface LadderOutcomeInput {
  key: string;
  label: string;
  count: MaybeCount;
  reason?: string;
  tone: "survivor" | "refused" | "neutral" | "proven";
}

/** One rung as delivered by `leadgen.analytics.brain.counts`. */
export interface LadderRungInput {
  key: string;
  label: string;
  entered: MaybeCount;
  survived: MaybeCount;
  refused: MaybeCount;
  chokepoint: boolean;
  terminal?: boolean;
  outcomes: LadderOutcomeInput[];
  note?: string;
  provenance: Provenance;
}

/**
 * What a rung is doing, which decides its visual treatment.
 *
 * `not_run` is deliberately distinct from `empty`: the former never received
 * input, the latter received input and passed nobody.
 */
export type RungState = "not_run" | "empty" | "partial" | "clean" | "wiped";

export interface LadderOutcomeSegment extends LadderOutcomeInput {
  /** Share of the rung's refusals/outcomes, 0..1. Null when count is null. */
  share: number | null;
  /** Percentage width for the stacked bar. Null when count is null. */
  widthPct: number | null;
}

export interface LadderRung extends LadderRungInput {
  state: RungState;
  /**
   * Width of the whole rung relative to the ladder's entry cohort, 0..100.
   * Null when the rung never ran, so the renderer draws a hatched slot instead
   * of a zero-width sliver that looks like a rendering bug.
   */
  widthPct: number | null;
  /** Survivor sub-band as a share of this rung's own entry, 0..100. */
  survivedPct: number | null;
  /** Refusal sub-band as a share of this rung's own entry, 0..100. */
  refusedPct: number | null;
  /** Survivors as a share of the ladder's first rung, for the drop-off read. */
  ofFirstPct: number | null;
  /**
   * True when this rung passed MORE than entered it. That is arithmetically
   * possible here because the address-level rungs count addresses while the
   * lead-level rungs count leads, and it must be surfaced rather than clamped.
   */
  anomalous: boolean;
  /** Refusal branches only, sized against the refusal total. */
  refusalSegments: LadderOutcomeSegment[];
  /** Every branch, sized against the outcome total, for the detail read. */
  segments: LadderOutcomeSegment[];
  /** Index in the ladder, so renderers need no enumerate(). */
  index: number;
}

export interface LadderGeometry {
  rungs: LadderRung[];
  /** Entry cohort of the first rung — the denominator every width uses. */
  cohort: number | null;
  /** Survivors of the last rung that actually executed. */
  survived: number | null;
  /** How many rungs have never executed. */
  neverRan: number;
  /** True when no rung has ever executed, so the ladder is entirely unbuilt. */
  empty: boolean;
  /** Rungs flagged `chokepoint`, in ladder order. */
  chokepoints: string[];
  /**
   * The single rung permitted an `--ok` fill. Null when no terminal rung has
   * earned it yet, which keeps green off the screen until proof exists.
   */
  terminalKey: string | null;
}

/** Share as a percent, rounded to 2dp, guarding a zero denominator. */
function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return r2((part / whole) * 100);
}

/**
 * Classify a rung from its own three numbers.
 *
 * Ordering matters: `not_run` is checked before anything numeric, so a rung with
 * a null entry can never be described by its (also null) survivor count.
 */
export function rungState(rung: {
  entered: MaybeCount;
  survived: MaybeCount;
  refused: MaybeCount;
}): RungState {
  if (rung.entered === null) return "not_run";
  if (rung.entered === 0) return "empty";
  const survived = rung.survived ?? 0;
  const refused = rung.refused ?? 0;
  if (survived === 0 && refused > 0) return "wiped";
  if (refused === 0 && survived > 0) return "clean";
  return "partial";
}

/**
 * Size the outcome branches of a rung.
 *
 * Branches whose count is null keep a null share rather than a zero one: an
 * unmeasured branch must not silently claim 0% of the refusals, because that
 * reads as "this never happens" when the truth is "we do not record it".
 */
function sizeSegments(outcomes: LadderOutcomeInput[]): LadderOutcomeSegment[] {
  const known = outcomes.filter(o => o.count !== null);
  const total = known.reduce((a, o) => a + (o.count ?? 0), 0);
  return outcomes.map(o => {
    if (o.count === null) return { ...o, share: null, widthPct: null };
    return {
      ...o,
      share: total > 0 ? r2(o.count / total) : 0,
      widthPct: pct(o.count, total),
    };
  });
}

/**
 * Build ladder geometry from the server's rungs.
 *
 * The caller passes rungs already in pipeline order; this function never
 * reorders them, because pipeline order is semantic and sorting by size would
 * destroy the causal reading that makes the ladder worth drawing.
 */
export function gateLadder(input: LadderRungInput[]): LadderGeometry {
  if (input.length === 0) {
    return {
      rungs: [],
      cohort: null,
      survived: null,
      neverRan: 0,
      empty: true,
      chokepoints: [],
      terminalKey: null,
    };
  }

  // The denominator is the first rung that actually ran, not literally rungs[0]:
  // if acquisition itself has never run there is no cohort to speak of.
  const executed = input.filter(r => r.entered !== null);
  const cohort = executed.length > 0 ? (executed[0].entered as number) : null;
  const last = executed.length > 0 ? executed[executed.length - 1] : null;

  const rungs: LadderRung[] = input.map((r, index) => {
    const state = rungState(r);
    const entered = r.entered;
    const survived = r.survived;
    const refused = r.refused;
    const segments = sizeSegments(r.outcomes);

    return {
      ...r,
      index,
      state,
      widthPct: entered === null || cohort === null ? null : pct(entered, cohort),
      survivedPct: entered === null || entered === 0 ? null : pct(survived ?? 0, entered),
      refusedPct: entered === null || entered === 0 ? null : pct(refused ?? 0, entered),
      ofFirstPct: survived === null || cohort === null ? null : pct(survived, cohort),
      anomalous: entered !== null && survived !== null && survived > entered,
      segments,
      refusalSegments: segments.filter(s => s.tone === "refused"),
    };
  });

  return {
    rungs,
    cohort,
    survived: last ? last.survived : null,
    neverRan: rungs.filter(r => r.state === "not_run").length,
    empty: executed.length === 0,
    chokepoints: rungs.filter(r => r.chokepoint).map(r => r.key),
    // A terminal rung only earns green once it has actually proven something.
    terminalKey: rungs.find(r => r.terminal && (r.survived ?? 0) > 0)?.key ?? null,
  };
}
