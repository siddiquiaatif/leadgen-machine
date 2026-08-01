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
import { PageHeader, EmptyState } from "@/components/leadline/SwissBits";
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
} from "lucide-react";

/* ------------------------------------------------------------------ *
 * Verified Company Lookup
 *
 * Design rule for this page: nothing is shown as a fact unless the
 * government register published it. Every value carries where it came from
 * and how old it is, and anything the register does not publish is labelled
 * "not published" rather than left looking empty-but-true.
 * ------------------------------------------------------------------ */

type LookupResult = Awaited<ReturnType<ReturnType<typeof trpc.registry.lookup.useMutation>["mutateAsync"]>>;
type Profile = NonNullable<LookupResult["profile"]>;
type Field = { value: unknown; provenance: string; source: string; note?: string };

const JURISDICTIONS = [
  { value: "auto", label: "Detect from location" },
  { value: "IN", label: "India — MCA" },
  { value: "GB", label: "United Kingdom — Companies House" },
  { value: "FR", label: "France — INSEE / RNE" },
  { value: "NO", label: "Norway — Brønnøysund" },
  { value: "FI", label: "Finland — PRH" },
  { value: "CZ", label: "Czech Republic — ARES" },
] as const;

type Jur = "IN" | "GB" | "FR" | "NO" | "FI" | "CZ";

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
    <div className={`border ${blocked ? "border-primary/50 bg-primary/5" : "border-border"}`}>
      <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono-label text-[10px]">OUTBOUND USE</p>
        <span
          className={`font-mono-label text-[9px] px-1.5 py-0.5 ${
            blocked ? "bg-primary text-primary-foreground" : "bg-foreground text-background"
          }`}
        >
          {blocked ? "DO NOT MARKET" : "MARKETABLE"}
        </span>
      </div>
      <div className="p-4 space-y-3">
        <div className="flex gap-2.5">
          {blocked ? (
            <Ban className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          ) : (
            <Scale className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <p className="text-sm leading-relaxed">{m.basis}</p>
        </div>
        {m.suppressed ? (
          <p className="text-xs leading-relaxed border-l-2 border-primary pl-3">
            This record carries the register's own marketing-protection flag. It must not enter a prospect list, be
            exported, or be emailed, regardless of any other field on this page.
          </p>
        ) : null}
        <div className="pt-2 border-t border-border space-y-1">
          <p className="font-mono-label text-[10px] text-muted-foreground">LICENCE</p>
          <p className="text-xs">
            {m.licenceUrl ? (
              <a
                href={m.licenceUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="underline hover:text-primary transition-colors"
              >
                {m.licence}
              </a>
            ) : (
              m.licence
            )}
          </p>
          <p className="text-[11px] text-muted-foreground leading-relaxed pt-1">{m.attribution}</p>
        </div>
      </div>
    </div>
  );
}

function ProvenanceChip({ provenance }: { provenance: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    registry: { label: "REGISTRY", cls: "bg-foreground text-background" },
    derived: { label: "DERIVED", cls: "border border-border text-muted-foreground" },
    not_published: { label: "NOT PUBLISHED", cls: "border border-dashed border-border text-muted-foreground" },
  };
  const s = map[provenance] || map.not_published;
  return <span className={`font-mono-label text-[9px] px-1.5 py-0.5 shrink-0 ${s.cls}`}>{s.label}</span>;
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-foreground transition-colors"
      title="Copy"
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
    <div className="py-2.5 border-b border-border last:border-0">
      <div className="flex items-start justify-between gap-3">
        <p className="font-mono-label text-[10px] text-muted-foreground pt-0.5">{label}</p>
        <ProvenanceChip provenance={field.provenance} />
      </div>
      {published ? (
        <div className="flex items-start gap-2 mt-1">
          <p className={`text-sm break-words ${mono ? "font-mono text-[13px]" : ""}`}>{text}</p>
          {text ? <span className="pt-0.5"><CopyButton text={text} /></span> : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground italic mt-1">{field.note || "Not published by this register."}</p>
      )}
      {published && field.note ? (
        <p className="text-[11px] text-muted-foreground mt-1">{field.note}</p>
      ) : null}
    </div>
  );
}

function DecisionMakerPanel({ profile }: { profile: Profile }) {
  const dm = profile.decisionMaker;
  return (
    <div className="border border-border">
      <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-3">
        <p className="font-mono-label text-[10px]">DECISION-MAKER</p>
        {dm.found ? (
          <span className="font-mono-label text-[9px] px-1.5 py-0.5 bg-foreground text-background">
            REGISTRY-VERIFIED
          </span>
        ) : (
          <span className="font-mono-label text-[9px] px-1.5 py-0.5 border border-dashed border-border text-muted-foreground">
            NONE ESTABLISHED
          </span>
        )}
      </div>
      <div className="p-4">
        {dm.found ? (
          <>
            <div className="flex items-start gap-2">
              <p className="text-lg font-medium leading-tight">{dm.name}</p>
              {dm.name ? <span className="pt-1.5"><CopyButton text={dm.name} /></span> : null}
            </div>
            {dm.role ? (
              <p className="font-mono-label text-[10px] text-muted-foreground mt-1 uppercase">{dm.role}</p>
            ) : null}
            {dm.appointedOn ? (
              <p className="text-xs text-muted-foreground mt-2">Appointed {dm.appointedOn}</p>
            ) : null}
            <p className="text-xs text-muted-foreground mt-3 leading-relaxed border-l-2 border-border pl-3">
              {dm.caveat}
            </p>
            {dm.alternates.length ? (
              <div className="mt-4 pt-3 border-t border-border">
                <p className="font-mono-label text-[10px] text-muted-foreground mb-2">
                  OTHER CURRENT OFFICERS ({dm.alternates.length})
                </p>
                <ul className="space-y-1.5">
                  {dm.alternates.map(a => (
                    <li key={a.name} className="text-sm flex flex-wrap items-baseline gap-x-2">
                      <span>{a.name}</span>
                      {a.role ? (
                        <span className="font-mono-label text-[9px] text-muted-foreground uppercase">{a.role}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex gap-3">
            <ShieldAlert className="h-4 w-4 text-primary shrink-0 mt-0.5" />
            <p className="text-sm text-muted-foreground leading-relaxed">{dm.reason}</p>
          </div>
        )}
      </div>
    </div>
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
      <div className="border border-border">
        <div className="px-4 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Landmark className="h-3.5 w-3.5" />
            <p className="font-mono-label text-[10px]">{profile.sourceLabel}</p>
          </div>
          <div className="flex items-center gap-2">
            {typeof matchScore === "number" ? (
              <span className="font-mono-label text-[9px] px-1.5 py-0.5 border border-border text-muted-foreground">
                MATCH {matchScore}
              </span>
            ) : null}
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing} className="h-7">
              <RefreshCw className={`h-3 w-3 mr-1.5 ${refreshing ? "animate-spin" : ""}`} />
              <span className="font-mono-label text-[10px]">RE-CHECK</span>
            </Button>
          </div>
        </div>
        <div className="p-4">
          <h2 className="swiss-heading text-2xl leading-tight">{profile.legalName}</h2>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="font-mono text-[12px] text-muted-foreground">{profile.registryNumber}</span>
            <CopyButton text={profile.registryNumber} />
            <span className="font-mono-label text-[9px] px-1.5 py-0.5 border border-border text-muted-foreground">
              {profile.jurisdictionLabel}
            </span>
          </div>

          {profile.matchWording ? (
            <p className="text-[11px] text-muted-foreground mt-2">{profile.matchWording}</p>
          ) : null}

          {profile.matchedFormerName ? (
            <div className="flex gap-2.5 mt-4 border border-border p-3">
              <HistoryIcon className="h-4 w-4 shrink-0 mt-0.5" />
              <p className="text-xs leading-relaxed">
                Matched on the former name <span className="font-medium">{profile.matchedFormerName}</span>. The name
                currently on the register is <span className="font-medium">{profile.legalName}</span>.
              </p>
            </div>
          ) : null}

          {profile.freshnessWarning ? (
            <div className="flex gap-2.5 mt-4 border border-primary/40 bg-primary/5 p-3">
              <AlertTriangle className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <p className="text-xs leading-relaxed">{profile.freshnessWarning}</p>
            </div>
          ) : null}

          {fromCache ? (
            <p className="text-[11px] text-muted-foreground mt-3">
              Served from our stored copy of the register
              {cachedAt ? `, fetched ${new Date(cachedAt).toLocaleString()}` : ""}. Use RE-CHECK for a live call.
            </p>
          ) : null}

          {matchReasons?.length ? (
            <div className="mt-4 pt-3 border-t border-border">
              <p className="font-mono-label text-[10px] text-muted-foreground mb-1.5">WHY THIS IS THE MATCH</p>
              <ul className="space-y-1">
                {matchReasons.map(r => (
                  <li key={r} className="text-xs text-muted-foreground">— {r}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {profile.formerNames?.length ? (
            <div className="mt-4 pt-3 border-t border-border">
              <p className="font-mono-label text-[10px] text-muted-foreground mb-1.5">
                FORMER NAMES ON THE REGISTER ({profile.formerNames.length})
              </p>
              <ul className="space-y-1">
                {profile.formerNames.map(n => (
                  <li key={`${n.name}-${n.from ?? ""}`} className="text-xs text-muted-foreground">
                    — {n.name}
                    {n.from || n.to ? ` (${n.from ?? "?"} → ${n.to ?? "present"})` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>

      <MarketabilityPanel profile={profile} />

      <DecisionMakerPanel profile={profile} />

      {/* Register fields */}
      <div className="border border-border">
        <div className="px-4 py-2.5 border-b border-border">
          <p className="font-mono-label text-[10px]">AS FILED WITH THE REGISTER</p>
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
      </div>

      {/* What this register cannot tell you */}
      {profile.registerLimitations.length ? (
        <div className="border border-border">
          <div className="px-4 py-2.5 border-b border-border">
            <p className="font-mono-label text-[10px]">WHAT THIS REGISTER DOES NOT PUBLISH</p>
          </div>
          <ul className="p-4 space-y-2">
            {profile.registerLimitations.map(l => (
              <li key={l} className="text-xs text-muted-foreground leading-relaxed flex gap-2">
                <span className="text-primary">—</span>
                <span>{l}</span>
              </li>
            ))}
          </ul>
        </div>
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

  const busy = lookup.isPending;

  return (
    <div className="p-5 md:p-8 max-w-5xl">
      <PageHeader
        title="Verified Company Lookup"
        subtitle="One company, one decision-maker, straight from the official government register — with the source and date attached to every field"
      />

      {/* Search */}
      <div className="border border-border p-4 md:p-5 mb-6">
        <div className="grid gap-4 md:grid-cols-[1.5fr_1fr_1fr]">
          <div>
            <Label className="font-mono-label text-[10px] text-muted-foreground">COMPANY NAME</Label>
            <Input
              value={companyName}
              onChange={e => setCompanyName(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") run(false);
              }}
              placeholder="e.g. Monzo Bank Limited"
              maxLength={300}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label className="font-mono-label text-[10px] text-muted-foreground">CITY / STATE (OPTIONAL)</Label>
            <Input
              value={region}
              onChange={e => setRegion(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") run(false);
              }}
              placeholder="e.g. London, Delhi, Paris"
              maxLength={120}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label className="font-mono-label text-[10px] text-muted-foreground">REGISTER</Label>
            <Select value={jurisdiction} onValueChange={setJurisdiction}>
              <SelectTrigger className="mt-1.5">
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
          <Button onClick={() => run(false)} disabled={busy}>
            <Search className="h-3.5 w-3.5 mr-2" />
            <span className="font-mono-label text-[11px]">{busy ? "CHECKING REGISTER…" : "LOOK UP"}</span>
          </Button>
          <p className="text-[11px] text-muted-foreground">
            The location decides which national register is queried. Nothing is guessed: if the country cannot be
            established, you will be asked.
          </p>
        </div>

        {availability.data?.some(a => !a.available) ? (
          <div className="mt-4 pt-3 border-t border-border">
            <p className="font-mono-label text-[10px] text-muted-foreground mb-1.5">REGISTERS CURRENTLY UNAVAILABLE</p>
            <ul className="space-y-1">
              {availability.data
                .filter(a => !a.available)
                .map(a => (
                  <li key={a.jurisdiction} className="text-xs text-muted-foreground">
                    — {a.label} ({a.sourceRegister}): {a.reason}
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
      </div>

      {/* Results */}
      {busy ? (
        <div className="border border-border p-10 text-center">
          <p className="font-mono-label text-[10px] text-muted-foreground animate-pulse">
            QUERYING THE OFFICIAL REGISTER…
          </p>
        </div>
      ) : !result ? (
        <EmptyState
          title="No lookup yet"
          description="Search a company to see exactly what its national register publishes about it — and exactly what it does not."
        />
      ) : result.outcome === "matched" && result.profile ? (
        <ProfileCard
          profile={result.profile}
          matchScore={result.matchScore}
          matchReasons={result.matchReasons}
          fromCache={result.fromCache}
          cachedAt={result.cachedAt}
          onRefresh={() => run(true)}
          refreshing={busy}
        />
      ) : (
        <div className="space-y-5">
          <div className="border border-border p-4 md:p-5">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <div>
                <p className="font-mono-label text-[10px] mb-1.5">
                  {result.outcome === "needs_review"
                    ? "NEEDS YOUR CONFIRMATION"
                    : result.outcome === "jurisdiction_unknown"
                      ? "COUNTRY NOT ESTABLISHED"
                      : result.outcome === "unavailable"
                        ? "REGISTER UNAVAILABLE"
                        : "NO VERIFIED MATCH"}
                </p>
                <p className="text-sm leading-relaxed">{result.explanation}</p>
              </div>
            </div>
          </div>

          {result.candidates.length ? (
            <div className="border border-border">
              <div className="px-4 py-2.5 border-b border-border">
                <p className="font-mono-label text-[10px]">
                  CANDIDATES ON THE REGISTER ({result.candidates.length})
                </p>
              </div>
              <ul>
                {result.candidates.map(c => (
                  <li key={c.registryNumber} className="px-4 py-3 border-b border-border last:border-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{c.legalName}</p>
                        <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                          {c.registryNumber} · {c.status}
                          {c.incorporationDate ? ` · inc. ${c.incorporationDate}` : ""}
                        </p>
                        {c.registeredAddress ? (
                          <p className="text-xs text-muted-foreground mt-1 break-words">{c.registeredAddress}</p>
                        ) : null}
                        {c.reasons.length ? (
                          <p className="text-[11px] text-muted-foreground mt-1.5">{c.reasons.join(" · ")}</p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-label text-[9px] px-1.5 py-0.5 border border-border text-muted-foreground">
                          {c.score}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7"
                          onClick={() => setPickedNumber(c.registryNumber)}
                        >
                          <span className="font-mono-label text-[10px]">THIS ONE</span>
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {pickedNumber ? (
            picked.isLoading ? (
              <p className="font-mono-label text-[10px] text-muted-foreground animate-pulse">LOADING FULL RECORD…</p>
            ) : picked.data ? (
              <ProfileCard
                profile={picked.data as Profile}
                fromCache
                onRefresh={() => run(true)}
                refreshing={busy}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                That record could not be retrieved from the register just now.
              </p>
            )
          ) : null}
        </div>
      )}
    </div>
  );
}
