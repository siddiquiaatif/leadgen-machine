/**
 * Pure derivations for the dashboard panels.
 *
 * The mockup this dashboard follows invented most of its figures. Every number
 * shown on screen must instead come from data we actually hold, so all shaping
 * lives here as pure functions that can be unit-tested without React.
 */

export type SourceKey = "places" | "csv_import" | "web_search" | "manual";

/** Minimum lead shape the dashboard needs. Kept loose so server type drift
 *  (extra columns) never breaks the page. */
export interface DashboardLead {
  id: number;
  companyName: string;
  email: string | null;
  phone: string | null;
  industry: string | null;
  location: string | null;
  source: SourceKey | string;
  stage: string;
  scoreLabel: "hot" | "warm" | "cold" | null;
  researchStatus: string;
  enrichmentStatus: string;
  verifiedExtractStatus: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function ms(v: Date | string | number): number {
  return v instanceof Date ? v.getTime() : new Date(v).getTime();
}

/* ── Contactability ──────────────────────────────────────────────────────── */

export interface ContactRoutes {
  emailRoute: number;
  phoneOnly: number;
  noRoute: number;
  total: number;
}

/** How each lead can actually be reached today. Email wins when both exist,
 *  because email is the channel outreach is built on. */
export function contactRoutes(leads: DashboardLead[]): ContactRoutes {
  let emailRoute = 0;
  let phoneOnly = 0;
  let noRoute = 0;
  for (const l of leads) {
    const hasEmail = !!l.email?.trim();
    const hasPhone = !!l.phone?.trim();
    if (hasEmail) emailRoute++;
    else if (hasPhone) phoneOnly++;
    else noRoute++;
  }
  return { emailRoute, phoneOnly, noRoute, total: leads.length };
}

/* ── Enrichment funnel ───────────────────────────────────────────────────── */

export interface EnrichmentFunnel {
  researched: number;
  enriched: number;
  verified: number;
  total: number;
}

export function enrichmentFunnel(leads: DashboardLead[]): EnrichmentFunnel {
  let researched = 0;
  let enriched = 0;
  let verified = 0;
  for (const l of leads) {
    if (l.researchStatus === "done") researched++;
    if (l.enrichmentStatus === "done") enriched++;
    if (l.verifiedExtractStatus === "done") verified++;
  }
  return { researched, enriched, verified, total: leads.length };
}

/* ── Source mix ──────────────────────────────────────────────────────────── */

export const SOURCE_LABELS: Record<SourceKey, string> = {
  places: "Places",
  csv_import: "CSV Import",
  web_search: "Web Search",
  manual: "Manual",
};

export const SOURCE_SHORT: Record<SourceKey, string> = {
  places: "PLC",
  csv_import: "CSV",
  web_search: "WEB",
  manual: "MAN",
};

export const SOURCE_ORDER: SourceKey[] = ["places", "csv_import", "web_search", "manual"];

export interface SourceSlice {
  key: SourceKey;
  label: string;
  short: string;
  count: number;
  pct: number;
}

export function sourceMix(leads: DashboardLead[]): SourceSlice[] {
  const counts: Record<string, number> = {};
  for (const l of leads) counts[l.source] = (counts[l.source] ?? 0) + 1;
  const total = leads.length || 1;
  return SOURCE_ORDER.map(key => ({
    key,
    label: SOURCE_LABELS[key],
    short: SOURCE_SHORT[key],
    count: counts[key] ?? 0,
    pct: Math.round(((counts[key] ?? 0) / total) * 100),
  })).filter(s => s.count > 0);
}

/* ── Rankings ────────────────────────────────────────────────────────────── */

export interface RankedItem {
  label: string;
  count: number;
  pct: number;
}

function rank(values: (string | null)[], limit: number): RankedItem[] {
  const counts = new Map<string, number>();
  let counted = 0;
  for (const raw of values) {
    const v = raw?.trim();
    if (!v) continue;
    counted++;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const denominator = counted || 1;
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, count]) => ({
      label,
      count,
      pct: Math.round((count / denominator) * 100),
    }));
}

export function topIndustries(leads: DashboardLead[], limit = 4): RankedItem[] {
  return rank(leads.map(l => l.industry), limit);
}

export function topLocations(leads: DashboardLead[], limit = 4): RankedItem[] {
  return rank(leads.map(l => l.location), limit);
}

/* ── Momentum (last 7 days of lead creation) ─────────────────────────────── */

export interface MomentumDay {
  /** Localised short weekday, e.g. "Mon" */
  label: string;
  /** ISO date for the tooltip/key */
  date: string;
  count: number;
  /** 0–100, relative to the busiest day in the window */
  heightPct: number;
  isToday: boolean;
}

/** Seven buckets ending today, in chronological order. */
export function momentum(leads: DashboardLead[], now = Date.now()): MomentumDay[] {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const buckets: { start: number; count: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    buckets.push({ start: startOfToday.getTime() - i * DAY_MS, count: 0 });
  }
  for (const l of leads) {
    const t = ms(l.createdAt);
    for (let i = buckets.length - 1; i >= 0; i--) {
      if (t >= buckets[i].start && t < buckets[i].start + DAY_MS) {
        buckets[i].count++;
        break;
      }
    }
  }
  const max = Math.max(...buckets.map(b => b.count), 1);
  return buckets.map((b, i) => {
    const d = new Date(b.start);
    return {
      label: d.toLocaleDateString(undefined, { weekday: "short" }),
      date: d.toISOString().slice(0, 10),
      count: b.count,
      // A day with zero leads still shows a hairline so the axis reads as a chart.
      heightPct: b.count === 0 ? 2 : Math.max(6, Math.round((b.count / max) * 100)),
      isToday: i === buckets.length - 1,
    };
  });
}

/* ── Needs attention ─────────────────────────────────────────────────────── */

export interface AttentionCounts {
  /** Hot-scored leads that have never been contacted. */
  hotNotContacted: number;
  /** Replies sitting unhandled in the inbox. */
  openReplies: number;
  /** Addresses that must never be emailed again. */
  suppressedAddresses: number;
  /** Leads whose record has not been touched in 14 days. */
  staleLeads: number;
}

const UNCONTACTED_STAGES = new Set(["new", "researched"]);
export const STALE_AFTER_DAYS = 14;

export function hotNotContacted(leads: DashboardLead[]): number {
  return leads.filter(l => l.scoreLabel === "hot" && UNCONTACTED_STAGES.has(l.stage)).length;
}

export function staleLeads(leads: DashboardLead[], now = Date.now()): number {
  const cutoff = now - STALE_AFTER_DAYS * DAY_MS;
  return leads.filter(l => ms(l.updatedAt) < cutoff).length;
}

/** Two-digit presentation used across the mockup's big numbers. */
export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Compact figure for register coverage counts (7.2M style). */
export function compactCount(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${m >= 10 ? Math.round(m) : m.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1)}K`;
  }
  return String(n);
}

/** Percentage of a whole, guarding against divide-by-zero. */
export function pctOf(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 100);
}

/* ── Activity feed formatting ────────────────────────────────────────────── */

/** Activity `type` values are snake_case; the mockup renders them as caps. */
export function activityTitle(type: string): string {
  return type.replace(/_/g, " ").toUpperCase();
}

/** Activity types that deserve the red accent (something a human should see). */
const NOTABLE = new Set([
  "reply_received",
  "hot_lead_alert",
  "meeting_confirmed",
  "meeting_requested",
]);

export function isNotableActivity(type: string): boolean {
  return NOTABLE.has(type);
}
