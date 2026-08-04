/**
 * Stall Lanes renderer — leads sink as they go quiet.
 *
 * Vertical position is the only encoding that matters: the bottom of a lane is
 * the most neglected work, findable without reading a number. Everything else
 * (size = score, colour = alarm threshold) is secondary.
 *
 * `quiet` and `inapplicable` are drawn differently on purpose. A quiet lane met
 * its precondition and found nobody stuck — that is good news. An inapplicable
 * lane cannot report anything yet, which is not news at all.
 */
import * as React from "react";
import type { StallLanesGeometry, StallLane, StallDot, StallTone } from "@/lib/viz/stallLanes";
import { SectionLabel, Badge, NO_VALUE } from "../Terminal";

const TONE_FILL: Record<StallTone, string> = {
  fresh: "var(--viz-2)",
  warn: "var(--warn)",
  alarm: "var(--err)",
};

function Lane({
  lane,
  width,
  height,
  onFocus,
  focusedId,
}: {
  lane: StallLane;
  width: number;
  height: number;
  onFocus: (leadId: number) => void;
  focusedId: number | null;
}) {
  const alarms = lane.dots.filter(d => d.tone === "alarm").length;

  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <span
          className="text-[10px] font-bold uppercase tracking-[0.14em] truncate"
          style={{ color: "var(--text-2)" }}
          title={lane.label}
        >
          {lane.label}
        </span>
        {alarms > 0 ? <Badge role="err">{alarms}</Badge> : null}
      </div>

      <p
        className="text-[9px] mb-1.5 leading-snug"
        style={{ color: "var(--text-3)", minHeight: "2.2em" }}
      >
        {lane.note}
      </p>

      <div
        className="relative"
        style={{
          border: "1px solid var(--border-t)",
          background: "var(--surface)",
          height,
        }}
      >
        {/* Depth gridlines at the warn and alarm thresholds, so the encoding is
            readable as a scale rather than a vibe. */}
        <div
          className="absolute left-0 right-0 pointer-events-none"
          style={{ top: `${(7 / 21) * 100}%`, borderTop: "1px dashed var(--border-t)" }}
          aria-hidden
        />
        <div
          className="absolute left-0 right-0 pointer-events-none"
          style={{ top: "calc(100% - 1px)", borderTop: "1px dashed var(--err)", opacity: 0.4 }}
          aria-hidden
        />

        {lane.inapplicable ? (
          <div className="absolute inset-0 flex items-center justify-center px-3">
            <p className="text-[10px] text-center leading-snug" style={{ color: "var(--text-3)" }}>
              no lead has reached this stage
            </p>
          </div>
        ) : lane.quiet ? (
          /* Exactly one word, per spec — a quiet lane should not shout. */
          <div className="absolute inset-0 flex items-center justify-center">
            <p
              className="text-[11px] uppercase tracking-[0.2em] font-bold"
              style={{ color: "var(--ok)" }}
            >
              quiet
            </p>
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-full"
            role="img"
            aria-label={`${lane.label}: ${lane.dots.length} stalled, worst ${lane.dots[0]?.days ?? 0} days`}
          >
            {lane.dots.map(dot => (
              <circle
                key={dot.id}
                cx={dot.x}
                cy={dot.y}
                r={dot.radius}
                fill={TONE_FILL[dot.tone]}
                stroke={focusedId === dot.id ? "var(--text)" : "transparent"}
                strokeWidth={focusedId === dot.id ? 2 : 0}
                opacity={focusedId === null || focusedId === dot.id ? 0.92 : 0.4}
                style={{ cursor: "pointer", transition: "opacity 140ms var(--ease)" }}
                onClick={() => onFocus(dot.id)}
              >
                <title>{`${dot.companyName} — ${dot.days}d quiet${
                  dot.scoreValue !== null ? `, score ${dot.scoreValue}` : ", unscored"
                }`}</title>
              </circle>
            ))}
          </svg>
        )}
      </div>

      <p className="text-[9px] mt-1 tabular-nums" style={{ color: "var(--text-3)" }}>
        {lane.inapplicable
          ? `eligible ${NO_VALUE}`
          : `${lane.dots.length} of ${lane.eligible?.toLocaleString() ?? NO_VALUE} eligible`}
      </p>
    </div>
  );
}

export function StallLanes({
  geometry,
  onFocusLead,
  focusedLeadId = null,
}: {
  geometry: StallLanesGeometry;
  onFocusLead?: (leadId: number) => void;
  focusedLeadId?: number | null;
}) {
  const { lanes, laneWidth, laneHeight, empty, legend } = geometry;
  const handle = React.useCallback(
    (id: number) => onFocusLead?.(id),
    [onFocusLead],
  );

  const stalled = lanes.reduce((s, l) => s + l.dots.length, 0);

  return (
    <section aria-labelledby="stall-lanes-heading" className="view">
      <SectionLabel count={stalled > 0 ? `${stalled} stalled` : undefined}>
        <span id="stall-lanes-heading">Stall lanes</span>
      </SectionLabel>

      <p className="text-[10px] mb-3" style={{ color: "var(--text-3)" }}>
        {legend}
      </p>

      {empty && lanes.every(l => l.inapplicable) ? (
        <div
          className="p-6"
          style={{ border: "1px solid var(--border-t)", background: "var(--surface)" }}
        >
          <p
            className="text-[11px] uppercase tracking-[0.14em] font-bold"
            style={{ color: "var(--text-2)" }}
          >
            No lead has reached a stall-capable stage
          </p>
          <p className="text-xs mt-2" style={{ color: "var(--text-3)" }}>
            These lanes measure work that stopped after starting. Nothing has started yet.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {lanes.map(lane => (
            <Lane
              key={lane.key}
              lane={lane}
              width={laneWidth}
              height={laneHeight}
              onFocus={handle}
              focusedId={focusedLeadId}
            />
          ))}
        </div>
      )}
    </section>
  );
}
