/**
 * Gate Ladder renderer — a dumb view over `gateLadder()` geometry.
 *
 * No arithmetic happens here. Every width, share and state comes from the pure
 * module, so a styling change cannot alter what a bar means.
 *
 * The visual grammar it must preserve:
 *  - `not_run` draws a hatched slot with `not run yet`, never a zero-width bar,
 *    because a hairline sliver reads as a rendering fault rather than an absence.
 *  - Chokepoint rungs get a 2px `--border-strong` frame against hairline
 *    elsewhere, so the two gates that actually decide the funnel are visibly
 *    heavier without relying on colour.
 *  - `--ok` is used as a fill in exactly one place on this whole screen: the
 *    terminal rung, and only once it has proven something.
 */
import * as React from "react";
import { Link } from "wouter";
import type { LadderGeometry, LadderRung, LadderOutcomeSegment } from "@/lib/viz/gateLadder";
import { Badge, SectionLabel, Panel, NO_VALUE, ProvenanceMark } from "../Terminal";

/** Tone → token. Kept as a map so no JSX branch names a colour inline. */
const TONE_FILL: Record<LadderOutcomeSegment["tone"], string> = {
  survivor: "var(--accent-t)",
  refused: "var(--err)",
  neutral: "var(--viz-3)",
  proven: "var(--ok)",
};

function fmt(n: number | null): string {
  return n === null ? NO_VALUE : n.toLocaleString();
}

/**
 * One rung. The bar is a stacked survivor/refusal pair sized to the rung's own
 * entry cohort, inset into a track sized to the ladder cohort — so both the
 * internal pass rate and the absolute shrinkage are readable at once.
 */
function Rung({ rung, terminalKey }: { rung: LadderRung; terminalKey: string | null }) {
  const notRun = rung.state === "not_run";
  const isTerminal = rung.key === terminalKey;
  const frame = rung.chokepoint
    ? { border: "2px solid var(--border-strong)" }
    : { border: "1px solid var(--hairline)" };

  return (
    <div className="p-3 min-w-0" style={{ ...frame, background: "var(--surface)" }}>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <span className="flex items-center gap-1.5 min-w-0">
          <span
            className="text-[9px] font-bold tabular-nums shrink-0"
            style={{ color: "var(--text-3)" }}
            aria-hidden
          >
            {String(rung.index + 1).padStart(2, "0")}
          </span>
          <span
            className="text-[10px] font-bold uppercase tracking-[0.14em] truncate"
            style={{ color: "var(--text-2)" }}
            title={rung.label}
          >
            {rung.label}
          </span>
        </span>
        {rung.chokepoint ? (
          <Badge role="warn" title="Chokepoint — this gate decides the shape of the funnel">
            choke
          </Badge>
        ) : null}
      </div>

      {/* Ratio-first: survivors large, entry cohort small and muted beside it, so
          the survivor figure can never be misread as a total. */}
      <p className="leading-none mb-2">
        <span
          className="text-xl font-extrabold tabular-nums tracking-[-0.02em]"
          style={{ color: notRun ? "var(--text-3)" : isTerminal ? "var(--ok)" : "var(--text)" }}
        >
          {fmt(rung.survived)}
        </span>
        <span className="text-[11px] font-bold tabular-nums ml-1" style={{ color: "var(--text-3)" }}>
          / {fmt(rung.entered)}
        </span>
        <ProvenanceMark kind={notRun ? "unknown" : rung.provenance} />
      </p>

      {notRun ? (
        /* A hatched slot, deliberately the same height as a real bar so the
           ladder keeps its rhythm and the gap is legible as "unmeasured". */
        <div
          className="h-2 w-full"
          style={{
            backgroundImage:
              "repeating-linear-gradient(135deg, var(--surface-3) 0 3px, transparent 3px 6px)",
            border: "1px dashed var(--border-t)",
          }}
          role="img"
          aria-label={`${rung.label}: not run yet`}
        />
      ) : (
        <div className="h-2 w-full" style={{ background: "var(--surface-3)" }}>
          {/* Outer width = share of the ladder cohort. Inner split = this rung's
              own pass/refuse ratio. */}
          <div className="h-full flex overflow-hidden" style={{ width: `${Math.min(rung.widthPct ?? 0, 100)}%` }}>
            <div
              className="h-full"
              style={{
                width: `${rung.survivedPct ?? 0}%`,
                background: isTerminal ? "var(--ok)" : "var(--accent-t)",
              }}
            />
            <div
              className="h-full"
              style={{ width: `${rung.refusedPct ?? 0}%`, background: "var(--err)" }}
            />
          </div>
        </div>
      )}

      <p className="text-[9px] mt-1.5 tabular-nums" style={{ color: "var(--text-3)" }}>
        {notRun ? (
          "not run yet"
        ) : (
          <>
            {rung.refused !== null && rung.refused > 0 ? (
              <span style={{ color: "var(--err)" }}>{rung.refused.toLocaleString()} refused</span>
            ) : (
              <span>no refusals</span>
            )}
            {rung.ofFirstPct !== null ? <span> · {rung.ofFirstPct}% of cohort</span> : null}
          </>
        )}
      </p>

      {/* Named outcome branches. `inconclusive` shows up here as its own row
          rather than being folded into the refusal count. */}
      {rung.segments.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {rung.segments.map(seg => (
            <li key={seg.key} className="flex items-baseline justify-between gap-2">
              <span
                className="text-[9px] uppercase tracking-[0.1em] truncate flex items-center gap-1"
                style={{ color: "var(--text-3)" }}
                title={seg.reason ?? seg.label}
              >
                <span aria-hidden style={{ color: TONE_FILL[seg.tone] }}>
                  ▪
                </span>
                {seg.label}
              </span>
              <span
                className="text-[9px] font-bold tabular-nums shrink-0"
                style={{ color: seg.count === null ? "var(--text-3)" : "var(--text-2)" }}
              >
                {fmt(seg.count)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {rung.note ? (
        <p className="text-[9px] mt-2 leading-snug" style={{ color: "var(--warn)" }}>
          {rung.note}
        </p>
      ) : null}

      {rung.anomalous ? (
        <p className="text-[9px] mt-1.5 leading-snug" style={{ color: "var(--warn)" }}>
          more passed than entered — this rung counts addresses, the rung before counts leads
        </p>
      ) : null}
    </div>
  );
}

export function GateLadder({ geometry }: { geometry: LadderGeometry }) {
  const { rungs, cohort, survived, neverRan, empty, terminalKey } = geometry;

  const survivalPct =
    cohort && cohort > 0 && survived !== null ? Math.round((survived / cohort) * 1000) / 10 : null;
  const refusedTotal = rungs.reduce((sum, r) => sum + (r.refused ?? 0), 0);

  return (
    <section aria-labelledby="gate-ladder-heading" className="view">
      <SectionLabel count={`${rungs.length - neverRan}/${rungs.length} run`}>
        <span id="gate-ladder-heading">Gate ladder</span>
      </SectionLabel>

      <p className="text-[10px] mb-3 leading-snug" style={{ color: "var(--text-3)" }}>
        Every gate a lead passes, in pipeline order. Bar width is share of the entry cohort, not of
        the largest rung. Heavier frames are chokepoints.
      </p>

      {empty ? (
        <Panel className="p-6">
          <p className="text-[11px] uppercase tracking-[0.14em] font-bold" style={{ color: "var(--text-2)" }}>
            No gate has executed yet
          </p>
          <p className="text-xs mt-2" style={{ color: "var(--text-3)" }}>
            The ladder is drawn from real pipeline activity. Research a lead from{" "}
            <Link href="/leads" className="underline" style={{ color: "var(--accent-t)" }}>
              Leads
            </Link>{" "}
            and the first rungs will populate.
          </p>
        </Panel>
      ) : (
        <>
          <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {rungs.map(rung => (
              <Rung key={rung.key} rung={rung} terminalKey={terminalKey} />
            ))}
          </div>

          {/* Totals line with the denominator printed, per §6.1. */}
          <div
            className="mt-3 pt-3 flex flex-wrap items-baseline gap-x-6 gap-y-2"
            style={{ borderTop: "1px solid var(--border-t)" }}
          >
            {[
              { label: "entered", value: fmt(cohort), tone: "var(--text)" },
              { label: "survived", value: fmt(survived), tone: "var(--accent-t)" },
              { label: "refused", value: refusedTotal.toLocaleString(), tone: "var(--err)" },
            ].map(t => (
              <span key={t.label} className="flex items-baseline gap-1.5">
                <span
                  className="text-[9px] font-bold uppercase tracking-[0.2em]"
                  style={{ color: "var(--text-3)" }}
                >
                  {t.label}
                </span>
                <span className="text-sm font-extrabold tabular-nums" style={{ color: t.tone }}>
                  {t.value}
                </span>
              </span>
            ))}
            <span className="flex items-baseline gap-1.5">
              <span
                className="text-[9px] font-bold uppercase tracking-[0.2em]"
                style={{ color: "var(--text-3)" }}
              >
                survival
              </span>
              <span className="text-sm font-extrabold tabular-nums" style={{ color: "var(--text)" }}>
                {survivalPct === null ? NO_VALUE : `${survivalPct}%`}
              </span>
              <span className="text-[9px] tabular-nums" style={{ color: "var(--text-3)" }}>
                of {fmt(cohort)}
              </span>
            </span>
            {neverRan > 0 ? (
              <span className="text-[9px]" style={{ color: "var(--text-3)" }}>
                {neverRan} rung{neverRan === 1 ? "" : "s"} never executed — shown as {NO_VALUE}
              </span>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
