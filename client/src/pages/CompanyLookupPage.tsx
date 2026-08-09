import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PageHeader,
  EmptyState,
  Panel,
  SectionLabel,
  Badge,
  Dot,
} from "@/components/leadline/Terminal";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ban,
  Check,
  Copy,
  History as HistoryIcon,
  Landmark,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Globe,
  ArrowRight,
} from "lucide-react";

/* ------------------------------------------------------------------ *
 * Verified Company Lookup
 *
 * Design rule for this page: nothing is shown as a fact unless the
 * government register published it. Every value carries where it came from
 * and how old it is, and anything the register does not publish is labelled
 * "not published" rather than left looking empty-but-true.
 * ------------------------------------------------------------------ */

// The current shell can render optional registry fields that are absent from the
// rollback target. Keep the UI contract permissive; the target router remains the
// source of truth for fields actually available at runtime.
type LookupResult = any;
type Profile = any;
type Gleif = any;
type Field = { value: unknown; provenance: string; source: string; note?: string };

const JURISDICTIONS = [
  { value: "auto", label: "Detect from location" },
  { value: "IN", label: "India — MCA" },
  { value: "GB", label: "United Kingdom — Companies House" },
  { value: "FR", label: "France — INSEE / RNE" },
  { value: "NO", label: "Norway — Brønnøysund" },
  { value: "FI", label: "Finland — PRH" },
  { value: "CZ", label: "Czech Republic — ARES" },
  { value: "AU", label: "Australia — ABR" },
  { value: "NZ", label: "New Zealand — NZBN" },
  { value: "JP", label: "Japan — NTA 法人番号" },
] as const;

type Jur = any;

/**
 * The licence verdict for one record.
 *
 * Placed directly beneath the company identity, before any contact detail, so
 * that whether the record may lawfully be marketed to is read BEFORE the name
 * of a person is read — not discovered afterwards in a footnote.
 */
function MarketabilityPanel({ profile }: { profile: Profile }) {
  const m = profile.marketability;
  if (!m) return null;
  const blocked = !m.marketable;
  return (
    <Panel style={blocked ? { borderLeft: "3px solid var(--err)" } : { borderLeft: "3px solid var(--ok)" }}>
      <div
        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        style={{ borderBottom: "1px solid var(--border-t)" }}
      >
        <p className="kv-key flex items-center gap-2">
          <Dot state={blocked ? "err" : "ok"} /> Outbound use
        </p>
        <Badge role={blocked ? "err" : "ok"} glyph={blocked ? "\u2715" : "\u2713"}>
          {blocked ? "Do not market" : "Marketable"}
        </Badge>
      </div>
      <div className="p-4 space-y-3">
        <div className="flex gap-2.5">
          {blocked ? (
            <Ban className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--err)" }} />
          ) : (
            <Scale className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--text-2)" }} />
          )}
          <p className="text-sm leading-relaxed" style={{ color: "var(--text)" }}>{m.basis}</p>
        </div>
        {m.suppressed ? (
          <p className="text-xs leading-relaxed pl-3" style={{ borderLeft: "3px solid var(--err)", color: "var(--text-2)" }}>
            This record carries the register's own marketing-protection flag. It must not enter a prospect list, be
            exported, or be emailed, regardless of any other field on this page.
          </p>
        ) : null}
        <div className="pt-2 space-y-1" style={{ borderTop: "1px solid var(--hairline)" }}>
          <p className="kv-key">Licence</p>
          <p className="text-xs">
            {m.licenceUrl ? (
              <a href={m.licenceUrl} target="_blank" rel="noreferrer noopener" className="link-t">
                {m.licence}
              </a>
            ) : (
              <span style={{ color: "var(--text-2)" }}>{m.licence}</span>
            )}
          </p>
          <p className="text-[11px] leading-relaxed pt-1" style={{ color: "var(--text-3)" }}>{m.attribution}</p>
        </div>
      </div>
    </Panel>
  );
}

function ProvenanceChip({ provenance }: { provenance: string }) {
  const map: Record<
    string,
    { label: string; role: "ok" | "accent" | "muted"; ghost?: boolean; glyph?: string; title: string }
  > = {
    registry: {
      label: "Registry",
      role: "ok",
      glyph: "\u25A0",
      title: "Published by the company's own national register",
    },
    /*
     * Deliberately NOT the same chip as "registry". GLEIF is an authoritative
     * identifier registry, but it is not the company's own national register, and
     * an LEI record is not a register filing. The outline treatment keeps that
     * distinction visible at a glance wherever the field appears.
     */
    global_id_registry: {
      label: "LEI index",
      role: "accent",
      glyph: "\u25C6",
      title: "From the global LEI index — an identifier record, not a register filing",
    },
    derived: {
      label: "Derived",
      role: "muted",
      glyph: "\u0192",
      title: "Computed by LeadLine from register values, not published as such",
    },
    not_published: {
      label: "Not published",
      role: "muted",
      ghost: true,
      title: "This register does not publish this field — absence is not a zero",
    },
  };
  const s = map[provenance] || map.not_published;
  return (
    <Badge role={s.role} ghost={s.ghost} glyph={s.glyph} title={s.title} className="shrink-0">
      {s.label}
    </Badge>
  );
}

/**
 * What the GLEIF LEI index contributed, kept in its own block.
 *
 * This sits OUTSIDE the register profile card on purpose. GLEIF establishes
 * identity and tells us which register to ask; it is not the register's own
 * answer, so it must never be read as one. The routing line states plainly
 * whether the national register was then asked by number or by name, because
 * that is what determines how much the eventual match is worth.
 */
function GleifPanel({ gleif }: { gleif: Gleif }) {
  const id = gleif.identity;
  const routing = gleif.routing;
  return (
    <Panel>
      <div
        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        style={{ borderBottom: "1px solid var(--border-t)" }}
      >
        <div className="flex items-center gap-2">
          <Globe className="h-3.5 w-3.5" style={{ color: "var(--text-3)" }} />
          <p className="kv-key">Global identification (LEI)</p>
        </div>
        <Badge
          role={gleif.outcome === "resolved" ? "accent" : gleif.outcome === "ambiguous" ? "warn" : "muted"}
          ghost={gleif.outcome === "no_lei" || gleif.outcome === "unavailable"}
        >
          {gleif.outcome === "resolved"
            ? "Identified"
            : gleif.outcome === "ambiguous"
              ? "More than one entity"
              : gleif.outcome === "no_lei"
                ? "No LEI on record"
                : "LEI index unreachable"}
        </Badge>
      </div>

      <div className="p-4 space-y-3">
        <p className="text-sm leading-relaxed" style={{ color: "var(--text)" }}>{gleif.explanation}</p>

        {id ? (
          <div className="pt-1">
            <div className="py-2.5" style={{ borderBottom: "1px solid var(--hairline)" }}>
              <div className="flex items-start justify-between gap-3">
                <p className="kv-key pt-0.5">LEI</p>
                <ProvenanceChip provenance="global_id_registry" />
              </div>
              <div className="flex items-start gap-2 mt-1">
                <p className="text-[13px] break-all tabular-nums" style={{ color: "var(--text)" }}>{id.lei}</p>
                <span className="pt-0.5">
                  <CopyButton text={id.lei} />
                </span>
              </div>
            </div>
            <FieldRow label="LEGAL NAME AS FILED" field={id.legalName as Field} />
            <FieldRow label="LOCAL REGISTRY NUMBER" field={id.localRegistryNumber as Field} mono />
            <FieldRow label="JURISDICTION" field={id.jurisdiction as Field} />
            <FieldRow label="LEGAL ADDRESS" field={id.legalAddress as Field} />
            <FieldRow label="ENTITY STATUS" field={id.entityStatus as Field} />

            <div className="pt-3 space-y-1">
              <p className="kv-key">How much this record is worth</p>
              <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>{id.corroborationWording}</p>
              {id.lastUpdated ? (
                <p className="text-[11px] pt-1" style={{ color: "var(--text-3)" }}>
                  LEI record last updated {new Date(id.lastUpdated).toLocaleDateString()}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {routing && routing.mode !== "not_attempted" ? (
          <div className="pt-2" style={{ borderTop: "1px solid var(--hairline)" }}>
            <div className="flex items-start gap-2">
              <ArrowRight className="h-3.5 w-3.5 shrink-0 mt-0.5" style={{ color: "var(--text-3)" }} />
              <div>
                <p className="kv-key mb-1">
                  {routing.mode === "number" ? "REGISTER QUERIED BY NUMBER" : "REGISTER QUERIED BY NAME"}
                </p>
                <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>{routing.detail}</p>
                {routing.numberUnusableReason ? (
                  <p
                    className="text-[11px] mt-1.5 leading-relaxed pl-3"
                    style={{ borderLeft: "3px solid var(--warn)", color: "var(--text-3)" }}
                  >
                    {routing.numberUnusableReason}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        <div className="pt-2 space-y-1" style={{ borderTop: "1px solid var(--hairline)" }}>
          <p className="kv-key">Scope &amp; licence</p>
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>{gleif.coverageCaveat}</p>
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>{gleif.marketingBasis}</p>
          <p className="text-xs pt-1">
            <a href={gleif.licenceUrl} target="_blank" rel="noreferrer noopener" className="link-t">
              {gleif.licence}
            </a>
          </p>
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>{gleif.attribution}</p>
        </div>
      </div>
    </Panel>
  );
}

/**
 * The GLEIF candidates, shown when GLEIF could not tell entities apart.
 *
 * These are LEI records, not register records, so they are listed separately from
 * register candidates and offer a re-search by the exact filed name rather than
 * pretending to be a confirmed record.
 */
function GleifCandidates({
  candidates,
  onPick,
}: {
  candidates: Gleif["candidates"];
  onPick: (legalName: string, country?: string) => void;
}) {
  if (!candidates.length) return null;
  return (
    <Panel>
      <div className="px-4 py-2.5" style={{ borderBottom: "1px solid var(--border-t)" }}>
        <p className="kv-key">Entities in the LEI index — {candidates.length} found, none confirmed</p>
      </div>
      <ul>
        {candidates.map((c: any) => (
          <li key={c.lei} className="px-4 py-3" style={{ borderBottom: "1px solid var(--hairline)" }}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold" style={{ color: "var(--text)" }}>{c.legalName}</p>
                <p className="text-[11px] mt-0.5 break-all tabular-nums" style={{ color: "var(--text-3)" }}>
                  LEI {c.lei}
                  {c.localRegistryNumber ? ` · local no. ${c.localRegistryNumber}` : ""}
                </p>
                <p className="text-xs mt-1" style={{ color: "var(--text-2)" }}>
                  {c.countryLabel}
                  {c.entityStatus ? ` · ${c.entityStatus.toLowerCase()}` : ""}
                </p>
                {c.legalAddress ? (
                  <p className="text-xs mt-1 break-words" style={{ color: "var(--text-3)" }}>{c.legalAddress}</p>
                ) : null}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-8 shrink-0 text-[10px] uppercase tracking-[0.18em]"
                onClick={() => onPick(c.legalName, c.country)}
              >
                Search this one
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="transition-colors duration-150"
      style={{ color: done ? "var(--ok)" : "var(--text-3)" }}
      title="Copy"
      aria-label={done ? "Copied" : "Copy to clipboard"}
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      {done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

/** One register field: label, value, provenance chip and the reason when absent. */
function FieldRow({ label, field, mono }: { label: string; field: Field; mono?: boolean }) {
  const published = field.provenance !== "not_published";
  const text = Array.isArray(field.value) ? (field.value as string[]).join(", ") : (field.value as string | undefined);
  return (
    <div className="py-2.5" style={{ borderBottom: "1px solid var(--hairline)" }}>
      <div className="flex items-start justify-between gap-3">
        <p className="kv-key pt-0.5">{label}</p>
        <ProvenanceChip provenance={field.provenance} />
      </div>
      {published ? (
        <div className="flex items-start gap-2 mt-1">
          <p
            className={`text-sm break-words ${mono ? "text-[13px] tabular-nums" : ""}`}
            style={{ color: "var(--text)" }}
          >
            {text}
          </p>
          {text ? <span className="pt-0.5"><CopyButton text={text} /></span> : null}
        </div>
      ) : (
        <p className="text-xs mt-1" style={{ color: "var(--text-3)" }}>
          {field.note || "Not published by this register — this is an absence, not a zero."}
        </p>
      )}
      {published && field.note ? (
        <p className="text-[11px] mt-1" style={{ color: "var(--text-3)" }}>{field.note}</p>
      ) : null}
    </div>
  );
}

function DecisionMakerPanel({ profile }: { profile: Profile }) {
  const dm = profile.decisionMaker;
  return (
    <Panel>
      <div
        className="px-4 py-2.5 flex items-center justify-between gap-3"
        style={{ borderBottom: "1px solid var(--border-t)" }}
      >
        <p className="kv-key">Decision-maker</p>
        {dm.found ? (
          <Badge role="ok" glyph="✓">Registry-verified</Badge>
        ) : (
          <Badge role="muted" ghost>None established</Badge>
        )}
      </div>
      <div className="p-4">
        {dm.found ? (
          <>
            <div className="flex items-start gap-2">
              <p className="text-lg font-extrabold leading-tight" style={{ color: "var(--text)" }}>{dm.name}</p>
              {dm.name ? <span className="pt-1.5"><CopyButton text={dm.name} /></span> : null}
            </div>
            {dm.role ? (
              <p className="kv-key mt-1">{dm.role}</p>
            ) : null}
            {dm.appointedOn ? (
              <p className="text-xs mt-2 tabular-nums" style={{ color: "var(--text-2)" }}>Appointed {dm.appointedOn}</p>
            ) : null}
            <p
              className="text-xs mt-3 leading-relaxed pl-3"
              style={{ borderLeft: "3px solid var(--warn)", color: "var(--text-3)" }}
            >
              {dm.caveat}
            </p>
            {dm.alternates.length ? (
              <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--hairline)" }}>
                <SectionLabel count={dm.alternates.length}>Other current officers</SectionLabel>
                <ul className="space-y-1.5">
                  {dm.alternates.map((a: any) => (
                    <li key={a.name} className="text-sm flex flex-wrap items-baseline gap-x-2">
                      <span style={{ color: "var(--text)" }}>{a.name}</span>
                      {a.role ? (
                        <span className="text-[9px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                          {a.role}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex gap-3">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--warn)" }} />
            <p className="text-sm leading-relaxed" style={{ color: "var(--text-2)" }}>{dm.reason}</p>
          </div>
        )}
      </div>
    </Panel>
  );
}

function ProfileCard({
  profile,
  matchScore,
  matchReasons,
  fromCache,
  cachedAt,
  onRefresh,
  refreshing,
}: {
  profile: Profile;
  matchScore?: number;
  matchReasons?: string[];
  fromCache: boolean;
  cachedAt?: number;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const f = profile.fields as unknown as Record<string, Field>;
  return (
    <div className="space-y-5">
      {/* Identity */}
      <Panel>
        <div
          className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
          style={{ borderBottom: "1px solid var(--border-t)" }}
        >
          <div className="flex items-center gap-2">
            <Landmark className="h-3.5 w-3.5" style={{ color: "var(--text-3)" }} />
            <p className="kv-key">{profile.sourceLabel}</p>
          </div>
          <div className="flex items-center gap-2">
            {typeof matchScore === "number" ? (
              <Badge
                role={matchScore >= 90 ? "ok" : matchScore >= 70 ? "warn" : "muted"}
                title="Name/number match confidence computed by LeadLine — derived, not published by the register"
              >
                Match {matchScore} ƒ
              </Badge>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={refreshing}
              className="h-8 text-[10px] uppercase tracking-[0.18em]"
            >
              <RefreshCw className={`h-3 w-3 mr-1.5 ${refreshing ? "animate-spin" : ""}`} />
              Re-check
            </Button>
          </div>
        </div>
        <div className="p-4">
          <h2
            className="text-2xl font-extrabold uppercase tracking-[-0.02em] leading-[1.05] break-words"
            style={{ color: "var(--text)" }}
          >
            {profile.legalName}
          </h2>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="text-[12px] tabular-nums" style={{ color: "var(--text-2)" }}>
              {profile.registryNumber}
            </span>
            <CopyButton text={profile.registryNumber} />
            <Badge role="muted">{profile.jurisdictionLabel}</Badge>
          </div>

          {profile.matchWording ? (
            <p className="text-[11px] mt-2 leading-relaxed" style={{ color: "var(--text-3)" }}>
              {profile.matchWording}
            </p>
          ) : null}

          {profile.matchedFormerName ? (
            <div
              className="flex gap-2.5 mt-4 p-3"
              style={{ borderLeft: "3px solid var(--warn)", background: "var(--surface-2)" }}
            >
              <HistoryIcon className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--warn)" }} />
              <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>
                Matched on the former name <span className="font-medium">{profile.matchedFormerName}</span>. The name
                currently on the register is <span className="font-medium">{profile.legalName}</span>.
              </p>
            </div>
          ) : null}

          {profile.freshnessWarning ? (
            <div
              className="flex gap-2.5 mt-4 p-3"
              style={{ borderLeft: "3px solid var(--warn)", background: "var(--surface-2)" }}
            >
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--warn)" }} />
              <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>{profile.freshnessWarning}</p>
            </div>
          ) : null}

          {fromCache ? (
            <p className="text-[11px] mt-3 leading-relaxed" style={{ color: "var(--text-3)" }}>
              Served from our stored copy of the register
              {cachedAt ? `, fetched ${new Date(cachedAt).toLocaleString()}` : ""}. Use RE-CHECK for a live call.
            </p>
          ) : null}

          {matchReasons?.length ? (
            <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--hairline)" }}>
              <p className="kv-key mb-1.5">Why this is the match</p>
              <ul className="space-y-1">
                {matchReasons.map(r => (
                  <li key={r} className="text-xs flex gap-2" style={{ color: "var(--text-2)" }}>
                    <span aria-hidden style={{ color: "var(--text-3)" }}>▪</span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {profile.formerNames?.length ? (
            <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--hairline)" }}>
              <p className="kv-key mb-1.5">Former names on the register — {profile.formerNames.length}</p>
              <ul className="space-y-1">
                {profile.formerNames.map((n: any) => (
                  <li key={`${n.name}-${n.from ?? ""}`} className="text-xs" style={{ color: "var(--text-2)" }}>
                    <span aria-hidden style={{ color: "var(--text-3)" }}>▪</span> {n.name}
                    {n.from || n.to ? ` (${n.from ?? "?"} → ${n.to ?? "present"})` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </Panel>

      <MarketabilityPanel profile={profile} />

      <DecisionMakerPanel profile={profile} />

      {/* Register fields */}
      <Panel>
        <div className="px-4 py-2.5" style={{ borderBottom: "1px solid var(--border-t)" }}>
          <p className="kv-key">As filed with the register</p>
        </div>
        <div className="px-4 py-1">
          <FieldRow label="STATUS" field={f.status} />
          <FieldRow label="INCORPORATED" field={f.incorporationDate} />
          <FieldRow label="REGISTERED OFFICE" field={f.registeredAddress} />
          <FieldRow label="REGION" field={f.region} />
          <FieldRow label="POSTAL CODE" field={f.postalCode} mono />
          <FieldRow label="ACTIVITY CODES" field={f.activityCodes} mono />
          <FieldRow label="PAID-UP CAPITAL" field={f.paidUpCapital} mono />
          <FieldRow label="EMPLOYEE BAND" field={f.employeeBand} />
          <FieldRow label="REPORTED REVENUE" field={f.reportedRevenue} mono />
          <FieldRow label="VAT NUMBER" field={f.vatNumber} mono />
          <FieldRow label="REGISTERED EMAIL" field={f.registeredEmail} mono />
        </div>
      </Panel>

      {/* What this register cannot tell you */}
      {profile.registerLimitations.length ? (
        <Panel style={{ borderLeft: "3px solid var(--warn)" }}>
          <div className="px-4 py-2.5" style={{ borderBottom: "1px solid var(--border-t)" }}>
            <p className="kv-key">What this register does not publish</p>
          </div>
          <ul className="p-4 space-y-2">
            {profile.registerLimitations.map((l: any) => (
              <li key={l} className="text-xs leading-relaxed flex gap-2" style={{ color: "var(--text-2)" }}>
                <span aria-hidden style={{ color: "var(--warn)" }}>▪</span>
                <span>{l}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

export default function CompanyLookupPage() {
  const [companyName, setCompanyName] = useState("");
  const [region, setRegion] = useState("");
  const [jurisdiction, setJurisdiction] = useState<string>("auto");
  const [result, setResult] = useState<LookupResult | null>(null);
  const [pickedNumber, setPickedNumber] = useState<string | null>(null);

  const availability = trpc.registry.availability.useQuery();
  const lookup = trpc.registry.lookup.useMutation({
    onSuccess: r => {
      setResult(r);
      setPickedNumber(null);
      if (r.outcome === "matched") toast.success(`Matched on ${r.sourceRegister}`);
      else if (r.outcome === "needs_review") toast.info("More than one plausible company — pick the right one");
      else if ((r as any).outcome === "identified_no_register")
        toast.info("Identified by LEI, but its national register is not searchable here");
      else if (r.outcome === "no_match") toast.warning("No confident match on the official register");
    },
    onError: e => toast.error(e.message),
  });

  const picked = trpc.registry.getByNumber.useQuery(
    { jurisdiction: (result?.jurisdiction || "GB") as Jur, registryNumber: pickedNumber || "" },
    { enabled: !!pickedNumber && !!result?.jurisdiction },
  );

  function run(refresh = false) {
    const name = companyName.trim();
    if (!name) {
      toast.error("Enter a company name");
      return;
    }
    lookup.mutate({
      companyName: name,
      region: region.trim() || undefined,
      jurisdiction: jurisdiction === "auto" ? undefined : (jurisdiction as Jur),
      refresh,
    });
  }

  /**
   * Re-run the lookup against one specific LEI entity the user picked.
   *
   * Uses GLEIF's exact filed legal name rather than what the user typed, which is
   * the whole point of choosing from the list. The country is pinned when GLEIF
   * knows it so the right register is asked.
   */
  function runForGleifCandidate(legalName: string, country?: string) {
    setCompanyName(legalName);
    const supported = JURISDICTIONS.some(j => j.value === country);
    if (supported && country) setJurisdiction(country);
    lookup.mutate({
      companyName: legalName,
      region: region.trim() || undefined,
      jurisdiction: supported && country ? (country as Jur) : undefined,
      refresh: false,
    });
  }

  const busy = lookup.isPending;

  return (
    <div className="container py-6 sm:py-8 max-w-5xl">
      <PageHeader
        eyebrow="Registry"
        title="Verified Company Lookup"
        subtitle="One company · one decision-maker · straight from the official register"
      />

      {/* Search */}
      <Panel className="p-4 md:p-5 mb-6">
        <div className="grid gap-4 grid-cols-1 md:grid-cols-[1.5fr_1fr_1fr]">
          <div>
            <Label className="kv-key">Company name</Label>
            <Input
              value={companyName}
              onChange={e => setCompanyName(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") run(false);
              }}
              placeholder="e.g. Monzo Bank Limited"
              maxLength={300}
              className="mt-1.5 h-9 text-sm"
            />
          </div>
          <div>
            <Label className="kv-key">City / state (optional)</Label>
            <Input
              value={region}
              onChange={e => setRegion(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") run(false);
              }}
              placeholder="e.g. London, Delhi, Paris"
              maxLength={120}
              className="mt-1.5 h-9 text-sm"
            />
          </div>
          <div>
            <Label className="kv-key">Register</Label>
            <Select value={jurisdiction} onValueChange={setJurisdiction}>
              <SelectTrigger className="mt-1.5 h-9 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {JURISDICTIONS.map(j => (
                  <SelectItem key={j.value} value={j.value}>
                    {j.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-4">
          <Button onClick={() => run(false)} disabled={busy} className="h-9 text-[10px] uppercase tracking-[0.18em]">
            <Search className="h-3.5 w-3.5 mr-2" />
            {busy ? "Checking register…" : "Look up"}
          </Button>
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
            The location decides which national register is queried. Nothing is guessed: if the country cannot be
            established, you will be asked.
          </p>
        </div>

        {availability.data?.some(a => !a.available) ? (
          <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--hairline)" }}>
            <p className="kv-key mb-1.5 flex items-center gap-2">
              <Dot state="off" /> Registers currently unavailable
            </p>
            <ul className="space-y-1">
              {availability.data
                .filter(a => !a.available)
                .map(a => (
                  <li key={a.jurisdiction} className="text-xs break-words" style={{ color: "var(--text-3)" }}>
                    <span aria-hidden>▪</span> {a.label} ({a.sourceRegister}): {a.reason}
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
      </Panel>

      {/* Results */}
      {busy ? (
        <Panel className="p-10 text-center">
          <p
            className="text-[10px] uppercase tracking-[0.2em] animate-pulse flex items-center justify-center gap-2"
            style={{ color: "var(--text-3)" }}
          >
            <Dot state="warn" pulse /> Querying the official register…
          </p>
        </Panel>
      ) : !result ? (
        <EmptyState
          title="No lookup yet"
          description="Nothing has been searched in this session. Enter a company name above to see exactly what its national register publishes — and exactly what it does not."
          glyph="⌗"
        />
      ) : result.outcome === "matched" && result.profile ? (
        <div className="space-y-5">
          <ProfileCard
            profile={result.profile}
            matchScore={result.matchScore}
            matchReasons={result.matchReasons}
            fromCache={result.fromCache}
            cachedAt={result.cachedAt}
            onRefresh={() => run(true)}
            refreshing={busy}
          />
          {/* Below the register record, never inside it. */}
          {result.gleif ? <GleifPanel gleif={result.gleif} /> : null}
        </div>
      ) : (
        <div className="space-y-5">
          <Panel
            className="p-4 md:p-5"
            style={{
              borderLeft: `3px solid ${
                result.outcome === "needs_review" || result.outcome === "jurisdiction_unknown"
                  ? "var(--warn)"
                  : result.outcome === "unavailable"
                    ? "var(--err)"
                    : "var(--text-3)"
              }`,
            }}
          >
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="h-4 w-4 shrink-0 mt-0.5"
                style={{ color: result.outcome === "unavailable" ? "var(--err)" : "var(--warn)" }}
              />
              <div>
                <p className="kv-key mb-1.5">
                  {result.outcome === "needs_review"
                    ? "Needs your confirmation"
                    : result.outcome === "jurisdiction_unknown"
                      ? "Country not established"
                      : result.outcome === "unavailable"
                        ? "Register unavailable"
                        : result.outcome === "identified_no_register"
                          ? "Identified via LEI · national register not searchable"
                          : "No verified match"}
                </p>
                <p className="text-sm leading-relaxed" style={{ color: "var(--text)" }}>{result.explanation}</p>
              </div>
            </div>
          </Panel>

          {result.gleif ? <GleifPanel gleif={result.gleif} /> : null}

          {result.gleif?.outcome === "ambiguous" ? (
            <GleifCandidates candidates={result.gleif.candidates} onPick={runForGleifCandidate} />
          ) : null}

          {result.candidates.length ? (
            <Panel>
              <div className="px-4 py-2.5" style={{ borderBottom: "1px solid var(--border-t)" }}>
                <p className="kv-key">
                  Candidates on the register — {result.candidates.length} plausible, none confirmed
                </p>
              </div>
              <ul>
                {result.candidates.map((c: any) => (
                  <li key={c.registryNumber} className="px-4 py-3" style={{ borderBottom: "1px solid var(--hairline)" }}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold" style={{ color: "var(--text)" }}>{c.legalName}</p>
                        <p className="text-[11px] mt-0.5 tabular-nums" style={{ color: "var(--text-3)" }}>
                          {c.registryNumber} · {c.status}
                          {c.incorporationDate ? ` · inc. ${c.incorporationDate}` : ""}
                        </p>
                        {c.registeredAddress ? (
                          <p className="text-xs mt-1 break-words" style={{ color: "var(--text-2)" }}>
                            {c.registeredAddress}
                          </p>
                        ) : null}
                        {c.reasons.length ? (
                          <p className="text-[11px] mt-1.5" style={{ color: "var(--text-3)" }}>
                            {c.reasons.join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge
                          role={c.score >= 90 ? "ok" : c.score >= 70 ? "warn" : "muted"}
                          title="Match confidence computed by LeadLine — derived, not a register value"
                        >
                          {c.score} ƒ
                        </Badge>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 text-[10px] uppercase tracking-[0.18em]"
                          onClick={() => setPickedNumber(c.registryNumber)}
                        >
                          This one
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {pickedNumber ? (
            picked.isLoading ? (
              <p
                className="text-[10px] uppercase tracking-[0.2em] animate-pulse flex items-center gap-2"
                style={{ color: "var(--text-3)" }}
              >
                <Dot state="warn" pulse /> Loading full record…
              </p>
            ) : picked.data ? (
              <ProfileCard
                profile={picked.data as Profile}
                fromCache
                onRefresh={() => run(true)}
                refreshing={busy}
              />
            ) : (
              <p className="text-sm" style={{ color: "var(--text-2)" }}>
                That record could not be retrieved from the register just now.
              </p>
            )
          ) : null}
        </div>
      )}
    </div>
  );
}
