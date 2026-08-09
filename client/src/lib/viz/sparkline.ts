/**
 * Sparkline geometry. Pure: numbers in, path strings out. No React, no DOM.
 */
import { r2 } from "./seed";

export interface SparklineGeometry {
  /** Polyline points for the stroke. */
  line: string;
  /** Closed polygon for the low-opacity fill beneath the stroke. */
  area: string;
  /** Last point, for the terminal marker. */
  last: { x: number; y: number } | null;
  width: number;
  height: number;
  /** True when every value is identical — caller should render a flat rule. */
  flat: boolean;
}

/**
 * Maps a series to a 72x22 box by default.
 *
 * A single data point cannot form a line, and an all-equal series has no
 * meaningful vertical scale — both are reported via `flat` so the caller can
 * draw a baseline instead of a misleading slope.
 */
export function sparkline(
  values: number[],
  width = 72,
  height = 22,
  pad = 2
): SparklineGeometry {
  const empty: SparklineGeometry = { line: "", area: "", last: null, width, height, flat: true };
  if (values.length === 0) return empty;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const innerH = height - pad * 2;
  const innerW = width - pad * 2;

  // With one point, or no variation, pin to the vertical centre.
  const flat = values.length < 2 || span === 0;
  const stepX = values.length > 1 ? innerW / (values.length - 1) : 0;

  const pts = values.map((v, i) => {
    const x = pad + i * stepX;
    const y = flat ? pad + innerH / 2 : pad + innerH - ((v - min) / span) * innerH;
    return { x: r2(x), y: r2(y) };
  });

  if (flat && values.length === 1) {
    // Draw a short horizontal rule so the tile is not empty.
    const y = pts[0].y;
    return {
      line: `${pad},${y} ${r2(width - pad)},${y}`,
      area: "",
      last: { x: r2(width - pad), y },
      width,
      height,
      flat: true,
    };
  }

  const line = pts.map(p => `${p.x},${p.y}`).join(" ");
  const baseline = r2(height - pad);
  const area = `${pad},${baseline} ${line} ${r2(width - pad)},${baseline}`;
  return { line, area, last: pts[pts.length - 1], width, height, flat };
}
