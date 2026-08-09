/**
 * Grade Donut renderer.
 *
 * Slice colours come from `rampIndex`, which is pinned per grade in the geometry
 * module. That matters more than it looks: if colours were assigned by position,
 * every slice would change hue whenever one grade dropped to zero, implying the
 * meaning had changed when only the distribution had.
 *
 * The legend keeps grades sitting at zero, because a grade at zero is a finding.
 * A grade that silently vanishes from the legend is not.
 */
import * as React from "react";
import { Link } from "wouter";
import type { GradeDonutGeometry } from "@/lib/viz/gradeDonut";
import { SectionLabel, TotalRow, NO_VALUE } from "../Terminal";

const ramp = (i: number) => `var(--ramp-${i})`;

export function GradeDonut({ geometry }: { geometry: GradeDonutGeometry }) {
  const { slices, legend, geometry: donutGeo, total, empty, accounted } = geometry;
  const { size, thickness } = donutGeo;
  const centre = size / 2;
  const [hovered, setHovered] = React.useState<string | null>(null);

  return (
    <section aria-labelledby="grade-donut-heading" className="view">
      <SectionLabel count={total > 0 ? total.toLocaleString() : undefined}>
        <span id="grade-donut-heading">Grade distribution</span>
      </SectionLabel>

      <div
        className="p-4"
        style={{ border: "1px solid var(--border-t)", background: "var(--surface)" }}
      >
        {empty ? (
          <div className="py-6 text-center">
            <p
              className="text-[11px] uppercase tracking-[0.14em] font-bold"
              style={{ color: "var(--text-2)" }}
            >
              Nothing graded yet
            </p>
            <p className="text-xs mt-2 max-w-md mx-auto" style={{ color: "var(--text-3)" }}>
              Grades are written when an address is verified. Extract addresses from{" "}
              <Link href="/leads" className="underline" style={{ color: "var(--accent-t)" }}>
                Leads
              </Link>{" "}
              to populate this ring.
            </p>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-5 items-center sm:items-start">
            <div className="shrink-0 relative">
              <svg
                width={size}
                height={size}
                viewBox={`0 0 ${size} ${size}`}
                role="img"
                aria-label={`Grade distribution across ${total.toLocaleString()} addresses`}
              >
                {/* Track behind the arcs, so a partially-drawn ring still reads as a ring. */}
                <circle
                  cx={centre}
                  cy={centre}
                  r={centre - thickness / 2}
                  fill="none"
                  stroke="var(--surface-3)"
                  strokeWidth={thickness}
                />
                {slices.map(s => (
                  <path
                    key={s.key}
                    d={s.path}
                    fill={ramp(s.rampIndex)}
                    opacity={hovered === null || hovered === s.key ? 1 : 0.35}
                    style={{ transition: "opacity 140ms var(--ease)" }}
                    onMouseEnter={() => setHovered(s.key)}
                    onMouseLeave={() => setHovered(null)}
                  />
                ))}
                <text
                  x={centre}
                  y={centre - 4}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="font-extrabold tabular-nums"
                  style={{ fontSize: 22, fill: "var(--text)" }}
                >
                  {total.toLocaleString()}
                </text>
                <text
                  x={centre}
                  y={centre + 14}
                  textAnchor="middle"
                  style={{ fontSize: 7.5, fill: "var(--text-3)", letterSpacing: "0.16em" }}
                >
                  ADDRESSES
                </text>
              </svg>
            </div>

            <div className="flex-1 min-w-0 w-full">
              <ul className="space-y-1">
                {legend.map(row => (
                  <li
                    key={row.key}
                    className="flex items-baseline gap-2 py-1"
                    style={{
                      borderBottom: "1px solid var(--hairline)",
                      opacity: hovered === null || hovered === row.key ? 1 : 0.45,
                      transition: "opacity 140ms var(--ease)",
                    }}
                    onMouseEnter={() => setHovered(row.key)}
                    onMouseLeave={() => setHovered(null)}
                  >
                    <span
                      className="shrink-0 inline-block"
                      style={{
                        width: 8,
                        height: 8,
                        background: ramp(row.rampIndex),
                        /* A zero-value grade gets a hollow swatch: still present in
                           the legend, visibly not on the ring. */
                        opacity: row.drawn ? 1 : 0.25,
                      }}
                      aria-hidden
                    />
                    <span
                      className="text-[10px] uppercase tracking-[0.1em] truncate flex-1"
                      style={{ color: row.drawn ? "var(--text-2)" : "var(--text-3)" }}
                      title={row.label}
                    >
                      {row.label}
                    </span>
                    <span
                      className="text-[10px] font-bold tabular-nums shrink-0"
                      style={{ color: row.drawn ? "var(--text)" : "var(--text-3)" }}
                    >
                      {row.value.toLocaleString()}
                    </span>
                    <span
                      className="text-[9px] tabular-nums shrink-0 w-11 text-right"
                      style={{ color: "var(--text-3)" }}
                    >
                      {row.drawn ? `${row.percent}%` : NO_VALUE}
                    </span>
                  </li>
                ))}
              </ul>

              {/* Reconciliation: proves the ring represents every address counted. */}
              {/* `TotalRow` takes the cohort total as `value` and the represented
                  sum as `accounted`, and prints the shortfall itself. Passing them
                  the other way round (or as a boolean) would silence that. */}
              <TotalRow label="total graded" value={total} accounted={accounted} />
            </div>
          </div>
        )}

        {/* Mandatory honesty statement #2 — what the grades actually rest on. */}
        <p
          className="text-[10px] mt-3 pt-2.5 leading-snug"
          style={{ color: "var(--text-3)", borderTop: "1px solid var(--border-t)" }}
        >
          proof = real_send only · plausible and risky are dns_assessment
        </p>
      </div>
    </section>
  );
}
