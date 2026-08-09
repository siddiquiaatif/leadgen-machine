import { CheckCircle2, ChevronDown, ChevronRight, Globe, Loader2, Mail, Phone, ShieldAlert, ShieldCheck, User } from "lucide-react";
import {
  CONFIDENCE_WORDING,
  ROLE_LABELS,
  type SummaryEmailConfidence,
  type VerifiedSummary,
} from "@shared/verifiedSummary";

export type ExtractStatus = "none" | "extracting" | "done" | "failed";

/** Short badge wording per confidence — mirrors the lead detail page. */
const CONFIDENCE_BADGE: Record<SummaryEmailConfidence, { label: string; className: string }> = {
  mailbox_confirmed: { label: "Mailbox OK", className: "bg-foreground text-background" },
  domain_only: { label: "Domain OK", className: "border border-foreground/40 text-foreground/70" },
  catch_all: { label: "Catch-all", className: "border border-primary text-primary" },
  failed: { label: "Invalid", className: "bg-primary text-primary-foreground" },
  unknown: { label: "Unchecked", className: "border border-border text-muted-foreground" },
};

/**
 * Compact "Verified" table cell: expansion chevron plus a one-glance read of
 * what extraction produced for this lead.
 */
export function VerifiedCell({
  status,
  summary,
}: {
  status: ExtractStatus;
  summary: VerifiedSummary;
}) {
  // A stale `status` must never hide real data: some leads carry a full extract
  // while the status column still reads "none" (e.g. extracted before the status
  // column was maintained). Presence of parsed data wins over the status flag.
  if (status === "extracting" && !summary.hasExtract) {
    return (
      <span className="font-mono-label text-[9px] text-primary inline-flex items-center gap-1">
        <Loader2 className="h-3 w-3 animate-spin" /> EXTRACTING
      </span>
    );
  }

  if (status === "failed" && !summary.hasExtract) {
    return (
      <span className="font-mono-label text-[9px] text-destructive inline-flex items-center gap-1" title="Extraction failed — run Extract verified again">
        <ShieldAlert className="h-3 w-3" /> FAILED
      </span>
    );
  }

  if (!summary.hasExtract) {
    // Render nothing: a dash here would add an empty line to every un-extracted
    // row and make the table look broken.
    return null;
  }

  const { people, phones, emails } = summary.totals;
  return (
    <span
      className="font-mono-label text-[9px] inline-flex items-center gap-1 border border-foreground/30 px-1 py-px whitespace-nowrap"
      title={`${people} management · ${phones} phones · ${emails} emails`}
    >
      {status === "extracting"
        ? <Loader2 className="h-3 w-3 animate-spin text-primary" />
        : <ShieldCheck className="h-3 w-3" />}
      {people}P · {phones}T · {emails}E
    </span>
  );
}

/**
 * Narrow always-visible row-expansion control. Lives in its own leading column
 * so it never scrolls out of view on small screens, unlike the trailing
 * "Verified" counts column.
 */
export function ExpandToggle({
  status,
  summary,
  expanded,
  onToggle,
  companyName,
}: {
  status: ExtractStatus;
  summary: VerifiedSummary;
  expanded: boolean;
  onToggle: () => void;
  companyName: string;
}) {
  if (!summary.hasExtract) {
    return (
      <span
        className="inline-block h-4 w-4"
        title={status === "extracting"
          ? "Extraction running…"
          : status === "failed"
            ? "Extraction failed — run Extract verified again"
            : "No verified extract yet — select this lead and press Extract verified"}
        aria-hidden
      />
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-label={`${expanded ? "Hide" : "Show"} verified details for ${companyName}`}
      className="group inline-flex h-6 w-6 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      title={expanded ? "Hide verified details" : "Show management, phones, emails and website"}
    >
      {expanded
        ? <ChevronDown className="h-4 w-4 shrink-0 text-primary" />
        : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary transition-colors" />}
    </button>
  );
}

function Row({ icon: Icon, children }: { icon: typeof User; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <Icon className="h-3.5 w-3.5 shrink-0 mt-0.5 text-muted-foreground" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Block({ title, count, shown, children }: { title: string; count: number; shown: number; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-mono-label text-[9px] text-muted-foreground mb-2">
        {title}
        {count > shown ? ` — ${shown} of ${count}` : ""}
      </p>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

/**
 * The expanded detail panel: two management members, two verified phones, two
 * best-confidence emails and the website. Rendered inside a full-width table
 * cell so it works at every breakpoint.
 */
export function VerifiedDetail({ summary }: { summary: VerifiedSummary }) {
  const { people, phones, emails, totals } = summary;
  const empty = people.length === 0 && phones.length === 0 && emails.length === 0;

  return (
    <div className="border-l-2 border-primary bg-secondary/40 px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
        <span className="font-mono-label text-[9px] text-primary inline-flex items-center gap-1">
          <CheckCircle2 className="h-3 w-3" /> VERIFIED EXTRACT
        </span>
        {summary.legalName && (
          <span className="text-xs font-medium break-words">{summary.legalName}</span>
        )}
        {summary.extractedAt && (
          <span className="font-mono-label text-[9px] text-muted-foreground">
            {new Date(summary.extractedAt).toLocaleDateString()}
          </span>
        )}
      </div>

      {empty ? (
        <p className="text-xs text-muted-foreground">
          Extraction ran but nothing passed verification for this company. Try "Find contacts" first, then extract again.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Block title="MANAGEMENT" count={totals.people} shown={people.length}>
            {people.length === 0 && <p className="text-xs text-muted-foreground">None found</p>}
            {people.map(p => (
              <Row key={p.name} icon={User}>
                <p className="text-xs font-medium break-words">{p.name}</p>
                <p className="text-[11px] text-muted-foreground break-words">
                  {p.title || "Management"} · {ROLE_LABELS[p.role]}
                  {p.since ? ` · since ${p.since}` : ""}
                </p>
                {p.source && <p className="font-mono-label text-[8px] text-muted-foreground/70 mt-0.5 break-words">{p.source}</p>}
              </Row>
            ))}
          </Block>

          <Block title="VERIFIED PHONES" count={totals.phones} shown={phones.length}>
            {phones.length === 0 && <p className="text-xs text-muted-foreground">None verified</p>}
            {phones.map(p => (
              <Row key={p.value} icon={Phone}>
                <a
                  href={`tel:${p.value.replace(/[^+\d]/g, "")}`}
                  className="text-xs hover:text-primary transition-colors break-all"
                  onClick={e => e.stopPropagation()}
                >
                  {p.value}
                </a>
                <p className="font-mono-label text-[8px] text-muted-foreground/70 mt-0.5">
                  {p.kind === "unknown" ? "LINE TYPE UNKNOWN" : p.kind.toUpperCase()}
                  {p.source ? ` · ${p.source}` : ""}
                </p>
              </Row>
            ))}
          </Block>

          <Block title="EMAILS" count={totals.emails} shown={emails.length}>
            {emails.length === 0 && <p className="text-xs text-muted-foreground">None found</p>}
            {emails.map(e => {
              const badge = CONFIDENCE_BADGE[e.confidence];
              return (
                <Row key={e.value} icon={Mail}>
                  <a
                    href={`mailto:${e.value}`}
                    className="text-xs hover:text-primary transition-colors break-all"
                    onClick={ev => ev.stopPropagation()}
                  >
                    {e.value}
                  </a>
                  <div className="flex flex-wrap items-center gap-1 mt-0.5">
                    <span
                      className={`font-mono-label text-[8px] uppercase px-1 py-px ${badge.className}`}
                      title={CONFIDENCE_WORDING[e.confidence]}
                    >
                      {badge.label}
                    </span>
                    {e.isRoleAddress && (
                      <span className="font-mono-label text-[8px] uppercase px-1 py-px border border-border text-muted-foreground">Role</span>
                    )}
                    {e.suppressed && (
                      <span className="font-mono-label text-[8px] uppercase px-1 py-px bg-destructive text-destructive-foreground">Suppressed</span>
                    )}
                  </div>
                </Row>
              );
            })}
          </Block>

          <Block title="WEBSITE" count={summary.website ? 1 : 0} shown={summary.website ? 1 : 0}>
            {summary.website ? (
              <Row icon={Globe}>
                <a
                  href={`https://${summary.website}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-xs hover:text-primary transition-colors break-all"
                  onClick={e => e.stopPropagation()}
                >
                  {summary.website}
                </a>
              </Row>
            ) : (
              <p className="text-xs text-muted-foreground">None found</p>
            )}
          </Block>
        </div>
      )}
    </div>
  );
}
