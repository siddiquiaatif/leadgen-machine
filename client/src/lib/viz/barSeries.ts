/**
 * Vertical bar-series geometry for small time-bucketed counts.
 */
import { r2 } from "./seed";

export interface BarDatum {
  label: string;
  value: number;
}

export interface BarRect extends BarDatum {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Fraction of the max, 0..1 — useful for opacity ramps. */
  intensity: number;
  /** True when the value is 0 — caller renders a baseline tick, not a bar. */
  zero: boolean;
}

export interface BarSeriesGeometry {
  bars: BarRect[];
  width: number;
  height: number;
  max: number;
  total: number;
  /** True when every bucket is 0 — the series is present but empty. */
  allZero: boolean;
}

/**
 * Lays out bars left-to-right across `width`.
 *
 * A zero bucket gets height 0 and `zero: true` rather than a 1px stub: a stub
 * reads as "a small amount happened", which is a lie about an empty day.
 */
export function barSeries(
  data: BarDatum[],
  width = 240,
  height = 64,
  gap = 3
): BarSeriesGeometry {
  if (data.length === 0) {
    return { bars: [], width, height, max: 0, total: 0, allZero: true };
  }
  const max = Math.max(...data.map(d => d.value));
  const total = data.reduce((s, d) => s + d.value, 0);
  const slot = width / data.length;
  const barW = Math.max(1, slot - gap);

  const bars = data.map((d, i) => {
    const intensity = max > 0 ? d.value / max : 0;
    const h = max > 0 ? r2(intensity * height) : 0;
    return {
      ...d,
      x: r2(i * slot),
      y: r2(height - h),
      width: r2(barW),
      height: h,
      intensity: r2(intensity),
      zero: d.value === 0,
    };
  });

  return { bars, width, height, max, total, allZero: max === 0 };
}
