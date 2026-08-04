/**
 * Queue Spine renderer.
 *
 * The single most important behaviour here: the marching-dash animation on the
 * connecting path is gated on `geometry.live`, which is true only when a hub is
 * genuinely draining right now. An animated path on an idle system would be a
 * lie told in motion, and it is the easiest lie for this screen to tell by
 * accident.
 *
 * `failed` / `skipped` / `pending` stay three separate figures throughout.
 */
import * as React from "react";
import type { QueueSpineGeometry, QueueHub } from "@/lib/viz/queueSpine";
import { SectionLabel, Badge, Dot, NO_VALUE } from "../Terminal";

/** Real drain budget from the queue module, printed rather than paraphrased. */
const DRAIN_BUDGET_MS = 100_000;
const REQUEST_CEILING_S = 180;

function n(v: number | null): string {
  return v === null ? NO_VALUE : v.toLocaleString();
}

function HubCard({ hub }: { hub: QueueHub }) {
  return (
    <div
      className="p-2.5 min-w-0"
      style={{
        border: "1px solid var(--border-t)",
        background: hub.neverRan ? "transparent" : "var(--surface)",
      }}
    >
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <span className="flex items-center gap-1.5 min-w-0">
          <Dot state={hub.draining ? "ok" : hub.neverRan ? "off" : "idle"} pulse={hub.draining} />
          <span
            className="text-[10px] font-bold uppercase tracking-[0.14em] truncate"
            style={{ color: "var(--text-2)" }}
            title={hub.label}
          >
            {hub.label}
          </span>
        </span>
        {hub.draining ? <Badge role="ok">draining</Badge> : null}
      </div>

      {/* Real machine parameters, not decorative labels. */}
      <p className="text-[9px] tabular-nums mb-1.5" style={{ color: "var(--text-3)" }}>
        batch {hub.batchSize}
        {hub.concurrency !== null ? ` · concurrency ${hub.concurrency}` : " · no fan-out"}
      </p>

      {hub.neverRan ? (
        <p className="text-[10px]" style={{ color: "var(--text-3)" }}>
          never run
        </p>
      ) : (
        <>
          <div className="h-1.5 w-full mb-1.5" style={{ background: "var(--surface-3)" }}>
            <div
              className="h-full"
              style={{ width: `${hub.progressPct ?? 0}%`, background: "var(--accent-t)" }}
            />
          </div>
          {/* Four fates, four columns. Never collapsed into "not done". */}
          <dl className="grid grid-cols-4 gap-1">
            {[
              { k: "done", v: hub.done, c: "var(--ok)" },
              { k: "pend", v: hub.pending, c: "var(--text-2)" },
              { k: "skip", v: hub.skipped, c: "var(--text-3)" },
              { k: "fail", v: hub.failed, c: "var(--err)" },
            ].map(f => (
              <div key={f.k} className="min-w-0">
                <dt
                  className="text-[8px] font-bold uppercase tracking-[0.12em]"
                  style={{ color: "var(--text-3)" }}
                >
                  {f.k}
                </dt>
                <dd className="text-[11px] font-bold tabular-nums" style={{ color: f.c }}>
                  {n(f.v)}
                </dd>
              </div>
            ))}
          </dl>
          {/* A non-zero gap means the queue lost track of work — surfaced, not hidden. */}
          {hub.unaccounted !== null && hub.unaccounted !== 0 ? (
            <p className="text-[9px] mt-1.5" style={{ color: "var(--warn)" }}>
              {Math.abs(hub.unaccounted).toLocaleString()} unaccounted against total {n(hub.total)}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function QueueSpine({
  geometry,
  cronStatement,
  cronHealthy,
}: {
  geometry: QueueSpineGeometry;
  /** Live cron truth, derived server-side. Never a hardcoded sentence. */
  cronStatement: string;
  cronHealthy: boolean;
}) {
  const { hubs, path, width, height, live, empty } = geometry;

  return (
    <section aria-labelledby="queue-spine-heading" className="view">
      <SectionLabel count={live ? "draining" : "idle"}>
        <span id="queue-spine-heading">Queue spine</span>
      </SectionLabel>

      <div
        className="p-4"
        style={{ border: "1px solid var(--border-t)", background: "var(--surface)" }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto"
          role="img"
          aria-label={
            empty
              ? "No queue has run yet"
              : `Queue spine, ${live ? "actively draining" : "idle"}`
          }
        >
          {/* Static rail always present, so the spine reads as a structure even
              when nothing flows along it. */}
          <path d={path} fill="none" stroke="var(--border-strong)" strokeWidth={1} />
          {/* Marching dashes ONLY while genuinely draining. */}
          {live ? (
            <path
              d={path}
              fill="none"
              stroke="var(--accent-line)"
              strokeWidth={2}
              strokeDasharray="7 9"
              className="live-path"
            />
          ) : null}

          {hubs.map(hub => (
            <g key={hub.key}>
              <circle
                cx={hub.x}
                cy={hub.y}
                r={hub.radius}
                fill="var(--surface-2)"
                stroke={
                  hub.draining
                    ? "var(--accent-line)"
                    : hub.neverRan
                      ? "var(--border-strong)"
                      : "var(--border-t)"
                }
                strokeWidth={hub.draining ? 2 : 1}
                strokeDasharray={hub.neverRan ? "3 4" : undefined}
              />
              <text
                x={hub.x}
                y={hub.y + 1}
                textAnchor="middle"
                dominantBaseline="middle"
                className="font-extrabold tabular-nums"
                style={{
                  fontSize: 11,
                  fill: hub.neverRan ? "var(--text-3)" : "var(--text)",
                }}
              >
                {hub.neverRan ? NO_VALUE : n(hub.pending)}
              </text>
              <text
                x={hub.x}
                y={hub.y + hub.radius + 12}
                textAnchor="middle"
                style={{ fontSize: 7.5, fill: "var(--text-3)", letterSpacing: "0.1em" }}
              >
                {hub.label.toUpperCase()}
              </text>
            </g>
          ))}
        </svg>

        <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 mt-3">
          {hubs.map(hub => (
            <HubCard key={hub.key} hub={hub} />
          ))}
        </div>

        {/* Mandatory honesty statement #3 — how queues actually advance here.
            Derived from live heartbeat state, not asserted. */}
        <div
          className="mt-3 pt-2.5 space-y-1"
          style={{ borderTop: "1px solid var(--border-t)" }}
        >
          <p
            className="text-[10px] leading-snug flex items-start gap-1.5"
            style={{ color: cronHealthy ? "var(--text-3)" : "var(--warn)" }}
          >
            <Dot state={cronHealthy ? "ok" : "warn"} className="mt-1 shrink-0" />
            <span>{cronStatement}</span>
          </p>
          <p className="text-[10px] tabular-nums" style={{ color: "var(--text-3)" }}>
            each drain is budgeted {(DRAIN_BUDGET_MS / 1000).toLocaleString()}s against a{" "}
            {REQUEST_CEILING_S}s request ceiling — long backlogs advance one batch per tick, not all
            at once
          </p>
        </div>
      </div>
    </section>
  );
}
