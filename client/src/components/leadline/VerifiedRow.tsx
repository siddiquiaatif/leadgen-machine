import { ChevronDown, ChevronRight, Globe, Mail, Phone, User } from "lucide-react";
import { Badge, Dot, NO_VALUE, type BadgeRole } from "@/components/leadline/Terminal";
import {
  CONFIDENCE_WORDING,
  ROLE_LABELS,
  type SummaryEmailConfidence,
  type VerifiedSummary,
} from "@shared/verifiedSummary";

export type ExtractStatus = "none" | "extracting" | "done" | "failed";

const CONFIDENCE_BADGE: Record<
  SummaryEmailConfidence,
  { label: string; role: BadgeRole; glyph: string; ghost?: boolean }
> = {
  mailbox_confirmed: { label: "Mailbox OK", role: "ok", glyph: "\u25CF" },
  domain_only: { label: "Domain OK", role: "muted", glyph: "\u25CB", ghost: true },
  catch_all: { label: "Catch-all", role: "warn", glyph: "\u25CE" },
  failed: { label: "Invalid", role: "err", glyph: "\u2715" },
  unknown: { label: "Unchecked", role: "muted", glyph: "?", ghost: true },
};

/**
 * Compact verified read-out shown under the company name in the table row.
 */
export function VerifiedCell({
  status,
  summary,
}: {
  status: ExtractStatus;
  summary: VerifiedSummary;
}) {
  if (status === "extracting" && !summary.hasExtract) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[9px] uppercase tracking-[0.18em]" style={{ color: "var(--accent-t)" }}>
        <Dot state="ok" pulse />
        Extracting
      </span>
    );
  }
  if (status === "failed" && !summary.hasExtract) {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-[9px] uppercase tracking-[0.18em]"
        style={{ color: "var(--err)" }}
        title="Extraction failed — run Extract verified again"
      >
        <Dot state="err" />
        Failed
      </span>
    );
  }
  if (!summary.hasExtract) return null;

  const { people, phones, emails } = summary.totals;
  return (
    <span
      className="inline-flex items-center gap-2 text-[9px] tabular-nums whitespace-nowrap px-1.5 py-px"
      style={{ border: "1px solid var(--border-t)", color: "var(--text-2)" }}
      title={`${people} decision-maker(s) · ${phones} phone(s) · ${emails} email(s)`}
    >
      {status === "extracting" ? <Dot state="ok" pulse /> : null}
      <span>{people}<span style={{ color: "var(--text-3)" }}>P</span></span>
      <span style={{ color: "var(--hairline)" }}>·</span>
      <span>{phones}<span style={{ color: "var(--text-3)" }}>T</span></span>
      <span style={{ color: "var(--hairline)" }}>·</span>
      <span>{emails}<span style={{ color: "var(--text-3)" }}>E</span></span>
    </span>
  );
}

/**
 * Narrow expand/collapse toggle in the leading column.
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
        title={
          status === "extracting"
            ? "Extraction running…"
            : status === "failed"
              ? "Extraction failed — run Extract verified again"
              : "No verified extract yet — select this lead and press Extract verified"
        }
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
      className="group inline-flex h-6 w-6 items-center justify-center focus-visible:outline-none focus-visible:ring-1"
      style={{ color: expanded ? "var(--accent-t)" : "var(--text-3)" }}
      title={expanded ? "Hide verified details" : "Show decision-makers, phones, emails and website"}
    >
      {expanded
        ? <ChevronDown className="h-3.5 w-3.5 shrink-0" />
        : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * Internal layout primitives
 * ------------------------------------------------------------------ */

/** Column header: "MANAGEMENT — 2 OF 12" */
function ColHeader({ title, shown, total }: { title: string; shown: number; total: number }) {
  return (
    <div
      className="mb-3 flex items-baseline gap-2 text-[9px] uppercase tracking-[0.18em] font-medium"
      style={{ color: "var(--text-3)" }}
    >
      <span>{title}</span>
      {total > 0 && (
        <span style={{ color: "var(--hairline)" }}>
          — {shown} of {total}
        </span>
      )}
    </div>
  );
}

/** Source label shown under each item in small-caps. */
function SourceLabel({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p
      className="mt-0.5 text-[9px] uppercase tracking-[0.12em] leading-tight"
      style={{ color: "var(--hairline)" }}
    >
      {text}
    </p>
  );
}

/** Absence line — says what is missing, never a bare dash. */
function NoneLine({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
      <span style={{ color: "var(--hairline)" }}>{NO_VALUE} </span>
      {children}
    </p>
  );
}

/* ------------------------------------------------------------------ *
 * Main expanded panel
 * ------------------------------------------------------------------ */

/**
 * Full-width inline expansion panel shown below a lead row when the user
 * clicks the expand toggle. Matches the reference layout:
 *
 *   ⊙ VERIFIED EXTRACT  Balaji Wafers Private Limited  02/08/2026
 *   ┌──────────────────┬──────────────────┬──────────────────┬──────────┐
 *   │ MANAGEMENT       │ VERIFIED PHONES  │ EMAILS           │ WEBSITE  │
 *   │ — 2 of 12        │ — 2 of 13        │ — 2 of 9         │          │
 *   │ Chandubhai …     │ +919879001716    │ mihir@…          │ balaji…  │
 *   │ Founder · …      │ MOBILE · …       │ DOMAIN OK        │          │
 *   │ Bhikhubhai …     │ +912812783755    │ mahavir@…        │          │
 *   │ Founder · …      │ LANDLINE · …     │ DOMAIN OK        │          │
 *   └──────────────────┴──────────────────┴──────────────────┴──────────┘
 */
export function VerifiedDetail({ summary }: { summary: VerifiedSummary }) {
  const { people, phones, emails, totals } = summary;
  const empty = people.length === 0 && phones.length === 0 && emails.length === 0;

  return (
    <div
      className="px-4 py-3 panel-in"
      style={{
        borderLeft: "2px solid var(--accent-t)",
        background: "var(--surface-3)",
        borderTop: "1px solid var(--hairline)",
      }}
    >
      {/* ── Header bar ── */}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-4">
        <span
          className="inline-flex items-center gap-1.5 text-[9px] uppercase tracking-[0.2em]"
          style={{ color: "var(--accent-t)" }}
        >
          <Dot state="ok" />
          Verified Extract
        </span>
        {summary.legalName ? (
          <span className="text-[11px] font-medium break-words" style={{ color: "var(--text)" }}>
            {summary.legalName}
          </span>
        ) : null}
        {summary.extractedAt ? (
          <span className="text-[9px] tabular-nums" style={{ color: "var(--text-3)" }}>
            {new Date(summary.extractedAt).toLocaleDateString("en-GB", {
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
            })}
          </span>
        ) : null}
      </div>

      {empty ? (
        <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
          Extraction ran but found nothing that passed verification for this company.
          Run <strong>Find contacts</strong> first, then extract again.
        </p>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">

          {/* ── Column 1: Management ── */}
          <div className="min-w-0">
            <ColHeader title="Management" shown={people.length} total={totals.people} />
            {people.length === 0 ? (
              <NoneLine>No named person found</NoneLine>
            ) : (
              <div className="space-y-3">
                {people.map(p => (
                  <div key={p.name} className="flex items-start gap-2">
                    <User className="h-3 w-3 shrink-0 mt-[3px]" style={{ color: "var(--text-3)" }} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-medium break-words" style={{ color: "var(--text)" }}>
                        {p.name}
                      </p>
                      <p className="text-[10px] break-words leading-snug" style={{ color: "var(--text-3)" }}>
                        {p.title || "Role not stated"}
                        {" · "}
                        {ROLE_LABELS[p.role]}
                        {p.since ? ` · since ${p.since}` : ""}
                      </p>
                      {p.linkedinUrl ? (
                        <a
                          href={p.linkedinUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="link-t text-[9px] uppercase tracking-[0.12em] mt-0.5 inline-block"
                          style={{ color: "var(--accent-t)" }}
                          onClick={e => e.stopPropagation()}
                        >
                          LinkedIn
                        </a>
                      ) : null}
                      <SourceLabel text={p.source} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Column 2: Verified Phones ── */}
          <div className="min-w-0">
            <ColHeader title="Verified Phones" shown={phones.length} total={totals.phones} />
            {phones.length === 0 ? (
              <NoneLine>No phone passed validation</NoneLine>
            ) : (
              <div className="space-y-3">
                {phones.map(p => (
                  <div key={p.value} className="flex items-start gap-2">
                    <Phone className="h-3 w-3 shrink-0 mt-[3px]" style={{ color: "var(--text-3)" }} />
                    <div className="min-w-0 flex-1">
                      <a
                        href={`tel:${p.value.replace(/[^+\d]/g, "")}`}
                        className="link-t text-[11px] tabular-nums break-all font-medium"
                        onClick={e => e.stopPropagation()}
                      >
                        {p.value}
                      </a>
                      <SourceLabel
                        text={[
                          p.kind === "unknown" ? "Line type unknown" : p.kind.toUpperCase(),
                          p.source,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Column 3: Emails ── */}
          <div className="min-w-0">
            <ColHeader title="Emails" shown={emails.length} total={totals.emails} />
            {emails.length === 0 ? (
              <NoneLine>No address found</NoneLine>
            ) : (
              <div className="space-y-3">
                {emails.map(e => {
                  const badge = CONFIDENCE_BADGE[e.confidence];
                  return (
                    <div key={e.value} className="flex items-start gap-2">
                      <Mail className="h-3 w-3 shrink-0 mt-[3px]" style={{ color: "var(--text-3)" }} />
                      <div className="min-w-0 flex-1">
                        <a
                          href={`mailto:${e.value}`}
                          className="link-t text-[11px] break-all font-medium"
                          onClick={ev => ev.stopPropagation()}
                        >
                          {e.value}
                        </a>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          <Badge
                            role={badge.role}
                            ghost={badge.ghost}
                            glyph={badge.glyph}
                            title={CONFIDENCE_WORDING[e.confidence]}
                          >
                            {badge.label}
                          </Badge>
                          {e.isRoleAddress ? (
                            <Badge role="muted" ghost title="Shared inbox such as info@ or sales@">
                              Shared
                            </Badge>
                          ) : null}
                          {e.suppressed ? (
                            <Badge role="err" glyph={"\u2715"} title="Suppressed — will not be emailed again">
                              Suppressed
                            </Badge>
                          ) : null}
                        </div>
                        {e.source ? <SourceLabel text={e.source} /> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Column 4: Website ── */}
          <div className="min-w-0">
            <ColHeader title="Website" shown={summary.website ? 1 : 0} total={summary.website ? 1 : 0} />
            {summary.website ? (
              <div className="flex items-start gap-2">
                <Globe className="h-3 w-3 shrink-0 mt-[3px]" style={{ color: "var(--text-3)" }} />
                <a
                  href={`https://${summary.website}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="link-t text-[11px] break-all font-medium"
                  onClick={e => e.stopPropagation()}
                >
                  {summary.website}
                </a>
              </div>
            ) : (
              <NoneLine>No website on record</NoneLine>
            )}
          </div>

        </div>
      )}
    </div>
  );
}
