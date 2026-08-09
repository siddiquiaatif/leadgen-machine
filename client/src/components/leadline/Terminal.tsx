/**
 * Operator-Grade Terminal Brutalism — shared primitives.
 *
 * Rules encoded here rather than left to each screen:
 *  - Components name ROLES (var(--text-2), var(--ok)), never colours.
 *  - Every displayed number can carry provenance; unknown is not zero.
 *  - Categories are separated by GLYPH first, so the mono theme stays legible
 *    with only three chromatic values.
 *  - Elevation is a hairline border. No shadows, no hover lift.
 */
import * as React from "react";

/* ══ Provenance ═══════════════════════════════════════════════════════════
   Where a number came from. `measured` is real observed data, `derived` is
   computed from measured values, `estimate` is a heuristic, and `unknown`
   means we genuinely do not know — which is NOT the same as zero. */
export type Provenance = "measured" | "derived" | "estimate" | "unknown";

const PROVENANCE_MARK: Record<Provenance, string> = {
  measured: "",
  derived: "\u0192", // ƒ — computed from other values
  estimate: "~", // approximate
  unknown: "?",
};

const PROVENANCE_TITLE: Record<Provenance, string> = {
  measured: "Measured — observed directly from your data",
  derived: "Derived — computed from measured values",
  estimate: "Estimate — heuristic, not observed",
  unknown: "Unknown — no data recorded yet",
};

/** The em-dash placeholder for genuinely absent values. Never render 0 here. */
export const NO_VALUE = "\u2014";

export function ProvenanceMark({ kind }: { kind: Provenance }) {
  const mark = PROVENANCE_MARK[kind];
  if (!mark) return null;
  return (
    <abbr
      title={PROVENANCE_TITLE[kind]}
      aria-label={PROVENANCE_TITLE[kind]}
      className="no-underline align-super text-[9px] font-bold ml-0.5"
      style={{ color: "var(--text-3)" }}
    >
      {mark}
    </abbr>
  );
}

/* ══ Page furniture ══════════════════════════════════════════════════════ */

/** `// EYEBROW` + heavy title + hairline rule. */
export function PageHeader({
  title,
  subtitle,
  eyebrow,
  actions,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 sm:mb-8">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          {eyebrow ? <p className="page-eyebrow mb-2">{eyebrow}</p> : null}
          <h1
            className="text-2xl sm:text-3xl md:text-[2.4rem] font-extrabold uppercase tracking-[-0.02em] leading-[0.95] break-words"
            style={{ color: "var(--text)" }}
          >
            {title}
          </h1>
          {subtitle ? (
            <p
              className="text-[10px] sm:text-[11px] uppercase tracking-[0.18em] mt-2"
              style={{ color: "var(--text-3)" }}
            >
              {subtitle}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
            {actions}
          </div>
        ) : null}
      </div>
      <div className="mt-4 sm:mt-5 h-px" style={{ background: "var(--border-t)" }} />
    </div>
  );
}

/** `LABEL 12 ————————` — the signature section divider. */
export function SectionLabel({
  children,
  count,
  actions,
  className = "",
}: {
  children: React.ReactNode;
  count?: number | string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 mb-3 ${className}`}
    >
      <p
        className={`section-label ${actions ? "section-label--inline" : ""} flex-1 min-w-[60%]`}
      >
        <span className="shrink-0">{children}</span>
        {count !== undefined ? (
          <span className="shrink-0" style={{ color: "var(--text-2)" }}>
            {count}
          </span>
        ) : null}
      </p>
      {actions ? <div className="flex items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}

/** Hairline-bordered panel. Elevation is a border, never a shadow. */
export function Panel({
  children,
  className = "",
  hoverable = false,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { hoverable?: boolean }) {
  return (
    <div className={`panel-t ${hoverable ? "hoverable" : ""} ${className}`} {...rest}>
      {children}
    </div>
  );
}

/** 6px square status LED. Four states only. */
export function Dot({
  state = "idle",
  pulse = false,
  className = "",
}: {
  state?: "ok" | "warn" | "err" | "off" | "idle";
  pulse?: boolean;
  className?: string;
}) {
  const cls = state === "idle" ? "" : state;
  return <span className={`dot ${cls} ${pulse ? "pulse" : ""} ${className}`} aria-hidden />;
}

export type BadgeRole = "ok" | "warn" | "err" | "accent" | "muted";

const ROLE_VAR: Record<BadgeRole, string> = {
  ok: "var(--ok)",
  warn: "var(--warn)",
  err: "var(--err)",
  accent: "var(--accent-t)",
  muted: "var(--text-3)",
};

/** Uppercase micro-badge. `ghost` (dashed) marks absence, never a value. */
export function Badge({
  children,
  role = "muted",
  ghost = false,
  glyph,
  title,
  className = "",
}: {
  children: React.ReactNode;
  role?: BadgeRole;
  ghost?: boolean;
  glyph?: string;
  title?: string;
  className?: string;
}) {
  return (
    <span
      className={`badge-t ${ghost ? "badge-t--ghost" : ""} ${className}`}
      style={{ ["--role" as string]: ROLE_VAR[role] }}
      title={title}
    >
      {glyph ? <span aria-hidden>{glyph}</span> : null}
      {children}
    </span>
  );
}

/** Square keycap for keyboard hints. */
export function Keycap({ children }: { children: React.ReactNode }) {
  return <kbd className="keycap">{children}</kbd>;
}

/* ══ Metrics ══════════════════════════════════════════════════════════════ */

/**
 * A single number with its label and provenance.
 *
 * Pass `value={null}` for genuinely-unknown values: the block renders an
 * em-dash rather than a zero. `loading` renders a skeleton, which is what
 * keeps "still fetching" visually distinct from "the answer is zero" — the
 * distinction the audit found missing across the app.
 */
export function Metric({
  label,
  value,
  provenance = "measured",
  unit,
  hint,
  loading = false,
  accent = false,
  size = "md",
}: {
  label: string;
  value: string | number | null | undefined;
  provenance?: Provenance;
  unit?: string;
  hint?: string;
  loading?: boolean;
  accent?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  const sizeCls =
    size === "lg"
      ? "text-3xl md:text-[2.5rem]"
      : size === "sm"
        ? "text-lg md:text-xl"
        : "text-2xl md:text-3xl";
  const missing = value === null || value === undefined;
  const kind: Provenance = missing ? "unknown" : provenance;

  return (
    <div className="min-w-0">
      <p
        className="text-[10px] font-bold uppercase tracking-[0.2em] mb-1.5 truncate"
        style={{ color: "var(--text-3)" }}
        title={label}
      >
        {label}
      </p>
      {loading ? (
        <div
          className={`${size === "lg" ? "h-10" : size === "sm" ? "h-6" : "h-8"} w-16 animate-pulse`}
          style={{ background: "var(--surface-3)" }}
          aria-label={`${label} loading`}
        />
      ) : (
        <p
          className={`${sizeCls} font-extrabold tabular-nums leading-none tracking-[-0.02em]`}
          style={{ color: missing ? "var(--text-3)" : accent ? "var(--accent-t)" : "var(--text)" }}
        >
          {missing ? NO_VALUE : value}
          {!missing && unit ? (
            <span className="text-[0.5em] font-bold ml-1" style={{ color: "var(--text-3)" }}>
              {unit}
            </span>
          ) : null}
          <ProvenanceMark kind={kind} />
        </p>
      )}
      {hint ? (
        <p className="text-[10px] mt-1.5 truncate" style={{ color: "var(--text-3)" }} title={hint}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Horizontal magnitude bar. Renders the count as text as well as width, so the
 * value survives both reduced-motion and a squashed viewport.
 *
 * `glyph` is the category channel: in the mono theme every bar is the same
 * grey, so the glyph — not the fill — is what tells rows apart.
 */
export function Bar({
  label,
  value,
  total,
  glyph,
  role,
  provenance = "measured",
  sub,
}: {
  label: string;
  value: number;
  total: number;
  glyph?: string;
  role?: BadgeRole;
  provenance?: Provenance;
  sub?: string;
}) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  const fill = role ? ROLE_VAR[role] : "var(--viz-1)";
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <span className="text-[11px] uppercase tracking-[0.12em] truncate flex items-center gap-1.5" style={{ color: "var(--text-2)" }}>
          {glyph ? (
            <span aria-hidden className="shrink-0" style={{ color: fill }}>
              {glyph}
            </span>
          ) : null}
          <span className="truncate">{label}</span>
        </span>
        <span className="text-[11px] font-bold tabular-nums shrink-0" style={{ color: "var(--text)" }}>
          {value.toLocaleString()}
          <span className="font-normal ml-1.5" style={{ color: "var(--text-3)" }}>
            {total > 0 ? `${pct}%` : NO_VALUE}
          </span>
          <ProvenanceMark kind={provenance} />
        </span>
      </div>
      <div className="h-1.5 w-full" style={{ background: "var(--surface-3)" }}>
        <div
          className="h-full transition-[width] duration-300"
          style={{ width: `${pct}%`, background: fill, transitionTimingFunction: "var(--ease)" }}
        />
      </div>
      {sub ? (
        <p className="text-[10px] mt-1" style={{ color: "var(--text-3)" }}>
          {sub}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Closes a block of bars with an explicit total — §6.2's rule that a
 * distribution must always account for itself. `accounted` lets a caller state
 * how much of the total the listed rows actually cover.
 */
export function TotalRow({
  label = "Total",
  value,
  accounted,
}: {
  label?: string;
  value: number;
  accounted?: number;
}) {
  const shortfall = accounted !== undefined ? value - accounted : 0;
  return (
    <div className="pt-2 mt-1" style={{ borderTop: "1px solid var(--border-t)" }}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-[0.2em]" style={{ color: "var(--text-3)" }}>
          {label}
        </span>
        <span className="text-[11px] font-bold tabular-nums" style={{ color: "var(--text)" }}>
          {value.toLocaleString()}
        </span>
      </div>
      {shortfall > 0 ? (
        <p className="text-[10px] mt-1" style={{ color: "var(--text-3)" }}>
          {shortfall.toLocaleString()} not shown above
        </p>
      ) : null}
    </div>
  );
}

/**
 * Folds a long tail into a single `Other` row so a distribution never lies by
 * omission. Returns the top `limit` entries plus an aggregated remainder.
 */
export function foldTail<T extends { label: string; value: number }>(
  rows: T[],
  limit = 6
): { rows: T[]; other: number; otherCount: number } {
  if (rows.length <= limit) return { rows, other: 0, otherCount: 0 };
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, limit);
  const tail = sorted.slice(limit);
  return {
    rows: head,
    other: tail.reduce((sum, r) => sum + r.value, 0),
    otherCount: tail.length,
  };
}

/* ══ States ═══════════════════════════════════════════════════════════════ */

/**
 * Empty state. `reason` is deliberately required-by-convention: an empty list
 * must say WHY it is empty (no data yet vs. filtered out vs. not configured),
 * which is the honesty rule the audit flagged most often.
 */
export function EmptyState({
  title,
  description,
  action,
  glyph = "\u25A0",
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  glyph?: string;
}) {
  return (
    <div
      className="p-10 text-center"
      style={{ border: "1px dashed var(--border-strong)", background: "var(--surface)" }}
    >
      <div className="flex justify-center mb-4 text-2xl" style={{ color: "var(--text-3)" }} aria-hidden>
        {glyph}
      </div>
      <h3 className="text-lg font-extrabold uppercase tracking-[-0.01em] mb-2" style={{ color: "var(--text)" }}>
        {title}
      </h3>
      <p className="text-sm max-w-sm mx-auto mb-6" style={{ color: "var(--text-2)" }}>
        {description}
      </p>
      {action}
    </div>
  );
}

/** Skeleton block — the "loading, not zero" affordance. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse ${className}`} style={{ background: "var(--surface-3)" }} />;
}

/**
 * Explicit not-configured notice. Used where a feature genuinely cannot run
 * yet, so the UI states the prerequisite instead of rendering a false zero.
 */
export function NotConfigured({ what, action }: { what: string; action?: React.ReactNode }) {
  return (
    <div
      className="p-4 flex items-start gap-3"
      style={{ border: "1px dashed var(--border-strong)", background: "var(--surface)" }}
    >
      <Dot state="off" className="mt-1.5" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] uppercase tracking-[0.14em] font-bold" style={{ color: "var(--text-2)" }}>
          Not configured
        </p>
        <p className="text-xs mt-1" style={{ color: "var(--text-3)" }}>
          {what}
        </p>
      </div>
      {action}
    </div>
  );
}
