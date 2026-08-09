/**
 * Evidence Core renderer — concentric subsystem rings around a health gauge.
 *
 * The rings rotate on the ambient `ring-r*` classes at 80/140/220s. That is slow
 * enough to read as a mechanism idling rather than a spinner claiming work is
 * happening, which matters because this screen must never imply activity that
 * isn't occurring.
 *
 * Offline and unknown subsystems get a dashed track with rotation paused — a
 * stopped mechanism, not a hidden one.
 */
import * as React from "react";
import { Link } from "wouter";
import type { EvidenceCoreGeometry, CoreRing, RingStatus } from "@/lib/viz/evidenceCore";
import { SectionLabel, Dot, Badge, NO_VALUE } from "../Terminal";

/** Status → stroke token. Only these four states exist. */
const STATUS_STROKE: Record<RingStatus, string> = {
  live: "var(--accent-line)",
  degraded: "var(--warn)",
  offline: "var(--err)",
  unknown: "var(--border-strong)",
};

const STATUS_DOT: Record<RingStatus, "ok" | "warn" | "err" | "off"> = {
  live: "ok",
  degraded: "warn",
  offline: "err",
  unknown: "off",
};

function RingTrack({ ring, centre }: { ring: CoreRing; centre: number }) {
  const stroke = STATUS_STROKE[ring.status];
  return (
    /* Rotation is applied to a group, not to each dot: three layer animations
       instead of one per dot. Paused entirely when the subsystem is not live. */
    <g
      className={ring.dashed ? undefined : ring.spinClass}
      style={{ transformOrigin: `${centre}px ${centre}px` }}
    >
      <circle
        cx={centre}
        cy={centre}
        r={ring.radius}
        fill="none"
        stroke={stroke}
        strokeWidth={ring.emphasis ? 2 : 1}
        strokeDasharray={ring.dashed ? "3 5" : undefined}
        opacity={ring.dashed ? 0.55 : 0.94}
      />
      {ring.dots.map((d, i) => (
        <circle
          key={i}
          cx={d.x}
          cy={d.y}
          r={ring.emphasis ? 2.6 : 2}
          fill={stroke}
          opacity={0.94}
        />
      ))}
    </g>
  );
}

export function EvidenceCore({ geometry }: { geometry: EvidenceCoreGeometry }) {
  const { rings, gauge, size, centre } = geometry;

  return (
    <section aria-labelledby="evidence-core-heading" className="view">
      <SectionLabel count={`${rings.filter(r => r.status === "live").length}/${rings.length} live`}>
        <span id="evidence-core-heading">Evidence core</span>
      </SectionLabel>

      <div
        className="p-4 flex flex-col lg:flex-row gap-6 items-center lg:items-start"
        style={{ border: "1px solid var(--border-t)", background: "var(--surface)" }}
      >
        <div className="shrink-0 max-w-[260px]">
          <svg
            width={size}
            height={size}
            className="w-full h-auto"
            viewBox={`0 0 ${size} ${size}`}
            role="img"
            aria-label={`Evidence gauge: ${gauge.display}. ${gauge.caption}`}
          >
            {/* Gradient across the three viz tokens, so it re-themes with everything
                else instead of carrying baked hues. */}
            <defs>
              <linearGradient id="gauge-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--viz-1)" />
                <stop offset="50%" stopColor="var(--viz-2)" />
                <stop offset="100%" stopColor="var(--viz-3)" />
              </linearGradient>
            </defs>

            {rings.map(ring => (
              <RingTrack key={ring.key} ring={ring} centre={centre} />
            ))}

            {/* Gauge track */}
            <circle
              cx={centre}
              cy={centre}
              r={gauge.radius}
              fill="none"
              stroke="var(--surface-3)"
              strokeWidth={6}
            />
            {/* Filled arc. Zero-length when there is no denominator, which is why
                the centre text carries the explanation rather than the arc. */}
            <circle
              cx={centre}
              cy={centre}
              r={gauge.radius}
              fill="none"
              stroke="url(#gauge-grad)"
              strokeWidth={6}
              strokeDasharray={gauge.dashArray}
              strokeLinecap="butt"
              transform={`rotate(${gauge.rotation} ${centre} ${centre})`}
            />

            <text
              x={centre}
              y={centre - 2}
              textAnchor="middle"
              dominantBaseline="middle"
              className="font-extrabold tabular-nums"
              style={{ fontSize: 26, fill: gauge.value === null ? "var(--text-3)" : "var(--text)" }}
            >
              {gauge.display}
            </text>
            <text
              x={centre}
              y={centre + 18}
              textAnchor="middle"
              style={{ fontSize: 8, fill: "var(--text-3)", letterSpacing: "0.1em" }}
            >
              {gauge.numerator.toLocaleString()} /{" "}
              {gauge.denominator === null ? NO_VALUE : gauge.denominator.toLocaleString()}
            </text>
          </svg>

          {/* Mandatory honesty statement #1 — the gauge names its own ratio. */}
          <p
            className="text-[10px] text-center mt-2 tabular-nums"
            style={{ color: gauge.value === null ? "var(--warn)" : "var(--text-3)" }}
          >
            {gauge.caption}
          </p>
        </div>

        {/* Ring legend. Each row names the literal fix when broken, per §8.
            Laid out as a grid rather than a single column: the fix sentences are
            full sentences, and in one narrow column they wrap to a word a line. */}
        <ul className="flex-1 min-w-0 w-full grid gap-x-6 sm:grid-cols-2 content-start">
          {rings.map(ring => (
            <li
              key={ring.key}
              className="flex items-start gap-2.5 py-2.5"
              style={{ borderBottom: "1px solid var(--hairline)" }}
            >
              <Dot state={STATUS_DOT[ring.status]} className="mt-1 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <span
                    className="text-[10px] font-bold uppercase tracking-[0.16em]"
                    style={{ color: ring.emphasis ? "var(--warn)" : "var(--text-2)" }}
                  >
                    {ring.label}
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span
                      className="text-[9px] tabular-nums"
                      style={{ color: "var(--text-3)" }}
                      title="Volume handled by this subsystem"
                    >
                      {ring.volume === null ? NO_VALUE : ring.volume.toLocaleString()}
                    </span>
                    <Badge
                      role={
                        ring.status === "live"
                          ? "ok"
                          : ring.status === "degraded"
                            ? "warn"
                            : ring.status === "offline"
                              ? "err"
                              : "muted"
                      }
                      ghost={ring.status === "unknown"}
                    >
                      {ring.status}
                    </Badge>
                  </span>
                </div>
                <p
                  className="text-[10px] mt-1 leading-snug break-words"
                  style={{ color: ring.emphasis ? "var(--warn)" : "var(--text-3)" }}
                >
                  {ring.detail}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <p className="text-[10px] mt-2" style={{ color: "var(--text-3)" }}>
        Grades and their evidence basis are per address —{" "}
        <Link href="/analytics" className="underline" style={{ color: "var(--accent-t)" }}>
          Analytics
        </Link>{" "}
        owns the breakdown.
      </p>
    </section>
  );
}
