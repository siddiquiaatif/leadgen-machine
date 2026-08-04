/**
 * Chart components — thin renderers over the pure geometry modules in
 * `client/src/lib/viz/`. All layout maths lives there and is unit-tested; these
 * components only turn coordinates into SVG.
 *
 * Honesty rules enforced here, not left to callers:
 *  - An empty or all-zero series says so in words. It never draws a flat line
 *    that could pass for real low activity.
 *  - A distribution always closes with a total, and a folded tail is labelled.
 *  - Categories are told apart by GLYPH, because the mono theme has only three
 *    chromatic values and hue alone cannot carry a legend.
 *  - A widening funnel is flagged in text rather than drawn as a taper.
 */
import * as React from "react";
import { barSeries, type BarDatum } from "@/lib/viz/barSeries";
import { donut, type DonutDatum } from "@/lib/viz/donut";
import { sparkline } from "@/lib/viz/sparkline";
import { stageSpine, type StageDatum } from "@/lib/viz/stageSpine";
import { NO_VALUE, ProvenanceMark, type Provenance } from "./Terminal";

/** Glyph channel for categorical series — index-stable, 7 long like the ramp. */
export const CATEGORY_GLYPHS = ["\u25A0", "\u25B2", "\u25CF", "\u25C6", "\u25BC", "\u25A1", "\u25B3"];

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/* ══ Sparkline ═══════════════════════════════════════════════════════════ */

/**
 * 72×22 trend glyph for a KPI tile. A single point or a flat series draws a
 * baseline rule, never an invented slope.
 */
export function Sparkline({
  values,
  width = 72,
  height = 22,
  label,
}: {
  values: number[];
  width?: number;
  height?: number;
  label?: string;
}) {
  const g = React.useMemo(() => sparkline(values, width, height), [values, width, height]);
  if (!g.line) {
    return (
      <span
        className="text-[9px] uppercase tracking-[0.16em]"
        style={{ color: "var(--text-3)" }}
        title="No trend data recorded yet"
      >
        {NO_VALUE} no trend
      </span>
    );
  }
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label ? `${label} trend` : "trend"}
      className="overflow-visible"
    >
      {g.area ? <polygon points={g.area} fill="var(--accent-t)" opacity={0.1} /> : null}
      <polyline
        points={g.line}
        fill="none"
        stroke="var(--accent-t)"
        strokeWidth={1.5}
        strokeDasharray={g.flat ? "2 2" : undefined}
        vectorEffect="non-scaling-stroke"
      />
      {g.last && !g.flat ? <rect x={g.last.x - 1.5} y={g.last.y - 1.5} width={3} height={3} fill="var(--accent-t)" /> : null}
    </svg>
  );
}

/* ══ Bar series ══════════════════════════════════════════════════════════ */

/**
 * Time-bucketed vertical bars. Zero buckets render as a baseline tick so an
 * empty day is visibly empty rather than slightly full.
 */
export function BarSeries({
  data,
  height = 64,
  provenance = "measured",
  emptyNote = "No activity recorded in this window",
}: {
  data: BarDatum[];
  height?: number;
  provenance?: Provenance;
  emptyNote?: string;
}) {
  const width = 240;
  const g = React.useMemo(() => barSeries(data, width, height), [data, height]);

  if (g.bars.length === 0 || g.allZero) {
    return (
      <div className="py-3">
        <div className="flex items-end gap-[3px]" style={{ height }} aria-hidden>
          {(g.bars.length ? g.bars : Array.from({ length: 7 })).map((_, i) => (
            <div key={i} className="flex-1" style={{ height: 1, background: "var(--border-t)" }} />
          ))}
        </div>
        <p className="text-[10px] mt-2 uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
          {NO_VALUE} {emptyNote}
        </p>
      </div>
    );
  }

  return (
    <div className="py-1">
      <div className="flex items-end gap-[3px]" style={{ height }}>
        {g.bars.map(b => (
          <div
            key={b.label}
            className="flex-1 relative group"
            style={{ height: "100%" }}
            title={`${b.label}: ${b.value}`}
          >
            <div className="absolute bottom-0 left-0 right-0 flex flex-col justify-end" style={{ height: "100%" }}>
              {b.zero ? (
                <div style={{ height: 1, background: "var(--border-strong)" }} />
              ) : (
                <div
                  className="w-full transition-[height,background] duration-300"
                  style={{
                    height: `${b.intensity * 100}%`,
                    background: "var(--accent-t)",
                    opacity: 0.35 + b.intensity * 0.65,
                    transitionTimingFunction: "var(--ease)",
                  }}
                />
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-[3px] mt-1.5">
        {g.bars.map(b => (
          <span
            key={b.label}
            className="flex-1 text-center text-[8px] uppercase tracking-[0.08em] truncate"
            style={{ color: "var(--text-3)" }}
          >
            {b.label}
          </span>
        ))}
      </div>
      <div
        className="flex items-baseline justify-between mt-2 pt-2"
        style={{ borderTop: "1px solid var(--border-t)" }}
      >
        <span className="text-[9px] uppercase tracking-[0.2em] font-bold" style={{ color: "var(--text-3)" }}>
          total
        </span>
        <span className="text-[11px] font-bold tabular-nums" style={{ color: "var(--text)" }}>
          {g.total.toLocaleString()}
          <ProvenanceMark kind={provenance} />
        </span>
      </div>
    </div>
  );
}

/* ══ Donut + legend table ════════════════════════════════════════════════ */

/**
 * Ring plus a legend table. The table is the data; the ring is the summary.
 * Rows carry glyph, count and share, and the block closes with a total so the
 * distribution accounts for itself.
 */
export function DonutChart({
  data,
  size = 108,
  thickness = 13,
  provenance = "measured",
  emptyNote = "Nothing recorded yet",
  centerLabel,
}: {
  data: DonutDatum[];
  size?: number;
  thickness?: number;
  provenance?: Provenance;
  emptyNote?: string;
  centerLabel?: string;
}) {
  const g = React.useMemo(() => donut(data, size, thickness), [data, size, thickness]);

  if (g.empty) {
    return (
      <div className="flex items-center gap-4 py-2">
        <div
          className="shrink-0 rounded-full"
          style={{
            width: size,
            height: size,
            border: `${thickness}px solid var(--surface-3)`,
            opacity: 0.6,
          }}
          aria-hidden
        />
        <p className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
          {NO_VALUE} {emptyNote}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row items-start gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Distribution">
          {g.arcs.map(arc => (
            <path
              key={arc.label}
              d={arc.path}
              fill="var(--accent-t)"
              opacity={0.25 + (1 - arc.rampIndex / 7) * 0.6}
            >
              <title>{`${arc.label}: ${arc.value} (${pct(arc.share)})`}</title>
            </path>
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="text-lg font-extrabold tabular-nums leading-none" style={{ color: "var(--text)" }}>
            {g.total.toLocaleString()}
          </span>
          {centerLabel ? (
            <span className="text-[8px] uppercase tracking-[0.18em] mt-1" style={{ color: "var(--text-3)" }}>
              {centerLabel}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex-1 min-w-0 w-full space-y-1">
        {g.arcs.map(arc => (
          <div key={arc.label} className="flex items-baseline justify-between gap-3">
            <span
              className="flex items-center gap-2 text-[11px] min-w-0"
              style={{ color: "var(--text-2)" }}
            >
              <span aria-hidden className="shrink-0 text-[9px]" style={{ color: "var(--accent-t)" }}>
                {CATEGORY_GLYPHS[arc.rampIndex]}
              </span>
              <span className="truncate uppercase tracking-[0.06em]">{arc.label}</span>
            </span>
            <span className="text-[11px] font-bold tabular-nums shrink-0" style={{ color: "var(--text)" }}>
              {arc.value.toLocaleString()}
              <span className="font-normal ml-1.5" style={{ color: "var(--text-3)" }}>
                {pct(arc.share)}
              </span>
            </span>
          </div>
        ))}
        <div className="flex items-baseline justify-between pt-2 mt-1" style={{ borderTop: "1px solid var(--border-t)" }}>
          <span className="text-[9px] uppercase tracking-[0.2em] font-bold" style={{ color: "var(--text-3)" }}>
            total
          </span>
          <span className="text-[11px] font-bold tabular-nums" style={{ color: "var(--text)" }}>
            {g.total.toLocaleString()}
            <ProvenanceMark kind={provenance} />
          </span>
        </div>
      </div>
    </div>
  );
}

/* ══ Stage spine ═════════════════════════════════════════════════════════ */

/**
 * Funnel as a vertical spine. Each stage shows its count, its width relative to
 * the largest stage, and its conversion from the previous stage.
 *
 * Where conversion cannot be computed (first stage, or a zero denominator) the
 * cell reads `—` rather than `0%`. Where a stage exceeds its predecessor the row
 * is marked `+N back-fill` instead of being drawn as a widening funnel, which
 * would imply a subset relationship that does not hold.
 */
export function StageSpine({
  stages,
  provenance = "measured",
  emptyNote = "No leads in the pipeline yet",
}: {
  stages: StageDatum[];
  provenance?: Provenance;
  emptyNote?: string;
}) {
  const g = React.useMemo(() => stageSpine(stages), [stages]);

  if (g.nodes.length === 0 || g.empty) {
    return (
      <div className="space-y-2 py-2">
        {(g.nodes.length ? g.nodes : stages).map((s, i) => (
          <div key={s.key ?? i} className="flex items-center gap-3">
            <span
              className="text-[10px] uppercase tracking-[0.14em] w-24 shrink-0 truncate"
              style={{ color: "var(--text-3)" }}
            >
              {s.label}
            </span>
            <div className="flex-1" style={{ height: 1, background: "var(--border-t)" }} />
            <span className="text-[11px] tabular-nums" style={{ color: "var(--text-3)" }}>
              0
            </span>
          </div>
        ))}
        <p className="text-[10px] uppercase tracking-[0.14em] pt-1" style={{ color: "var(--text-3)" }}>
          {NO_VALUE} {emptyNote}
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="space-y-2.5">
        {g.nodes.map((n, i) => (
          <div key={n.key}>
            <div className="flex items-baseline justify-between gap-3 mb-1">
              <span
                className="flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] min-w-0"
                style={{ color: "var(--text-2)" }}
              >
                <span className="tabular-nums shrink-0" style={{ color: "var(--text-3)" }}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="truncate">{n.label}</span>
              </span>
              <span className="flex items-baseline gap-2 shrink-0">
                <span className="text-[11px] font-bold tabular-nums" style={{ color: "var(--text)" }}>
                  {n.value.toLocaleString()}
                </span>
                <span
                  className="text-[10px] tabular-nums w-12 text-right"
                  style={{ color: n.anomalous ? "var(--warn)" : "var(--text-3)" }}
                  title={
                    n.conversion === null
                      ? i === 0
                        ? "First stage — nothing to convert from"
                        : "Previous stage is empty — conversion cannot be computed"
                      : `${pct(n.conversion)} of the previous stage`
                  }
                >
                  {n.conversion === null ? NO_VALUE : pct(n.conversion)}
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full" style={{ background: "var(--surface-3)" }}>
              <div
                className="h-full transition-[width] duration-300"
                style={{
                  width: `${n.width * 100}%`,
                  background: n.anomalous ? "var(--warn)" : "var(--accent-t)",
                  opacity: n.anomalous ? 0.7 : 0.35 + n.width * 0.65,
                  transitionTimingFunction: "var(--ease)",
                }}
              />
            </div>
            {n.anomalous && n.drop !== null ? (
              <p className="text-[9px] mt-1 uppercase tracking-[0.12em]" style={{ color: "var(--warn)" }}>
                +{Math.abs(n.drop)} more than previous stage — not a strict subset
              </p>
            ) : null}
          </div>
        ))}
      </div>
      <div
        className="flex items-baseline justify-between pt-2.5 mt-3"
        style={{ borderTop: "1px solid var(--border-t)" }}
      >
        <span className="text-[9px] uppercase tracking-[0.2em] font-bold" style={{ color: "var(--text-3)" }}>
          end to end
        </span>
        <span className="text-[11px] font-bold tabular-nums" style={{ color: "var(--text)" }}>
          {g.endToEnd === null ? NO_VALUE : pct(g.endToEnd)}
          <span className="font-normal ml-1.5" style={{ color: "var(--text-3)" }}>
            {g.first.toLocaleString()} → {g.last.toLocaleString()}
          </span>
          <ProvenanceMark
            kind={g.endToEnd === null ? "unknown" : provenance === "measured" ? "derived" : provenance}
          />
        </span>
      </div>
      {g.hasAnomaly ? (
        <p className="text-[9px] mt-2 uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>
          stages are not strictly nested — leads can be moved or re-entered
        </p>
      ) : null}
    </div>
  );
}
