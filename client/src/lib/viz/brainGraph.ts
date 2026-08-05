/**
 * Pipeline Graph layout — concentric rings ordered by tier.
 *
 * Entirely DOM-free so it can be unit-tested and, if this screen is ever server
 * rendered, produce byte-identical output on both sides. That is also why every
 * coordinate is rounded to 2dp before it leaves this module: float
 * stringification differs between engines and would otherwise cause hydration
 * mismatches on hundreds of nodes.
 *
 * All jitter is seeded from an FNV-1a hash of the node id. `Math.random()` would
 * reshuffle the graph on every render, which reads as new data arriving when
 * nothing has changed.
 */
import { r2, seededRandom } from "./seed";

export type NodeKind = "product" | "source" | "stage" | "lead" | "grade";

export type ScoreLabel = "hot" | "warm" | "cold" | null;

export interface GraphNodeInput {
  id: string;
  kind: NodeKind;
  label: string;
  /** Lead score, driving radius. Null is unscored and must stay distinguishable. */
  scoreValue?: number | null;
  scoreLabel?: ScoreLabel;
  /** For source nodes: places | web_search | csv_import | manual. */
  sourceKey?: string;
  /** For grade nodes: the grade key, which picks the glyph and token. */
  gradeKey?: string;
  /** Underlying lead id, so the renderer can route a click to the right screen. */
  leadId?: number;
  /** Extra facts the detail panel shows without another query. */
  meta?: Record<string, unknown>;
}

export type EdgeKind =
  | "product_source"
  | "source_lead"
  | "lead_stage"
  | "lead_grade"
  | "suppression";

export interface GraphEdgeInput {
  from: string;
  to: string;
  kind: EdgeKind;
  /** True when this edge represents work currently in flight. */
  active?: boolean;
}

export interface GraphNode extends GraphNodeInput {
  x: number;
  y: number;
  /** Polar coordinates, kept so the renderer can place labels radially. */
  angle: number;
  ringRadius: number;
  /** Draw radius of the node itself. */
  radius: number;
  glyph: string;
  /** Which CSS token paints the node. Never a literal colour. */
  token: string;
  /** True for unscored leads: unfilled ring with a dashed stroke. */
  dashed: boolean;
  tier: number;
  /** Ambient drift layer, so three layers animate rather than N nodes. */
  layer: "layer-a" | "layer-b" | "layer-c";
}

export interface GraphEdge extends GraphEdgeInput {
  /** Quadratic path from source to target, bowed toward the centre. */
  path: string;
  token: string;
  /** Shimmer layer for the edge, again three layers not N. */
  layer: "edge-layer-a" | "edge-layer-b" | "edge-layer-c";
  /** True when both endpoints resolved; unresolved edges are dropped. */
  resolved: boolean;
}

export interface GraphGeometry {
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
  centre: { x: number; y: number };
  /** Ring radius per tier, so the renderer can draw guide circles. */
  rings: number[];
  empty: boolean;
  /** Edges discarded because an endpoint was missing, surfaced not swallowed. */
  droppedEdges: number;
  /** The legend string, which states the encoding it uses. */
  legend: string;
}

/** Tier order, innermost outward. */
export const TIERS: NodeKind[] = ["product", "source", "stage", "lead", "grade"];

const SOURCE_GLYPHS: Record<string, string> = {
  places: "\u25a3",
  web_search: "\u25c9",
  csv_import: "\u21ea",
  manual: "\u270e",
};

const GRADE_GLYPHS: Record<string, string> = {
  confirmed_deliverable: "\u2713",
  plausible: "?",
  risky: "!",
  confirmed_invalid: "\u00d7",
  bounced: "\u00d7",
};

const GRADE_TOKENS: Record<string, string> = {
  confirmed_deliverable: "var(--ok)",
  plausible: "var(--viz-2)",
  risky: "var(--warn)",
  confirmed_invalid: "var(--err)",
  bounced: "var(--err)",
};

const EDGE_TOKENS: Record<EdgeKind, string> = {
  product_source: "var(--accent-line)",
  source_lead: "var(--viz-3)",
  lead_stage: "var(--viz-2)",
  lead_grade: "var(--viz-2)",
  suppression: "var(--err)",
};

const NODE_LAYERS = ["layer-a", "layer-b", "layer-c"] as const;
const EDGE_LAYERS = ["edge-layer-a", "edge-layer-b", "edge-layer-c"] as const;

/** Glyph for a node. Glyphs carry category because they survive greyscale. */
export function glyphFor(node: GraphNodeInput): string {
  switch (node.kind) {
    case "product":
      return "\u25c8";
    case "stage":
      return "\u25cf";
    case "lead":
      return "\u00b7";
    case "source":
      return SOURCE_GLYPHS[node.sourceKey ?? ""] ?? "\u25a3";
    case "grade":
      return GRADE_GLYPHS[node.gradeKey ?? ""] ?? "?";
  }
}

/**
 * Token for a node.
 *
 * Unscored leads deliberately get `transparent`, because absence of judgement is
 * shown by an unfilled dashed ring rather than by a dimmer fill that would read
 * as a low score.
 */
export function tokenFor(node: GraphNodeInput): string {
  switch (node.kind) {
    case "product":
      return "var(--accent-t)";
    case "source":
      return "var(--viz-1)";
    case "stage":
      return "var(--viz-2)";
    case "grade":
      return GRADE_TOKENS[node.gradeKey ?? ""] ?? "var(--viz-2)";
    case "lead":
      if (node.scoreLabel === "hot") return "var(--accent-t)";
      if (node.scoreLabel === "warm") return "var(--viz-2)";
      if (node.scoreLabel === "cold") return "var(--viz-3)";
      return "transparent";
  }
}

/** Lead node radius from score, 4 to 8, defaulting to the minimum when null. */
export function leadRadius(scoreValue: number | null | undefined): number {
  if (scoreValue === null || scoreValue === undefined || !Number.isFinite(scoreValue)) {
    return 4;
  }
  const clamped = Math.max(0, Math.min(100, scoreValue));
  return r2(4 + (clamped / 100) * 4);
}

function radiusFor(node: GraphNodeInput): number {
  switch (node.kind) {
    case "product":
      return 14;
    case "source":
      return 10;
    case "stage":
      return 12;
    case "grade":
      return 9;
    case "lead":
      return leadRadius(node.scoreValue);
  }
}

/**
 * Lay the graph out on concentric rings.
 *
 * Nodes within a tier are spread evenly by index, with a small seeded angular
 * and radial jitter so a ring of 300 leads reads as a band rather than a
 * perfectly regular dotted circle.
 */
export function brainGraph(
  nodesIn: GraphNodeInput[],
  edgesIn: GraphEdgeInput[],
  width = 880,
  height = 600,
): GraphGeometry {
  const cx = r2(width / 2);
  const cy = r2(height / 2);
  // The outer ring must clear the largest node plus its label.
  const maxRadius = Math.min(width, height) / 2 - 34;

  const byTier = TIERS.map(kind => nodesIn.filter(n => n.kind === kind));
  // Tier 0 sits at the centre when it is a single product; otherwise it gets a
  // small ring of its own so multiple products do not overlap.
  const rings = TIERS.map((_, i) => {
    if (i === 0) return byTier[0].length <= 1 ? 0 : r2(maxRadius * 0.14);
    return r2(maxRadius * (0.3 + (i - 1) * 0.235));
  });

  const nodes: GraphNode[] = [];
  byTier.forEach((tierNodes, tier) => {
    const ringRadius = rings[tier];
    const count = tierNodes.length;
    tierNodes.forEach((n, i) => {
      const rng = seededRandom(n.id);
      // Offset each tier so tiers do not share a seam at twelve o'clock.
      const base = count > 0 ? (360 / count) * i + tier * 11 : 0;
      const jitterAngle = count > 1 ? (rng() - 0.5) * (360 / count) * 0.45 : 0;
      const jitterRadius = ringRadius === 0 ? 0 : (rng() - 0.5) * maxRadius * 0.055;
      const angle = base + jitterAngle;
      const rad = ((angle - 90) * Math.PI) / 180;
      const rr = Math.max(0, ringRadius + jitterRadius);
      nodes.push({
        ...n,
        tier,
        angle: r2(((angle % 360) + 360) % 360),
        ringRadius: r2(rr),
        x: r2(cx + rr * Math.cos(rad)),
        y: r2(cy + rr * Math.sin(rad)),
        radius: radiusFor(n),
        glyph: glyphFor(n),
        token: tokenFor(n),
        dashed: n.kind === "lead" && (n.scoreLabel ?? null) === null,
        layer: NODE_LAYERS[i % NODE_LAYERS.length],
      });
    });
  });

  const index = new Map(nodes.map(n => [n.id, n]));
  let dropped = 0;
  const edges: GraphEdge[] = [];
  edgesIn.forEach((e, i) => {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (!a || !b) {
      dropped += 1;
      return;
    }
    // Bow the curve toward the centre so long chords do not cross the hub.
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const qx = r2(mx + (cx - mx) * 0.28);
    const qy = r2(my + (cy - my) * 0.28);
    edges.push({
      ...e,
      resolved: true,
      path: `M ${a.x} ${a.y} Q ${qx} ${qy} ${b.x} ${b.y}`,
      token: EDGE_TOKENS[e.kind],
      layer: EDGE_LAYERS[i % EDGE_LAYERS.length],
    });
  });

  return {
    nodes,
    edges,
    width,
    height,
    centre: { x: cx, y: cy },
    rings,
    empty: nodes.length === 0,
    droppedEdges: dropped,
    legend:
      "hue = score \u00b7 dashed ring = unscored \u00b7 size = scoreValue \u00b7 outer ring = evidence grade \u00b7 click a node",
  };
}

/* ------------------------------------------------------------------ *
 * Camera
 * ------------------------------------------------------------------ */

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

/** Glide factor toward a focused node — slow enough to read as travel. */
export const GLIDE_FOCUS = 0.075;
/** Returning home snaps, because nobody wants to wait to see everything again. */
export const GLIDE_HOME = 0.3;

/**
 * Smallest value 2dp rounding can represent. Any remaining delta below this
 * would round to zero and freeze the lerp short of its target.
 */
const QUANTUM = 0.01;

/**
 * Advance one axis, snapping once the remaining delta can no longer be
 * represented at 2dp.
 *
 * Without the snap, `r2()` turns the lerp into a fixed point: once the gap is
 * under ~0.007 the per-frame step rounds to 0.00 and the value sticks there
 * forever. That left the camera parked a fraction short of centre with the zoom
 * stalled below its target, and any "has it settled yet" loop spinning forever.
 */
function approach(current: number, target: number, factor: number): number {
  const delta = target - current;
  if (Math.abs(delta) < QUANTUM) return target;
  const next = current + delta * factor;
  // Guarantee forward progress of at least one quantum, in the right direction.
  if (Math.abs(next - current) < QUANTUM) {
    return r2(current + Math.sign(delta) * QUANTUM);
  }
  return r2(next);
}

/**
 * One frame of camera movement.
 *
 * A per-frame lerp rather than a CSS transition, because the target changes
 * mid-flight when the user clicks another node; a transition would restart and
 * stutter. `factor` of 1 jumps instantly, which is what reduced motion uses.
 */
export function stepCamera(current: Camera, target: Camera, factor: number): Camera {
  const f = Math.max(0, Math.min(1, factor));
  if (f === 0) return current;
  return {
    x: approach(current.x, target.x, f),
    y: approach(current.y, target.y, f),
    // Scale needs a finer quantum than pixels: the whole zoom range is ~1 unit,
    // so a 0.01 snap would visibly jump the last 1% of the zoom.
    scale: scaleApproach(current.scale, target.scale, f),
  };
}

/** Scale quantum, an order of magnitude finer than the pixel quantum. */
const SCALE_QUANTUM = 0.001;

function scaleApproach(current: number, target: number, factor: number): number {
  const delta = target - current;
  if (Math.abs(delta) < SCALE_QUANTUM) return target;
  const next = current + delta * factor;
  if (Math.abs(next - current) < SCALE_QUANTUM) {
    return r3(current + Math.sign(delta) * SCALE_QUANTUM);
  }
  return r3(next);
}

/** Round to 3dp, for scale only. */
function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** True once the camera is close enough that further frames are invisible. */
export function cameraSettled(a: Camera, b: Camera, epsilon = 0.05): boolean {
  return (
    Math.abs(a.x - b.x) < epsilon &&
    Math.abs(a.y - b.y) < epsilon &&
    Math.abs(a.scale - b.scale) < epsilon / 10
  );
}

/**
 * Camera target that centres a node.
 *
 * Returns translation in screen space for a transform applied as
 * `translate(x,y) scale(s)` about the SVG origin.
 */
export function focusOn(
  node: { x: number; y: number },
  centre: { x: number; y: number },
  scale = 1.9,
): Camera {
  return {
    x: r2(centre.x - node.x * scale),
    y: r2(centre.y - node.y * scale),
    scale,
  };
}

/** The default camera: no translation, no zoom. */
export const HOME_CAMERA: Camera = { x: 0, y: 0, scale: 1 };
