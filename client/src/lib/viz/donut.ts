/**
 * Donut/ring geometry with an explicit accounting guarantee.
 */
import { r2 } from "./seed";

export interface DonutDatum {
  label: string;
  value: number;
}

export interface DonutArc extends DonutDatum {
  /** SVG path for the ring segment. */
  path: string;
  /** Share of the total, 0..1. */
  share: number;
  startAngle: number;
  endAngle: number;
  /** Index into the categorical ramp. */
  rampIndex: number;
}

export interface DonutGeometry {
  arcs: DonutArc[];
  total: number;
  /** Sum of the arcs actually drawn — equals `total` unless rows were dropped. */
  accounted: number;
  size: number;
  radius: number;
  thickness: number;
  /** True when there is nothing to draw. */
  empty: boolean;
}

function polar(cx: number, cy: number, r: number, angle: number) {
  const rad = ((angle - 90) * Math.PI) / 180;
  return { x: r2(cx + r * Math.cos(rad)), y: r2(cy + r * Math.sin(rad)) };
}

/** Annular sector path from `start` to `end` degrees. */
function arcPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  start: number,
  end: number
): string {
  // A full circle cannot be expressed as a single arc — split it in half.
  if (end - start >= 359.999) {
    const midpoint = start + 180;
    return `${arcPath(cx, cy, rOuter, rInner, start, midpoint)} ${arcPath(cx, cy, rOuter, rInner, midpoint, end - 0.001)}`;
  }
  const o1 = polar(cx, cy, rOuter, start);
  const o2 = polar(cx, cy, rOuter, end);
  const i2 = polar(cx, cy, rInner, end);
  const i1 = polar(cx, cy, rInner, start);
  const large = end - start > 180 ? 1 : 0;
  return [
    `M ${o1.x} ${o1.y}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${o2.x} ${o2.y}`,
    `L ${i2.x} ${i2.y}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${i1.x} ${i1.y}`,
    "Z",
  ].join(" ");
}

/**
 * Builds ring segments. Zero-valued rows are omitted from the ring (a
 * zero-width arc is invisible anyway) but the caller still gets them in the
 * legend, so the distribution stays fully accounted for.
 */
export function donut(
  data: DonutDatum[],
  size = 120,
  thickness = 14,
  gapDegrees = 1.5
): DonutGeometry {
  const radius = size / 2;
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total <= 0) {
    return { arcs: [], total: 0, accounted: 0, size, radius, thickness, empty: true };
  }

  const drawable = data.filter(d => d.value > 0);
  const cx = radius;
  const cy = radius;
  const rOuter = radius;
  const rInner = radius - thickness;

  let cursor = 0;
  const arcs = drawable.map((d, i) => {
    const share = d.value / total;
    const sweep = share * 360;
    const start = cursor;
    // Only inset a gap when the segment is wide enough to survive it.
    const gap = drawable.length > 1 && sweep > gapDegrees * 2 ? gapDegrees : 0;
    const end = cursor + sweep;
    cursor = end;
    return {
      ...d,
      share: r2(share),
      startAngle: r2(start),
      endAngle: r2(end),
      rampIndex: i % 7,
      path: arcPath(cx, cy, rOuter, rInner, start, Math.max(start + 0.01, end - gap)),
    };
  });

  return {
    arcs,
    total,
    accounted: drawable.reduce((s, d) => s + d.value, 0),
    size,
    radius,
    thickness,
    empty: false,
  };
}
