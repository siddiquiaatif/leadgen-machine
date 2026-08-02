import { SCORE_LABELS, STAGE_LABELS, MEETING_STATUS_LABELS, type ScoreKey, type StageKey, type MeetingStatusKey } from "../../../../shared/leadgen";
import { useProducts } from "@/contexts/ProductContext";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Page header with red square accent + uppercase heading, Swiss style */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 sm:mb-8">
      <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <span className="swiss-square" />
            <h1 className="swiss-heading text-2xl sm:text-3xl md:text-4xl break-words">{title}</h1>
          </div>
          {subtitle ? (
            <p className="font-mono-label text-[10px] sm:text-[11px] text-muted-foreground mt-2 ml-[1.4rem]">
              {subtitle}
            </p>
          ) : null}
        </div>
        {actions ? (
          // Actions wrap and grow on phones so no button ends up a 30px sliver.
          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
            {actions}
          </div>
        ) : null}
      </div>
      <div className="swiss-rule mt-4 sm:mt-5" />
    </div>
  );
}

/** Score badge — Hot = red, Warm = black, Cold = gray */
export function ScoreBadge({ score }: { score: ScoreKey | null | undefined }) {
  if (!score) {
    return (
      <span className="font-mono-label text-[10px] px-2 py-0.5 border border-border text-muted-foreground">
        Unscored
      </span>
    );
  }
  const cls =
    score === "hot"
      ? "bg-primary text-primary-foreground"
      : score === "warm"
        ? "bg-foreground text-background"
        : "bg-muted text-muted-foreground";
  return (
    <span className={`font-mono-label text-[10px] px-2 py-0.5 ${cls}`}>
      {SCORE_LABELS[score]}
    </span>
  );
}

/** Stage badge with exact label */
export function StageBadge({ stage }: { stage: StageKey }) {
  return (
    <span className="font-mono-label text-[10px] px-2 py-0.5 border border-border">
      {STAGE_LABELS[stage]}
    </span>
  );
}

/** Meeting status badge */
export function MeetingBadge({ status }: { status: MeetingStatusKey }) {
  if (status === "none") return null;
  const cls =
    status === "confirmed"
      ? "bg-primary text-primary-foreground"
      : status === "completed"
        ? "bg-foreground text-background"
        : "border border-border";
  return (
    <span className={`font-mono-label text-[10px] px-2 py-0.5 ${cls}`}>
      {MEETING_STATUS_LABELS[status]}
    </span>
  );
}

/** Source tag */
export function SourceTag({ source }: { source: "web_search" | "csv_import" | "manual" | "places" }) {
  const label =
    source === "web_search" ? "AI Discovery"
    : source === "csv_import" ? "CSV"
    : source === "places" ? "Verified"
    : "Manual";
  const cls =
    source === "places"
      ? "bg-foreground text-background"
      : "bg-secondary text-secondary-foreground";
  return (
    <span className={`font-mono-label text-[9px] px-1.5 py-0.5 ${cls}`}>
      {label}
    </span>
  );
}

/** Product selector used on pages scoped to a product */
export function ProductSelector() {
  const { products, activeProductId, setActiveProductId } = useProducts();
  if (products.length === 0) return null;
  return (
    <Select
      value={activeProductId ? String(activeProductId) : undefined}
      onValueChange={v => setActiveProductId(Number(v))}
    >
      <SelectTrigger className="w-[220px] font-mono-label text-xs h-9">
        <SelectValue placeholder="Select product" />
      </SelectTrigger>
      <SelectContent>
        {products.map(p => (
          <SelectItem key={p.id} value={String(p.id)} className="font-mono-label text-xs">
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Empty state block */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="border border-border p-10 text-center swiss-grid-bg">
      <div className="flex justify-center mb-4">
        <span className="swiss-square" style={{ width: "1rem", height: "1rem" }} />
      </div>
      <h3 className="swiss-heading text-xl mb-2">{title}</h3>
      <p className="text-sm text-muted-foreground max-w-sm mx-auto mb-6">{description}</p>
      {action}
    </div>
  );
}

/** Stat block for dashboards */
export function StatBlock({ label, value, accent }: { label: string; value: string | number; accent?: boolean }) {
  return (
    <div className="border border-border p-4 md:p-5">
      <p className="font-mono-label text-[10px] text-muted-foreground mb-2">{label}</p>
      <p className={`swiss-heading text-3xl md:text-4xl ${accent ? "text-primary" : ""}`}>{value}</p>
    </div>
  );
}
