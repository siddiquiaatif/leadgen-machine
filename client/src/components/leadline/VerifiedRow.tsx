import { ChevronDown, ChevronRight, Globe, Mail, Phone, User } from "lucide-react";
import { Badge, Dot, NO_VALUE, type BadgeRole } from "@/components/leadline/Terminal";
import {
  CONFIDENCE_WORDING,
  ROLE_LABELS,
  type SummaryEmailConfidence,
  type VerifiedSummary,
} from "@shared/verifiedSummary";

export type ExtractStatus = "none" | "extracting" | "done" | "failed";

/**
 * Confidence chips.
 *
 * The glyph carries the meaning and the role token only reinforces it, so the
 * distinction survives greyscale, projection and colour-blindness — the table is
 * scanned far faster than it is read, and hue alone is the one channel that
 * cannot be trusted at that speed.
 */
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
 * Compact verified read-out shown under the company name.
 *
 * A stale `status` must never hide real data: some leads carry a full extract
 * while the status column still reads "none" (extracted before that column was
 * maintained). Presence of parsed data wins over the status flag.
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

  if (!summary.hasExtract) {
    // Render nothing: a dash here would add an empty line to every un-extracted
    // row and make the table look broken.
    return null;
  }

  const { people, phones, emails } = summary.totals;
  return (
    <span
      className="inline-flex items-center gap-2 text-[9px] tabular-nums whitespace-nowrap px-1.5 py-px"
      style={{ border: "1px solid var(--border-t)", color: "var(--text-2)" }}
      title={`${people} decision-maker(s) · ${phones} phone(s) · ${emails} email(s) recorded by extraction`}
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
 * Narrow always-visible row-expansion control. Lives in its own leading column
 * so it never scrolls out of view on small screens.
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

function Row({ icon: Icon, children }: { icon: typeof User; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <Icon className="h-3 w-3 shrink-0 mt-[3px]" style={{ color: "var(--text-3)" }} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/**
 * Block header states its own truncation. "2 of 7" is the difference between a
 * shortlist and a claim that only two exist.
 */
function Block({
  title,
  count,
  shown,
  children,
}: {
  title: string;
  count: number;
  shown: number;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="kv-key mb-2 flex items-baseline gap-1.5">
        <span>{title}</span>
        {count > shown ? (
          <span style={{ color: "var(--text-3)", letterSpacing: "0.08em" }}>
            {shown}/{count}
          </span>
        ) : null}
      </p>
      <div className="space-y-2">{children}</div>
    </div>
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

/**
 * Expanded detail panel: top decision-makers, verified phones, best-confidence
 * emails and the website. Rendered inside a full-width table cell so it works at
 * every breakpoint.
 */
export function VerifiedDetail({ summary }: { summary: VerifiedSummary }) {
  const { people, phones, emails, totals } = summary;
  const empty = people.length === 0 && phones.length === 0 && emails.length === 0;

  return (
    <div
      className="px-3 py-3 sm:px-4 panel-in"
      style={{
        borderLeft: "2px solid var(--accent-t)",
        background: "var(--surface-3)",
      }}
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
        <span className="inline-flex items-center gap-1.5 text-[9px] uppercase tracking-[0.2em]" style={{ color: "var(--accent-t)" }}>
          <Dot state="ok" />
          Verified extract
        </span>
        {summary.legalName ? (
          <span className="text-[11px] break-words" style={{ color: "var(--text)" }}>
            {summary.legalName}
          </span>
        ) : null}
        {summary.extractedAt ? (
          <span className="text-[9px] tabular-nums" style={{ color: "var(--text-3)" }}>
            {new Date(summary.extractedAt).toLocaleDateString()}
          </span>
        ) : null}
      </div>

      {empty ? (
        <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
          Extraction ran and returned nothing that passed verification for this company.
          Run Find contacts first, then extract again.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Block title="Decision-makers" count={totals.people} shown={people.length}>
            {people.length === 0 ? <NoneLine>No named person found</NoneLine> : null}
            {people.map(p => (
              <Row key={p.name} icon={User}>
                <p className="text-[11px] break-words" style={{ color: "var(--text)" }}>{p.name}</p>
                <p className="text-[10px] break-words" style={{ color: "var(--text-3)" }}>
                  {p.title || "Role not stated"} · {ROLE_LABELS[p.role]}
                  {p.since ? ` · since ${p.since}` : ""}
                </p>
                {p.source ? (
                  <p className="text-[9px] mt-0.5 break-words" style={{ color: "var(--hairline)" }}>{p.source}</p>
                ) : null}
              </Row>
            ))}
          </Block>

          <Block title="Phones" count={totals.phones} shown={phones.length}>
            {phones.length === 0 ? <NoneLine>No phone passed validation</NoneLine> : null}
            {phones.map(p => (
              <Row key={p.value} icon={Phone}>
                <a
                  href={`tel:${p.value.replace(/[^+\d]/g, "")}`}
                  className="link-t text-[11px] tabular-nums break-all"
                  onClick={e => e.stopPropagation()}
                >
                  {p.value}
                </a>
                <p className="text-[9px] mt-0.5 uppercase tracking-[0.14em]" style={{ color: "var(--hairline)" }}>
                  {p.kind === "unknown" ? "Line type unknown" : p.kind}
                  {p.source ? ` · ${p.source}` : ""}
                </p>
              </Row>
            ))}
          </Block>

          <Block title="Emails" count={totals.emails} shown={emails.length}>
            {emails.length === 0 ? <NoneLine>No address found</NoneLine> : null}
            {emails.map(e => {
              const badge = CONFIDENCE_BADGE[e.confidence];
              return (
                <Row key={e.value} icon={Mail}>
                  <a
                    href={`mailto:${e.value}`}
                    className="link-t text-[11px] break-all"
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
                      <Badge role="muted" ghost title="Shared inbox such as info@ or sales@, not a person">
                        Shared
                      </Badge>
                    ) : null}
                    {e.suppressed ? (
                      <Badge role="err" glyph={"\u2715"} title="Suppressed — this address will not be emailed again">
                        Suppressed
                      </Badge>
                    ) : null}
                  </div>
                </Row>
              );
            })}
          </Block>

          <Block title="Website" count={summary.website ? 1 : 0} shown={summary.website ? 1 : 0}>
            {summary.website ? (
              <Row icon={Globe}>
                <a
                  href={`https://${summary.website}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="link-t text-[11px] break-all"
                  onClick={e => e.stopPropagation()}
                >
                  {summary.website}
                </a>
              </Row>
            ) : (
              <NoneLine>No website on record</NoneLine>
            )}
          </Block>
        </div>
      )}
    </div>
  );
}
