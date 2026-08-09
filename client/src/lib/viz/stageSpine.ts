/**
 * Funnel/stage-spine geometry.
 *
 * The honest-funnel problem: a funnel drawn as smoothly tapering bars implies
 * each stage is a strict subset of the previous one. When a later stage has MORE
 * entries than an earlier one (back-fill, manual moves, re-entry) that implication
 * is false. So each node reports `conversion` as null where it cannot be computed
 * and flags `anomalous` when the count rises, letting the UI say so instead of
 * drawing a widening funnel.
 */
import { r2 } from "./seed";

export interface StageDatum {
  key: string;
  label: string;
  value: number;
}

export interface StageNode extends StageDatum {
  /** Share of the first stage, 0..1. Null when the first stage is 0. */
  ofFirst: number | null;
  /** Share of the immediately previous stage, 0..1. Null for the first stage
   *  or when the previous stage is 0 (division by zero is not "0%"). */
  conversion: number | null;
  /** Absolute drop from the previous stage. Negative means growth. */
  drop: number | null;
  /** True when this stage exceeds its predecessor. */
  anomalous: boolean;
  /** Bar width fraction relative to the largest stage, 0..1. */
  width: number;
}

export interface StageSpineGeometry {
  nodes: StageNode[];
  first: number;
  last: number;
  max: number;
  /** End-to-end conversion, or null when the first stage is 0. */
  endToEnd: number | null;
  /** True when no stage has any entries. */
  empty: boolean;
  /** True when any stage exceeds its predecessor. */
  hasAnomaly: boolean;
}

export function stageSpine(stages: StageDatum[]): StageSpineGeometry {
  if (stages.length === 0) {
    return { nodes: [], first: 0, last: 0, max: 0, endToEnd: null, empty: true, hasAnomaly: false };
  }
  const first = stages[0].value;
  const last = stages[stages.length - 1].value;
  const max = Math.max(...stages.map(s => s.value));

  const nodes = stages.map((s, i) => {
    const prev = i > 0 ? stages[i - 1].value : null;
    return {
      ...s,
      ofFirst: first > 0 ? r2(s.value / first) : null,
      conversion: prev !== null && prev > 0 ? r2(s.value / prev) : null,
      drop: prev !== null ? prev - s.value : null,
      anomalous: prev !== null && s.value > prev,
      width: max > 0 ? r2(s.value / max) : 0,
    };
  });

  return {
    nodes,
    first,
    last,
    max,
    endToEnd: first > 0 ? r2(last / first) : null,
    empty: max === 0,
    hasAnomaly: nodes.some(n => n.anomalous),
  };
}

