/**
 * Legacy primitive names, retrofitted to the Terminal Brutalism language.
 *
 * The exported API is unchanged so no call site needed editing, but the
 * internals now name token ROLES and use glyph channels for category
 * separation. New screens should prefer `./Terminal` directly; `PageHeader`,
 * `EmptyState` and `StatBlock` here re-export the Terminal implementations so
 * there is exactly one of each in the product.
 */
import { SCORE_LABELS, STAGE_LABELS, MEETING_STATUS_LABELS, type ScoreKey, type StageKey, type MeetingStatusKey } from "../../../../shared/leadgen";
import { useProducts } from "@/contexts/ProductContext";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Badge,
  EmptyState as TerminalEmptyState,
  Metric,
  NO_VALUE,
  PageHeader as TerminalPageHeader,
  type Provenance,
} from "./Terminal";

export { SectionLabel, Panel, Dot, Keycap, Bar, TotalRow, Metric, NotConfigured, Skeleton, foldTail, NO_VALUE } from "./Terminal";
export const PageHeader = TerminalPageHeader;
export const EmptyState = TerminalEmptyState;

/**
 * Score badge. Glyph is the primary channel — in the mono theme "hot" and
 * "warm" resolve to near-identical greys, so ▲/●/▽ is what actually
 * distinguishes them. Colour is a secondary reinforcement only.
 */
export function ScoreBadge({ score }: { score: ScoreKey | null | undefined }) {
  if (!score) {
    // Dashed + em-dash: an unscored lead is an absence, not a low score.
    return (
      <Badge ghost role="muted" glyph={NO_VALUE} title="This lead has not been scored yet">
        Unscored
      </Badge>
    );
  }
  const glyph = score === "hot" ? "\u25B2" : score === "warm" ? "\u25CF" : "\u25BD";
  const role = score === "hot" ? "err" : score === "warm" ? "warn" : "muted";
  return (
    <Badge role={role} glyph={glyph}>
      {SCORE_LABELS[score]}
    </Badge>
  );
}

/** Stage badge — neutral by design; the pipeline column conveys position. */
export function StageBadge({ stage }: { stage: StageKey }) {
  return <Badge role="muted">{STAGE_LABELS[stage]}</Badge>;
}

/** Meeting status badge. */
export function MeetingBadge({ status }: { status: MeetingStatusKey }) {
  if (status === "none") return null;
  const role = status === "confirmed" ? "ok" : status === "completed" ? "accent" : "warn";
  const glyph = status === "confirmed" ? "\u2713" : status === "completed" ? "\u25A0" : "\u25CB";
  return (
    <Badge role={role} glyph={glyph}>
      {MEETING_STATUS_LABELS[status]}
    </Badge>
  );
}

/**
 * Source tag. This is provenance for a whole lead record: `places` is
 * registry-verified, `web_search` is AI-discovered and therefore softer
 * evidence, and the badge says which.
 */
export function SourceTag({ source }: { source: "web_search" | "csv_import" | "manual" | "places" }) {
  const config = {
    places: { label: "Verified", glyph: "\u2713", role: "ok" as const, title: "Verified against a business registry" },
    web_search: { label: "AI Discovery", glyph: "\u25C8", role: "muted" as const, title: "Found by AI web search — unverified" },
    csv_import: { label: "CSV", glyph: "\u2338", role: "muted" as const, title: "Imported from a CSV file" },
    manual: { label: "Manual", glyph: "\u270E", role: "muted" as const, title: "Entered by hand" },
  }[source];
  return (
    <Badge role={config.role} glyph={config.glyph} title={config.title}>
      {config.label}
    </Badge>
  );
}

/** Product selector used on pages scoped to a product. */
export function ProductSelector() {
  const { products, activeProductId, setActiveProductId } = useProducts();
  if (products.length === 0) return null;
  return (
    <Select
      value={activeProductId ? String(activeProductId) : undefined}
      onValueChange={v => setActiveProductId(Number(v))}
    >
      <SelectTrigger className="w-[220px] text-xs h-9 uppercase tracking-[0.12em]">
        <SelectValue placeholder="Select product" />
      </SelectTrigger>
      <SelectContent>
        {products.map(p => (
          <SelectItem key={p.id} value={String(p.id)} className="text-xs uppercase tracking-[0.12em]">
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Stat block for dashboards. Now provenance-aware and loading-aware: pass
 * `value={null}` for unknown (renders an em-dash, not a zero) and
 * `loading` while the query is in flight.
 */
export function StatBlock({
  label,
  value,
  accent,
  provenance = "measured",
  loading = false,
  hint,
}: {
  label: string;
  value: string | number | null | undefined;
  accent?: boolean;
  provenance?: Provenance;
  loading?: boolean;
  hint?: string;
}) {
  return (
    <div className="panel-t p-4 md:p-5">
      <Metric
        label={label}
        value={value}
        accent={accent}
        provenance={provenance}
        loading={loading}
        hint={hint}
        size="lg"
      />
    </div>
  );
}
