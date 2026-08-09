import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { ScoreBadge, MeetingBadge, SourceTag } from "@/components/leadline/SwissBits";
import {
  Badge as TBadge,
  Dot,
  EmptyState,
  Metric,
  NO_VALUE,
  PageHeader,
  Panel,
  SectionLabel,
  Skeleton as TSkeleton,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowLeft, Calendar, Copy, Mail, MessageSquare, RotateCcw, Search, Send, ShieldCheck, Sparkles, Trash2, Wand2 } from "lucide-react";
import { PIPELINE_STAGES, MEETING_STATUS_LABELS, type StageKey, type MeetingStatusKey } from "../../../shared/leadgen";
import type { OutreachMessage } from "../../../drizzle/schema";
import {
  QuotaKeyPrompt,
  StaleQuotaNotice,
  shouldPromptForKey,
  shouldShowStaleQuotaNotice,
} from "@/components/leadline/QuotaKeyPrompt";
import { parseVerifiedExtractError } from "@shared/extractError";

type EnrichedContact = {
  emails: { value: string; source: string }[];
  phones: { value: string; source: string }[];
  management: { name: string; title: string; source: string }[];
  summary: string;
  foundOnWeb: boolean;
  enrichedAt: string;
};

type VerificationStatus = "verified" | "risky" | "invalid";

/**
 * How far verification actually got. Mirrors the server's EmailConfidence.
 * `domain_only` is the common case here: the domain accepts mail but this
 * specific mailbox was never confirmed, because mailbox-level SMTP probing
 * requires outbound port 25 which is blocked in this environment. The UI must
 * never render that as "Verified".
 */
type EmailConfidence = "mailbox_confirmed" | "domain_only" | "catch_all" | "failed";

type VerifiedEmail = {
  value: string;
  status: VerificationStatus;
  reason: string;
  method: string;
  confidence?: EmailConfidence;
  onCompanyDomain: boolean;
  isRoleAddress: boolean;
  source: string;
  /** Deliverability grade; `confirmed_*` only ever comes from a real send. */
  grade?: string;
  evidenceBasis?: "real_send" | "dns_assessment" | "none";
  provenStatement?: string;
  suppressed?: boolean;
};

type VerifiedPhone = {
  value: string;
  normalized: string;
  status: VerificationStatus;
  reason: string;
  kind: "mobile" | "landline" | "unknown";
  source: string;
};

type VerifiedPerson = {
  name: string;
  title: string;
  role: "founder" | "current" | "both";
  since: string;
  emails: VerifiedEmail[];
  phones: VerifiedPhone[];
  linkedinUrl: string;
  source: string;
  /** How the name/title pair was obtained — the basis for trusting the record. */
  evidence?: "registry_filing" | "first_party_page" | "page_text" | "model";
  /** Director Identification Number; only ever present on a registry filing. */
  din?: string;
  /** URL the pair was literally read from. Absent for model-asserted people. */
  evidenceUrl?: string;
  /** When that page was retrieved (epoch ms) — lets us date the claim honestly. */
  retrievedAt?: number;
};

type RegistryIdentity = {
  lei?: string;
  legalName?: string;
  country?: string;
  registeredAs?: string;
  legalAddress?: string;
  entityStatus?: string;
  registrationStatus?: string;
  legalForm?: string;
  corroborationLevel?: string;
  lastUpdated?: string;
  source: string;
  attribution?: string;
  harvestedIds?: { value: string; source: string }[];
};

type VerifiedExtract = {
  companyDomain: string;
  legalName: string;
  registry?: RegistryIdentity;
  /**
   * Set when an AI classification pass could not run (typically provider rate
   * limiting). The deterministic legs still produced results, so the extract is
   * usable but incomplete — and the difference matters, because an empty people
   * list then means "not classified", not "no officers exist".
   */
  degraded?: string;
  people: VerifiedPerson[];
  companyEmails: VerifiedEmail[];
  companyPhones: VerifiedPhone[];
  summary: string;
  stats: {
    verifiedEmails: number;
    riskyEmails: number;
    /** Only count that means a mailbox was truly proven to exist. */
    confirmedMailboxes?: number;
    /** Domain accepts mail but the mailbox is unproven. */
    domainOnlyEmails?: number;
    verifiedPhones: number;
    people: number;
  };
  extractedAt: number;
};

function parseEnrichment(raw: string | null | undefined): EnrichedContact | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    if (p && Array.isArray(p.emails) && Array.isArray(p.phones) && Array.isArray(p.management)) return p as EnrichedContact;
    return null;
  } catch {
    return null;
  }
}

function parseVerifiedExtract(raw: string | null | undefined): VerifiedExtract | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    if (p && Array.isArray(p.people) && Array.isArray(p.companyEmails) && Array.isArray(p.companyPhones)) {
      return p as VerifiedExtract;
    }
    return null;
  } catch {
    return null;
  }
}

const ROLE_LABEL: Record<VerifiedPerson["role"], string> = {
  founder: "Founding director",
  current: "Current director",
  both: "Founder & current director",
};

/* How a person's name/title was obtained, rendered so the weakest tier is
   visibly the weakest. The distinction matters more than the name itself: a
   filed officer carries a DIN and the register records cessation, so currency
   can be claimed; a model-asserted name carries nothing and cannot be. */
const EVIDENCE_TIER: Record<
  NonNullable<VerifiedPerson["evidence"]>,
  { label: string; role: "ok" | "accent" | "warn" | "muted"; glyph: string; ghost: boolean; note: string }
> = {
  registry_filing: {
    label: "Registry filing",
    role: "ok",
    glyph: "\u25C6",
    ghost: false,
    note: "Filed with the national company register, carrying a DIN. The register records departures as well as appointments, so this is the only tier where a current-role claim is meaningful.",
  },
  first_party_page: {
    label: "Company's own page",
    role: "accent",
    glyph: "\u25CF",
    ghost: false,
    note: "Read off a board or leadership page on the company's own domain. Companies remove departed people from their own board pages, so this is self-updating — but nothing proves when it was last revised.",
  },
  page_text: {
    label: "Seen on a page",
    role: "warn",
    glyph: "\u25CB",
    ghost: true,
    note: "Read verbatim off a third-party page. The name was literally present, but the page may be years out of date.",
  },
  model: {
    label: "AI-asserted — uncited",
    role: "muted",
    glyph: "\u25B3",
    ghost: true,
    note: "Asserted by the language model with no page to point at. It may be correct, or it may have come from an unrelated company on a contaminated aggregator page. Treat as a lead to check, not a fact.",
  },
};

function EvidenceBadge({ person }: { person: VerifiedPerson }) {
  const tier = EVIDENCE_TIER[person.evidence ?? "model"];
  return (
    <TBadge role={tier.role} ghost={tier.ghost} glyph={tier.glyph} title={tier.note}>
      {tier.label}
    </TBadge>
  );
}

/* Officer records have no observable expiry, so the honest thing is to date the
   retrieval rather than imply a live check. */
function ProvenanceLine({ person }: { person: VerifiedPerson }) {
  const parts: string[] = [];
  if (person.din) parts.push(`DIN ${person.din}`);
  if (person.retrievedAt) {
    parts.push(
      `as published on ${new Date(person.retrievedAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })}`
    );
  }
  if (parts.length === 0 && !person.source) return null;
  return (
    <p className="text-[8px] mt-1 break-words" style={{ color: "var(--text-3)" }}>
      {parts.join(" \u00b7 ")}
      {parts.length > 0 && person.evidenceUrl && " \u00b7 "}
      {person.evidenceUrl && (
        <a href={person.evidenceUrl} target="_blank" rel="noreferrer" className="link-t break-all">
          source page
        </a>
      )}
      {!person.evidenceUrl && person.source && `${parts.length > 0 ? " \u00b7 " : ""}${person.source}`}
    </p>
  );
}

function StatusChip({ status, title }: { status: VerificationStatus; title?: string }) {
  const verified = status === "verified";
  return (
    <TBadge role={verified ? "ok" : "warn"} glyph={verified ? "\u2713" : "\u25B3"} title={title}>
      {verified ? "Verified" : "Risky"}
    </TBadge>
  );
}

/**
 * Email chip driven by `confidence`, not `status`.
 *
 * Only a real send outcome or an SMTP RCPT confirmation can justify the word
 * "confirmed". A passing DNS/MX check earns "Domain OK" and an explicit tooltip
 * saying the mailbox itself is unproven — anything stronger would be a lie.
 */
function EmailEvidenceChip({ email }: { email: VerifiedEmail }) {
  // A real send outcome always outranks any DNS-derived label.
  if (email.grade === "confirmed_deliverable") {
    return (
      <TBadge
        role="ok"
        glyph="\u2713"
        title={email.provenStatement ?? "A real send to this address was delivered."}
      >
        Send confirmed
      </TBadge>
    );
  }
  if (email.suppressed || email.grade === "confirmed_invalid") {
    return (
      <TBadge
        role="err"
        glyph="\u2715"
        title={email.provenStatement ?? "A real send to this address hard-bounced — do not email it again."}
      >
        Bounced
      </TBadge>
    );
  }

  const confidence: EmailConfidence =
    email.confidence ?? (email.status === "invalid" ? "failed" : "domain_only");

  /* Evidence strength maps to role, and the glyph carries it in the mono theme:
     only a proven mailbox earns a tick; an unproven one is explicitly dashed. */
  const spec: Record<
    EmailConfidence,
    { label: string; role: "ok" | "warn" | "err" | "muted"; glyph: string; ghost: boolean; note: string }
  > = {
    mailbox_confirmed: {
      label: "Mailbox confirmed",
      role: "ok",
      glyph: "\u2713",
      ghost: false,
      note: "The receiving mail server confirmed this specific mailbox exists.",
    },
    domain_only: {
      label: "Domain OK",
      role: "muted",
      glyph: "\u25CB",
      ghost: true,
      note: "The domain accepts mail, but this mailbox itself was not confirmed. Mailbox-level checks are not possible from this server.",
    },
    catch_all: {
      label: "Catch-all",
      role: "warn",
      glyph: "\u2248",
      ghost: true,
      note: "The domain accepts every address, so nothing specific can be proven about this one.",
    },
    failed: {
      label: "Invalid",
      role: "err",
      glyph: "\u2715",
      ghost: false,
      note: "Syntax or domain check failed — this address cannot receive mail.",
    },
  };

  const s = spec[confidence];
  return (
    <TBadge
      role={s.role}
      ghost={s.ghost}
      glyph={s.glyph}
      title={email.reason ? `${s.note} — ${email.reason}` : s.note}
    >
      {s.label}
    </TBadge>
  );
}

function CopyBtn({ value, label }: { value: string; label: string }) {
  return (
    <button
      type="button"
      aria-label={`Copy ${value}`}
      className="ml-1.5 align-middle transition-colors"
      style={{ color: "var(--text-3)" }}
      onMouseEnter={e => (e.currentTarget.style.color = "var(--accent-t)")}
      onMouseLeave={e => (e.currentTarget.style.color = "var(--text-3)")}
      onClick={() => { navigator.clipboard.writeText(value); toast.success(`${label} copied`); }}
    >
      <Copy className="h-3 w-3 inline" />
    </button>
  );
}

function VerifiedEmailRow({ email }: { email: VerifiedEmail }) {
  return (
    <li className="text-xs break-all" style={{ color: "var(--text-2)" }}>
      <a href={`mailto:${email.value}`} className="link-t">{email.value}</a>
      <CopyBtn value={email.value} label="Email" />
      <span className="ml-1.5"><EmailEvidenceChip email={email} /></span>
      {email.onCompanyDomain && (
        <span className="ml-1 text-[8px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>own domain</span>
      )}
      {email.isRoleAddress && (
        <span
          className="ml-1 text-[8px] uppercase tracking-[0.14em]"
          style={{ color: "var(--text-3)" }}
          title="A shared inbox (info@, sales@, etc.) rather than a named person — deliverable, but not a decision-maker's own address."
        >
          shared inbox
        </span>
      )}
      {email.source && <span style={{ color: "var(--text-3)" }}> — {email.source}</span>}
      {email.suppressed && (
        <p className="text-[8px] uppercase tracking-[0.14em] mt-0.5" style={{ color: "var(--err)" }}>
          Suppressed — sending to this address is blocked
        </p>
      )}
    </li>
  );
}

function VerifiedPhoneRow({ phone }: { phone: VerifiedPhone }) {
  return (
    <li className="text-xs break-all" style={{ color: "var(--text-2)" }}>
      <a href={`tel:${(phone.normalized || phone.value).replace(/[^+\d]/g, "")}`} className="link-t">{phone.value}</a>
      <CopyBtn value={phone.value} label="Phone" />
      <span className="ml-1.5"><StatusChip status={phone.status} title={phone.reason} /></span>
      {phone.kind !== "unknown" && (
        <span className="ml-1 text-[8px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>{phone.kind}</span>
      )}
      {phone.source && <span style={{ color: "var(--text-3)" }}> — {phone.source}</span>}
    </li>
  );
}

function verifiedExtractToText(v: VerifiedExtract): string {
  const lines: string[] = [];
  for (const p of v.people) {
    /* The evidence tier travels with the row: a name pasted into a spreadsheet
       without it looks identical whether it came from a statutory filing or a
       model guess, which is exactly the confusion the tiering exists to stop. */
    const tier = EVIDENCE_TIER[p.evidence ?? "model"].label;
    lines.push(
      `${p.name}\t${p.title || "—"}\t${ROLE_LABEL[p.role]}${p.since ? ` (since ${p.since})` : ""}\t${tier}${p.din ? ` DIN ${p.din}` : ""}`
    );
    for (const e of p.emails) lines.push(`\t${e.value}\t${e.status}`);
    for (const ph of p.phones) lines.push(`\t${ph.value}\t${ph.status}`);
  }
  for (const e of v.companyEmails) lines.push(`${e.value}\t${e.status}\t${e.source}`);
  for (const ph of v.companyPhones) lines.push(`${ph.value}\t${ph.status}\t${ph.source}`);
  return lines.join("\n");
}

function OutreachEditor({ msg, onInvalidate }: { msg: OutreachMessage; onInvalidate: () => void }) {
  const [subject, setSubject] = useState(msg.subject ?? "");
  const [body, setBody] = useState(msg.body);
  const [dirty, setDirty] = useState(false);

  const updateMutation = trpc.leadgen.outreach.updateMessage.useMutation({
    onSuccess: () => { onInvalidate(); setDirty(false); toast.success("Message saved"); },
    onError: e => toast.error(e.message),
  });
  const sentMutation = trpc.leadgen.outreach.markSent.useMutation({
    onSuccess: (r: { ok: boolean; delivery?: string }) => {
      onInvalidate();
      if (r?.delivery === "resend") {
        toast.success("Email delivered via Resend");
      } else if (msg.channel === "email") {
        toast.success("Marked as sent (not emailed — sender not configured or lead has no email address)");
      } else {
        toast.success("Marked as sent");
      }
    },
    onError: e => toast.error(e.message),
  });
  const repliedMutation = trpc.leadgen.outreach.markReplied.useMutation({
    onSuccess: () => { onInvalidate(); toast.success("Reply recorded — follow-ups stopped"); },
    onError: e => toast.error(e.message),
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <TBadge
          role={msg.status === "replied" ? "ok" : msg.status === "sent" ? "accent" : "muted"}
          ghost={msg.status === "draft"}
          glyph={msg.status === "replied" ? "\u21B5" : msg.status === "sent" ? "\u2192" : "\u25AB"}
          title={
            msg.status === "replied"
              ? "This lead replied to this message"
              : msg.status === "sent"
                ? "This message has been sent"
                : "Draft — not sent yet"
          }
        >
          {msg.status === "replied" ? "Replied" : msg.status === "sent" ? "Sent" : "Draft"}
        </TBadge>
        {msg.sentAt && (
          <span className="text-[9px] uppercase tracking-[0.14em] tabular-nums" style={{ color: "var(--text-3)" }}>
            Sent {new Date(msg.sentAt).toLocaleString()}
          </span>
        )}
      </div>
      {msg.channel === "email" && (
        <Input
          value={subject}
          onChange={e => { setSubject(e.target.value); setDirty(true); }}
          placeholder="Subject"
          className="font-semibold text-xs"
        />
      )}
      <Textarea
        rows={msg.channel === "email" ? 9 : 5}
        className="text-xs leading-relaxed"
        value={body}
        onChange={e => { setBody(e.target.value); setDirty(true); }}
      />
      <div className="flex flex-wrap gap-2">
        {dirty && (
          <Button
            size="sm" variant="outline" className="h-8 text-[10px] uppercase tracking-[0.18em]"
            disabled={updateMutation.isPending}
            onClick={() => updateMutation.mutate({ id: msg.id, subject: msg.channel === "email" ? subject : undefined, body })}
          >
            {updateMutation.isPending ? "Saving…" : "Save edits"}
          </Button>
        )}
        {msg.status === "draft" && (
          <Button
            size="sm" className="h-8 text-[10px] uppercase tracking-[0.18em]"
            disabled={sentMutation.isPending}
            onClick={() => sentMutation.mutate({ id: msg.id })}
          >
            <Send className="h-3 w-3 mr-1" /> Mark sent
          </Button>
        )}
        {msg.status === "sent" && (
          <Button
            size="sm" variant="outline" className="h-8 text-[10px] uppercase tracking-[0.18em]"
            disabled={repliedMutation.isPending}
            onClick={() => repliedMutation.mutate({ id: msg.id })}
          >
            <MessageSquare className="h-3 w-3 mr-1" /> Mark replied
          </Button>
        )}
      </div>
    </div>
  );
}

export default function LeadDetailPage() {
  const [, params] = useRoute("/leads/:id");
  const [, setLocation] = useLocation();
  const leadId = Number(params?.id);
  const utils = trpc.useUtils();

  const { data: lead, isLoading } = trpc.leadgen.leads.get.useQuery(
    { id: leadId },
    {
      enabled: !!leadId,
      // Poll while background contact research is running so results appear when done
      refetchInterval: q =>
        q.state.data?.enrichmentStatus === "enriching" || q.state.data?.verifiedExtractStatus === "extracting"
          ? 4000
          : false,
    },
  );
  const { data: messages } = trpc.leadgen.outreach.list.useQuery({ leadId }, { enabled: !!leadId });
  const { data: steps } = trpc.leadgen.sequences.list.useQuery({ leadId }, { enabled: !!leadId });
  // Only fetched to answer "was today a quota-refusal day?" for the inline key
  // prompt. Kept cheap and non-blocking — a stale or missing answer merely hides
  // the prompt, it never blocks the page.
  const { data: myUsage } = trpc.leadgen.settings.getMyUsage.useQuery(undefined, { staleTime: 60_000 });

  /*
   * Provider/key state for the inline quota prompt. Read here rather than
   * derived from the failure text alone because the stored text cannot tell us
   * whether capacity exists NOW — only this can. Same cheap, non-blocking
   * treatment as the usage meter above.
   */
  const { data: aiConfig } = trpc.leadgen.settings.getAiConfig.useQuery(undefined, {
    staleTime: 60_000,
  });

  // While something is running, ask the server whether the run is actually alive.
  // A status of "extracting" only proves the run STARTED; if the process that was
  // doing the work died, nothing will ever change that status, and the spinner
  // below would otherwise keep promising a result that is not coming.
  const runIsActive =
    lead?.researchStatus === "researching" ||
    lead?.enrichmentStatus === "enriching" ||
    lead?.verifiedExtractStatus === "extracting";
  const { data: stuck } = trpc.leadgen.bulkActions.stuckRuns.useQuery(undefined, {
    enabled: !!leadId && runIsActive,
    refetchInterval: runIsActive ? 8000 : false,
  });
  const staleRun = stuck?.runs.find(r => r.leadId === leadId && r.stale);

  const sweepMutation = trpc.leadgen.bulkActions.sweepStuckRuns.useMutation({
    onSuccess: r => {
      utils.leadgen.bulkActions.stuckRuns.invalidate();
      invalidateAll();
      toast.success(
        r.failed > 0
          ? "Interrupted run cleared — you can start it again now"
          : "Nothing to clear — the run still looks active",
      );
    },
    onError: e => toast.error(e.message),
  });

  const invalidateAll = () => {
    utils.leadgen.leads.get.invalidate({ id: leadId });
    utils.leadgen.leads.list.invalidate();
    utils.leadgen.outreach.list.invalidate({ leadId });
    utils.leadgen.sequences.list.invalidate({ leadId });
    utils.leadgen.analytics.overview.invalidate();
    utils.leadgen.analytics.activities.invalidate();
  };

  const researchMutation = trpc.leadgen.research.run.useMutation({
    onSuccess: r => { invalidateAll(); toast.success(`Research complete — scored ${r.score.toUpperCase()} (${r.value})`); },
    onError: e => toast.error(e.message),
  });
  const outreachMutation = trpc.leadgen.outreach.generate.useMutation({
    onSuccess: () => { invalidateAll(); toast.success("Outreach generated for email, LinkedIn & SMS"); },
    onError: e => toast.error(e.message),
  });
  const sequenceMutation = trpc.leadgen.sequences.start.useMutation({
    onSuccess: () => { invalidateAll(); toast.success("Sequence started — Day 1 sent, Day 3 & Day 7 scheduled"); },
    onError: e => toast.error(e.message),
  });
  const stepRepliedMutation = trpc.leadgen.sequences.markStepReplied.useMutation({
    onSuccess: () => { invalidateAll(); toast.success("Reply recorded — remaining steps stopped"); },
    onError: e => toast.error(e.message),
  });
  const stageMutation = trpc.leadgen.leads.setStage.useMutation({
    onSuccess: () => { invalidateAll(); toast.success("Stage updated"); },
    onError: e => toast.error(e.message),
  });
  const meetingGenMutation = trpc.leadgen.meetings.generateRequest.useMutation({
    onSuccess: () => { invalidateAll(); toast.success("Meeting request generated"); },
    onError: e => toast.error(e.message),
  });
  const meetingStatusMutation = trpc.leadgen.meetings.setStatus.useMutation({
    onSuccess: () => { invalidateAll(); toast.success("Meeting status updated"); },
    onError: e => toast.error(e.message),
  });
  const deleteMutation = trpc.leadgen.leads.remove.useMutation({
    onSuccess: () => { utils.leadgen.leads.list.invalidate(); toast.success("Lead deleted"); setLocation("/leads"); },
    onError: e => toast.error(e.message),
  });
  const enrichMutation = trpc.leadgen.enrichment.run.useMutation({
    onSuccess: () => {
      invalidateAll();
      toast.success("Deep contact research started — results appear here in 1–2 minutes");
    },
    onError: e => { invalidateAll(); toast.error(e.message); },
  });
  const extractMutation = trpc.leadgen.enrichment.extractVerified.useMutation({
    onSuccess: () => {
      invalidateAll();
      toast.success("Contact pipeline started — finding contacts, then verifying each one");
    },
    onError: e => { invalidateAll(); toast.error(e.message); },
  });

  // Fire a completion/failure toast when background enrichment finishes
  const prevEnrichStatus = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const status = lead?.enrichmentStatus;
    if (prevEnrichStatus.current === "enriching" && status && status !== "enriching") {
      if (status === "done") {
        const e = parseEnrichment(lead?.contactEnrichment);
        const total = e ? e.emails.length + e.phones.length + e.management.length : 0;
        // Only show this toast when enrichment was triggered standalone (not as
        // step 1 of the two-step pipeline — in that case the extract toast covers it).
        if (lead?.verifiedExtractStatus !== "extracting") {
          toast.success(total > 0
            ? `Contact research done — ${e!.emails.length} email(s), ${e!.phones.length} phone(s), ${e!.management.length} decision-maker(s) found`
            : "Research finished — no verified contact details found on the web");
        }
      } else if (status === "failed" && lead?.verifiedExtractStatus !== "extracting") {
        toast.error("Contact research failed — please try again in a moment");
      }
      invalidateAll();
    }
    prevEnrichStatus.current = status;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.enrichmentStatus]);

  // Fire a completion/failure toast when background verified extraction finishes
  const prevExtractStatus = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const status = lead?.verifiedExtractStatus;
    if (prevExtractStatus.current === "extracting" && status && status !== "extracting") {
      if (status === "done") {
        const v = parseVerifiedExtract(lead?.verifiedExtract);
        toast.success(v
          ? `Pipeline complete — ${v.stats.people} decision-maker(s), ${v.stats.verifiedEmails} email(s) on a mail-accepting domain, ${v.stats.verifiedPhones} valid phone(s)`
          : "Verified extraction finished");
      } else if (status === "failed") {
        const errDetail = parseVerifiedExtractError(lead?.verifiedExtract);
        toast.error(errDetail
          ? `Extraction failed: ${errDetail.slice(0, 100)}${errDetail.length > 100 ? "…" : ""}`
          : "Verified extraction failed — please try again.");
      }
      invalidateAll();
    }
    prevExtractStatus.current = status;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.verifiedExtractStatus]);

  if (isLoading) {
    return (
      <div className="container py-6 space-y-4">
        <TSkeleton className="h-16" />
        <TSkeleton className="h-64" />
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="container py-6">
        <EmptyState
          title="Lead not found"
          description="This lead no longer exists — it was probably deleted, or the link points at another workspace."
          action={
            <Link href="/leads">
              <Button variant="outline" className="h-10 px-5 text-[10px] uppercase tracking-[0.18em]">
                Back to leads
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  const researched = lead.researchStatus === "done";
  const enrichment = parseEnrichment(lead.contactEnrichment);
  const enriching = enrichMutation.isPending || lead.enrichmentStatus === "enriching";
  const verified = parseVerifiedExtract(lead.verifiedExtract);
  // During the two-step pipeline, enrichmentStatus is "enriching" first, then
  // verifiedExtractStatus becomes "extracting".  Show the Extract button as busy
  // for the entire duration so the user sees one coherent in-progress state.
  const extracting =
    extractMutation.isPending ||
    lead.verifiedExtractStatus === "extracting" ||
    // Enrichment is running as step 1 of the pipeline (not a standalone Find Contact Info run)
    (lead.enrichmentStatus === "enriching" && lead.verifiedExtractStatus !== "none" && lead.verifiedExtractStatus !== "done");
  const extractError = parseVerifiedExtractError(lead.verifiedExtract);

  // The research step stores no failure text, only a "failed" status, so the
  // message itself cannot be pattern-matched the way extraction's can. Instead
  // ask the usage meter whether any provider actually refused calls for quota
  // today: if so a research failure is very likely the same cause, and the key
  // prompt is the useful remedy. On a day with no refusals the prompt stays
  // hidden so an ordinary failure is not misattributed to billing.
  //
  // Refusals alone are not enough, though. A day can contain both refusals and
  // successes — that is precisely what a ladder descending to a working rung
  // looks like — so counting only refusals labels a healthy day exhausted. The
  // prompt therefore also requires that the day produced NO successes.
  const refusalsToday = myUsage?.todayTotals.quotaRefusals ?? 0;
  const successesToday = myUsage?.todayTotals.successes ?? 0;
  const quotaPressure = refusalsToday > 0 && successesToday === 0;

  /*
   * Provider availability, which is a separate fact from the stored failure text.
   * `*KeyConfigured` is true when a key will serve this tenant — including the
   * platform key — so it answers "is there capacity?", while `ownKeyConfigured`
   * answers "did I paste a key?". The prompt needs both, plus the last success
   * timestamp, to tell a live exhaustion from a historical one.
   */
  const providerServing =
    (aiConfig?.geminiKeyConfigured ?? false) ||
    (aiConfig?.groqKeyConfigured ?? false) ||
    (aiConfig?.openRouterKeyConfigured ?? false);
  const extractFailurePromptArgs = {
    leadFailureText: extractError,
    ownKeyConfigured: aiConfig?.ownKeyConfigured ?? false,
    providerServing,
    failedAt: lead.verifiedExtractAt ?? null,
    lastProviderSuccessAt: aiConfig?.lastProviderSuccessAt ?? null,
  };

  return (
    <div className="container py-6 max-w-[1600px]">
      <div className="mb-4">
        <Link href="/leads">
          <Button variant="ghost" size="sm" className="h-8 -ml-2 text-[10px] uppercase tracking-[0.18em]">
            <ArrowLeft className="h-3 w-3 mr-1" /> Leads
          </Button>
        </Link>
      </div>

      <PageHeader
        eyebrow="Lead record"
        title={lead.companyName}
        subtitle={[lead.contactName, lead.jobTitle].filter(Boolean).join(" — ") || "No contact on record"}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <ScoreBadge score={lead.scoreLabel} />
            <MeetingBadge status={lead.meetingStatus} />
            <SourceTag source={lead.source} />
            <Select
              value={lead.stage}
              onValueChange={v => stageMutation.mutate({ id: lead.id, stage: v as StageKey })}
            >
              <SelectTrigger className="w-full sm:w-[170px] h-9 text-xs uppercase tracking-[0.12em]"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PIPELINE_STAGES.map(s => (
                  <SelectItem key={s.key} value={s.key} className="text-xs uppercase tracking-[0.12em]">{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="ghost" size="icon" aria-label="Delete lead"
              onClick={() => { if (confirm(`Delete lead "${lead.companyName}"?`)) deleteMutation.mutate({ id: lead.id }); }}
            >
              <Trash2 className="h-4 w-4" style={{ color: "var(--err)" }} />
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column — contact + research */}
        <div className="space-y-6">
          <SectionLabel
            actions={
              <Button
                size="sm" variant="outline" className="h-8 text-[10px] uppercase tracking-[0.18em]"
                disabled={enriching}
                onClick={() => enrichMutation.mutate({ leadId: lead.id })}
              >
                <Search className="h-3 w-3 mr-1" />
                {enriching ? "Researching…" : enrichment ? "Re-run search" : "Find contact info"}
              </Button>
            }
          >
            Contact details
          </SectionLabel>
          <Panel className="p-4 -mt-3">
            <dl className="space-y-2 text-xs">
              {[
                ["Email", lead.email],
                ["Phone", lead.phone],
                ["LinkedIn", lead.linkedinUrl],
                ["Website", lead.website],
                ["Industry", lead.industry],
                ["Size", lead.companySize],
                ["Location", lead.location],
              ].map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <dt className="kv-key w-20 shrink-0 pt-1">{k}</dt>
                  <dd className="break-all min-w-0 flex-1" style={{ color: v ? "var(--text)" : "var(--text-3)" }}>
                    {!v ? NO_VALUE
                      : k === "Phone" ? <a href={`tel:${v.replace(/[^+\d]/g, "")}`} className="link-t">{v}</a>
                      : k === "Email" ? <a href={`mailto:${v}`} className="link-t">{v}</a>
                      : (k === "LinkedIn" || k === "Website") ? <a href={v.startsWith("http") ? v : `https://${v}`} target="_blank" rel="noreferrer" className="link-t">{v}</a>
                      : v}
                  </dd>
                </div>
              ))}
            </dl>
            {lead.source === "web_search" && !lead.email && !lead.phone && !enrichment && !enriching && (
              <div className="mt-3 pt-3" style={{ borderTop: "1px solid var(--border-t)" }}>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                  This is an AI-suggested lead, so contact fields are deliberately blank — an AI guess is not evidence. Run <span className="font-bold" style={{ color: "var(--text)" }}>Find contact info</span> to search the web for real, checkable addresses and decision-makers.
                </p>
              </div>
            )}
            {lead.sourceDetail && (
              <div className="mt-3 pt-3" style={{ borderTop: "1px solid var(--border-t)" }}>
                <p className="kv-key mb-1">Source</p>
                <p className="text-[11px] break-words" style={{ color: "var(--text-2)" }}>{lead.sourceDetail}</p>
              </div>
            )}

            {enriching && (
              <div className="mt-3 pt-3 flex items-start gap-2" style={{ borderTop: "1px solid var(--border-t)" }}>
                {staleRun ? (
                  <>
                    <Dot state="err" className="mt-1" />
                    <div className="space-y-2">
                      <p className="text-[11px] leading-relaxed" style={{ color: "var(--err)" }}>
                        This contact research stopped responding{typeof staleRun.ageMs === "number" ? ` about ${Math.round(staleRun.ageMs / 60000)} minutes ago` : ""} — the
                        server restarted or scaled down while it was running, so no result is coming. Clear it to try again.
                      </p>
                      <Button
                        size="sm" variant="outline" className="h-6 px-2 text-[9px] uppercase tracking-[0.16em]"
                        disabled={sweepMutation.isPending}
                        onClick={() => sweepMutation.mutate()}
                      >
                        <RotateCcw className="h-3 w-3 mr-1" />
                        {sweepMutation.isPending ? "Clearing…" : "Clear interrupted run"}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <Dot state="warn" pulse className="mt-1" />
                    <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                      {extracting
                        ? "Step 1 of 2 — searching the web for emails, phone numbers and decision-makers. Verification follows automatically."
                        : "Searching the web for emails, phone numbers and decision-makers. This can take up to a minute; results appear here on their own."}
                    </p>
                  </>
                )}
              </div>
            )}
            {!enriching && lead.enrichmentStatus === "failed" && !enrichment && (
              <div className="mt-3 pt-3 flex items-center gap-2" style={{ borderTop: "1px solid var(--border-t)" }}>
                <Dot state="err" />
                <p className="text-[11px]" style={{ color: "var(--err)" }}>Contact research failed — web search may be temporarily unavailable. Try again in a few minutes.</p>
              </div>
            )}
            {!enriching && enrichment && (
              <div className="mt-3 pt-3 space-y-3" style={{ borderTop: "1px solid var(--border-t)" }}>
                <div className="flex items-center justify-between">
                  <p className="kv-key">Web research findings</p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm" variant="outline" className="h-6 px-2 text-[9px] uppercase tracking-[0.16em]"
                      disabled={extracting}
                      onClick={() => extractMutation.mutate({ leadId: lead.id })}
                    >
                      <ShieldCheck className="h-3 w-3 mr-1" />
                      {extracting
                        ? (lead.enrichmentStatus === "enriching" ? "Finding contacts…" : "Verifying contacts…")
                        : verified ? "Re-extract verified info" : "Extract verified info"}
                    </Button>
                    {(enrichment.emails.length > 0 || enrichment.phones.length > 0 || enrichment.management.length > 0) && (
                      <button
                        type="button"
                        className="text-[8px] uppercase tracking-[0.16em] link-t"
                        onClick={() => {
                          const lines = [
                            ...enrichment.emails.map(e => `${e.value}\t${e.source}`),
                            ...enrichment.phones.map(p => `${p.value}\t${p.source}`),
                            ...enrichment.management.map(m => `${m.name} — ${m.title}\t${m.source}`),
                          ];
                          navigator.clipboard.writeText(lines.join("\n"));
                          toast.success("All findings copied");
                        }}
                      >
                        Copy all
                      </button>
                    )}
                    <span className="text-[8px] uppercase tracking-[0.14em] tabular-nums" style={{ color: "var(--text-3)" }}>
                      {new Date(enrichment.enrichedAt).toLocaleString()}
                    </span>
                  </div>
                </div>
                {extracting && (
                  staleRun ? (
                    // The run is past the point where it could still be working.
                    // Say so plainly and offer the one action that helps, rather
                    // than leaving a spinner that resolves to nothing.
                    <div className="flex items-start gap-2">
                      <Dot state="err" className="mt-1" />
                      <div className="space-y-2">
                        <p className="text-[11px] leading-relaxed" style={{ color: "var(--err)" }}>
                          This extraction stopped responding{typeof staleRun.ageMs === "number" ? ` about ${Math.round(staleRun.ageMs / 60000)} minutes ago` : ""} — the
                          server restarted or scaled down while it was running, so no result is coming. Clear it to try again.
                        </p>
                        <Button
                          size="sm" variant="outline" className="h-6 px-2 text-[9px] uppercase tracking-[0.16em]"
                          disabled={sweepMutation.isPending}
                          onClick={() => sweepMutation.mutate()}
                        >
                          <RotateCcw className="h-3 w-3 mr-1" />
                          {sweepMutation.isPending ? "Clearing…" : "Clear interrupted run"}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <Dot state="warn" pulse className="mt-1" />
                      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                        Step 2 of 2 — resolving founding versus current directors from registry records, and checking every email and phone. Up to a minute.
                      </p>
                    </div>
                  )
                )}
                {!extracting && lead.verifiedExtractStatus === "failed" && !verified && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Dot state="err" />
                      <p className="text-[11px]" style={{ color: "var(--err)" }}>
                        {extractError
                          ? extractError.length > 120
                            ? extractError.slice(0, 120) + "…"
                            : extractError
                          : "Verified extraction failed — web search may be temporarily unavailable. Try again in a few minutes."}
                      </p>
                    </div>
                    {shouldPromptForKey(extractFailurePromptArgs) && <QuotaKeyPrompt />}
                    {shouldShowStaleQuotaNotice(extractFailurePromptArgs) && <StaleQuotaNotice />}
                  </div>
                )}
                {!extracting && verified && (
                  <div className="p-3 space-y-3" style={{ border: "1px solid var(--border-strong)", background: "var(--surface-3)" }}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[9px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--text)" }}>Verified info</p>
                        <p className="text-[8px] uppercase tracking-[0.14em] mt-0.5 tabular-nums" style={{ color: "var(--text-3)" }}>
                          {verified.stats.people} decision-maker(s) · {verified.stats.verifiedEmails} email(s) on a mail-accepting domain
                          {verified.stats.riskyEmails > 0 ? ` · ${verified.stats.riskyEmails} risky` : ""} · {verified.stats.verifiedPhones} valid phone(s)
                        </p>
                        {(verified.stats.confirmedMailboxes ?? 0) > 0 && (
                          <p className="text-[8px] uppercase tracking-[0.14em] mt-0.5 tabular-nums" style={{ color: "var(--ok)" }}>
                            {verified.stats.confirmedMailboxes} mailbox(es) confirmed to exist
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          className="text-[8px] uppercase tracking-[0.16em] link-t"
                          onClick={() => {
                            navigator.clipboard.writeText(verifiedExtractToText(verified));
                            toast.success("Verified info copied");
                          }}
                        >
                          Copy all
                        </button>
                        <span className="text-[8px] uppercase tracking-[0.14em] tabular-nums" style={{ color: "var(--text-3)" }}>
                          {new Date(verified.extractedAt).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    {(verified.legalName || verified.companyDomain) && (
                      <div className="text-[11px] break-words" style={{ color: "var(--text-2)" }}>
                        {verified.legalName && <span>{verified.legalName}</span>}
                        {verified.legalName && verified.companyDomain && <span> · </span>}
                        {verified.companyDomain && (
                          <a href={`https://${verified.companyDomain}`} target="_blank" rel="noreferrer" className="link-t">
                            {verified.companyDomain}
                          </a>
                        )}
                      </div>
                    )}

                    {verified.degraded && (
                      <div
                        className="text-[11px] leading-relaxed rounded px-2 py-1.5"
                        style={{ background: "var(--warn-bg, rgba(255,176,32,0.10))", color: "var(--text-2)" }}
                      >
                        <span className="uppercase tracking-[0.14em] text-[8px]" style={{ color: "var(--text-3)" }}>
                          Partial result
                        </span>
                        <br />
                        AI classification did not run for this extract, so anything below comes from the
                        register and from page text read directly. Names and profile fields the AI pass would
                        normally add are missing rather than absent. Re-extract once provider capacity returns.
                      </div>
                    )}

                    {verified.people.length === 0 ? (
                      <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                        {verified.degraded
                          ? "No officer list available: the register returned none for this entity and the AI pass that reads names off pages could not run."
                          : "No director or officer could be confirmed. Neither the company's own board/leadership pages nor the national register returned a name we could cite."}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {verified.people.map((p, i) => (
                          <div key={i} className="pt-2 first:pt-0 [&:not(:first-child)]:border-t" style={{ borderColor: "var(--hairline)" }}>
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                              <span className="text-[13px] font-semibold break-words" style={{ color: "var(--text)" }}>{p.name}</span>
                              <TBadge
                                role={p.role === "both" ? "accent" : p.role === "current" ? "ok" : "muted"}
                                ghost={p.role === "founder"}
                                glyph={p.role === "both" ? "\u25C6" : p.role === "current" ? "\u25CF" : "\u25CB"}
                                title={
                                  p.evidence === "registry_filing"
                                    ? p.role === "both"
                                      ? "Named in the register as both a founding and a currently appointed director"
                                      : p.role === "current"
                                        ? "Currently appointed according to the register, which also records departures"
                                        : "Founding director per the register — may no longer be involved"
                                    : "Role read from a web page, not a statutory filing — the page may predate a change"
                                }
                              >
                                {ROLE_LABEL[p.role]}
                              </TBadge>
                              <EvidenceBadge person={p} />
                              {p.since && (
                                <span className="text-[8px] uppercase tracking-[0.14em] tabular-nums" style={{ color: "var(--text-3)" }}>
                                  since {p.since}
                                </span>
                              )}
                            </div>
                            {p.title && <p className="text-[11px] break-words" style={{ color: "var(--text-2)" }}>{p.title}</p>}
                            {p.emails.length > 0 && (
                              <ul className="mt-1 space-y-1">
                                {p.emails.map((e, j) => <VerifiedEmailRow key={j} email={e} />)}
                              </ul>
                            )}
                            {p.phones.length > 0 && (
                              <ul className="mt-1 space-y-1">
                                {p.phones.map((ph, j) => <VerifiedPhoneRow key={j} phone={ph} />)}
                              </ul>
                            )}
                            {p.emails.length === 0 && p.phones.length === 0 && (
                              <p className="text-[11px] mt-1" style={{ color: "var(--text-3)" }}>No direct contact published — use the company channels below.</p>
                            )}
                            {p.linkedinUrl && (
                              <a href={p.linkedinUrl} target="_blank" rel="noreferrer" className="text-[11px] link-t break-all">
                                {p.linkedinUrl}
                              </a>
                            )}
                            <ProvenanceLine person={p} />
                          </div>
                        ))}
                      </div>
                    )}

                    {verified.registry && (verified.registry.lei || verified.registry.registeredAs) && (
                      <div className="pt-2 border-t" style={{ borderColor: "var(--hairline)" }}>
                        <p className="kv-key mb-1">Registered identity</p>
                        <div className="space-y-1 text-[11px]" style={{ color: "var(--text-2)" }}>
                          {verified.registry.legalName && (
                            <p className="break-words">
                              <span style={{ color: "var(--text-3)" }}>Legal name </span>
                              <span style={{ color: "var(--text)" }}>{verified.registry.legalName}</span>
                            </p>
                          )}
                          {verified.registry.registeredAs && (
                            <p className="break-all">
                              <span style={{ color: "var(--text-3)" }}>Register no. </span>
                              <span className="tabular-nums" style={{ color: "var(--text)" }}>{verified.registry.registeredAs}</span>
                            </p>
                          )}
                          {verified.registry.lei && (
                            <p className="break-all">
                              <span style={{ color: "var(--text-3)" }}>LEI </span>
                              <span className="tabular-nums" style={{ color: "var(--text)" }}>{verified.registry.lei}</span>
                            </p>
                          )}
                          {verified.registry.legalForm && (
                            <p className="break-words">
                              <span style={{ color: "var(--text-3)" }}>Legal form </span>
                              {verified.registry.legalForm}
                            </p>
                          )}
                          {verified.registry.legalAddress && (
                            <p className="break-words">
                              <span style={{ color: "var(--text-3)" }}>Registered office </span>
                              {verified.registry.legalAddress}
                            </p>
                          )}
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 pt-1">
                            {verified.registry.entityStatus && (
                              <TBadge
                                role={verified.registry.entityStatus === "ACTIVE" ? "ok" : "warn"}
                                glyph={verified.registry.entityStatus === "ACTIVE" ? "\u2713" : "\u25B3"}
                                title="Entity status as held by the register"
                              >
                                {verified.registry.entityStatus}
                              </TBadge>
                            )}
                            {verified.registry.corroborationLevel && (
                              <TBadge
                                ghost
                                role="muted"
                                glyph="\u25C8"
                                title="How thoroughly the register corroborated this record against the national source"
                              >
                                {verified.registry.corroborationLevel.replace(/_/g, " ").toLowerCase()}
                              </TBadge>
                            )}
                          </div>
                          {verified.registry.lastUpdated && (
                            <p className="text-[8px] pt-1" style={{ color: "var(--text-3)" }}>
                              Register last updated this record on {verified.registry.lastUpdated}. We read it, we do not maintain it.
                            </p>
                          )}
                          {verified.registry.attribution && (
                            <p className="text-[8px] break-words" style={{ color: "var(--text-3)" }}>
                              {verified.registry.attribution}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {verified.companyEmails.length > 0 && (
                      <div>
                        <p className="kv-key mb-1">Company emails (working)</p>
                        <ul className="space-y-1">
                          {verified.companyEmails.map((e, i) => <VerifiedEmailRow key={i} email={e} />)}
                        </ul>
                      </div>
                    )}
                    {verified.companyPhones.length > 0 && (
                      <div>
                        <p className="kv-key mb-1">Company phones (working)</p>
                        <ul className="space-y-1">
                          {verified.companyPhones.map((p, i) => <VerifiedPhoneRow key={i} phone={p} />)}
                        </ul>
                      </div>
                    )}
                    {verified.summary && (
                      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{verified.summary}</p>
                    )}
                    <p className="text-[9px] leading-relaxed" style={{ color: "var(--text-3)", borderTop: "1px solid var(--hairline)", paddingTop: "0.5rem" }}>
                      What was actually checked: each email's domain was queried live for MX records, plus disposable, role-address and typo checks; phones were validated against numbering-plan rules. Mailbox-level confirmation is not possible from this server (outbound port 25 is blocked), so "Domain OK" means the domain accepts mail while the individual mailbox stays unproven. Only a real send — a delivery or a bounce — upgrades an address to confirmed. Masked or partial values are never stored.
                    </p>
                  </div>
                )}
                {enrichment.emails.length === 0 && enrichment.phones.length === 0 && enrichment.management.length === 0 ? (
                  <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                    No complete, verified contact details were found publicly. Masked or partial data (e.g. numbers ending in XXXXXX) is never saved.
                  </p>
                ) : (
                  <>
                    {enrichment.emails.length > 0 && (
                      <div>
                        <p className="kv-key mb-1">Emails found on the web</p>
                        <ul className="space-y-1">
                          {enrichment.emails.map((e, i) => (
                            <li key={i} className="text-xs break-all" style={{ color: "var(--text-2)" }}>
                              <a href={`mailto:${e.value}`} className="link-t">{e.value}</a>
                              <CopyBtn value={e.value} label="Email" />
                              <span className="ml-1.5">
                                <TBadge ghost role="muted" glyph="\u25C8" title="Seen on a web page — not checked for deliverability">
                                  Unchecked
                                </TBadge>
                              </span>
                              {e.source && <span style={{ color: "var(--text-3)" }}> — {e.source}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {enrichment.phones.length > 0 && (
                      <div>
                        <p className="kv-key mb-1">Phones found on the web</p>
                        <ul className="space-y-1">
                          {enrichment.phones.map((p, i) => (
                            <li key={i} className="text-xs break-all" style={{ color: "var(--text-2)" }}>
                              <a href={`tel:${p.value.replace(/[^+\d]/g, "")}`} className="link-t">{p.value}</a>
                              <CopyBtn value={p.value} label="Phone" />
                              {p.source && <span style={{ color: "var(--text-3)" }}> — {p.source}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {enrichment.management.length > 0 && (
                      <div>
                        <p className="kv-key mb-1">Management &amp; decision-makers</p>
                        <ul className="space-y-1">
                          {enrichment.management.map((m, i) => (
                            <li key={i} className="text-xs break-words">
                              <span className="font-semibold" style={{ color: "var(--text)" }}>{m.name}</span>
                              {m.title && <span style={{ color: "var(--text-2)" }}> — {m.title}</span>}
                              {m.source && <span style={{ color: "var(--text-3)" }}> ({m.source})</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
                {enrichment.summary && (
                  <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{enrichment.summary}</p>
                )}
              </div>
            )}
          </Panel>

          <SectionLabel
            actions={
              <Button
                size="sm" variant={researched ? "outline" : "default"} className="h-8 text-[10px] uppercase tracking-[0.18em]"
                disabled={researchMutation.isPending || lead.researchStatus === "researching"}
                onClick={() => researchMutation.mutate({ leadId: lead.id })}
              >
                <Wand2 className="h-3 w-3 mr-1" />
                {researchMutation.isPending ? "Researching…" : researched ? "Re-run" : "Research"}
              </Button>
            }
          >
            AI research &amp; score
          </SectionLabel>
          <Panel className="p-4 -mt-3">
            {researched ? (
              <div className="space-y-4 text-xs">
                {/* The number is the loudest thing in the panel; the label and
                    reasoning sit beside it so the score never reads as a bare
                    unexplained figure. */}
                <div className="flex items-start gap-4">
                  <span
                    className="text-[46px] leading-[0.85] font-bold tabular-nums"
                    style={{ color: "var(--accent-t)", letterSpacing: "-0.03em" }}
                  >
                    {lead.scoreValue}
                  </span>
                  <div className="min-w-0">
                    <ScoreBadge score={lead.scoreLabel} />
                    <p className="text-[11px] leading-relaxed mt-1.5" style={{ color: "var(--text-2)" }}>{lead.scoreReasoning}</p>
                  </div>
                </div>
                <div style={{ borderTop: "1px solid var(--hairline)" }} />
                {[
                  ["Background", lead.companyBackground],
                  ["Pain points", lead.painPoints],
                  ["ICP relevance", lead.icpRelevance],
                ].map(([k, v]) => (
                  <div key={k}>
                    <p className="kv-key mb-1">{k}</p>
                    <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{v || NO_VALUE}</p>
                  </div>
                ))}
              </div>
            ) : lead.researchStatus === "failed" ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Dot state="err" />
                  <p className="text-[11px]" style={{ color: "var(--err)" }}>Research failed — web search may be temporarily unavailable. Try again in a few minutes.</p>
                </div>
                {quotaPressure ? <QuotaKeyPrompt /> : null}
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                Not researched yet. Running research reads the company's public footprint and returns background, pain points and a Hot/Warm/Cold score with its reasoning.
              </p>
            )}
          </Panel>
        </div>

        {/* Middle column — outreach */}
        <div className="space-y-6">
          <SectionLabel
            actions={
              <Button
                size="sm" className="h-8 text-[10px] uppercase tracking-[0.18em]"
                disabled={outreachMutation.isPending}
                onClick={() => outreachMutation.mutate({ leadId: lead.id })}
              >
                <Sparkles className="h-3 w-3 mr-1" />
                {outreachMutation.isPending ? "Writing…" : (messages ?? []).length > 0 ? "Regenerate" : "Generate"}
              </Button>
            }
          >
            Personalized outreach
          </SectionLabel>
          <Panel className="p-4 -mt-3">
            {(messages ?? []).length === 0 ? (
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                No drafts yet. Generating writes an email, a LinkedIn note and an SMS from this lead's research — you can edit every one before it is sent.
              </p>
            ) : (
              <Tabs defaultValue="email">
                <TabsList className="w-full grid grid-cols-3">
                  <TabsTrigger value="email" className="text-[10px] uppercase tracking-[0.16em]">Email</TabsTrigger>
                  <TabsTrigger value="linkedin" className="text-[10px] uppercase tracking-[0.16em]">LinkedIn</TabsTrigger>
                  <TabsTrigger value="sms" className="text-[10px] uppercase tracking-[0.16em]">SMS</TabsTrigger>
                </TabsList>
                {(["email", "linkedin", "sms"] as const).map(ch => {
                  const msg = (messages ?? []).find(m => m.channel === ch);
                  return (
                    <TabsContent key={ch} value={ch} className="mt-3">
                      {msg ? (
                        <OutreachEditor msg={msg} onInvalidate={invalidateAll} />
                      ) : (
                        <p className="text-[11px]" style={{ color: "var(--text-3)" }}>Not generated for this channel yet.</p>
                      )}
                    </TabsContent>
                  );
                })}
              </Tabs>
            )}
          </Panel>

          {/* Meeting */}
          <SectionLabel
            actions={
              <Button
                size="sm" variant="outline" className="h-8 text-[10px] uppercase tracking-[0.18em]"
                disabled={meetingGenMutation.isPending}
                onClick={() => meetingGenMutation.mutate({ leadId: lead.id })}
              >
                <Calendar className="h-3 w-3 mr-1" />
                {meetingGenMutation.isPending ? "Writing…" : lead.meetingMessage ? "Regenerate" : "Generate request"}
              </Button>
            }
          >
            Meeting
          </SectionLabel>
          <Panel className="p-4 -mt-3">
            {lead.meetingMessage ? (
              <p
                className="text-xs leading-relaxed whitespace-pre-wrap mb-4 p-3"
                style={{ border: "1px solid var(--hairline)", background: "var(--surface-3)", color: "var(--text-2)" }}
              >
                {lead.meetingMessage}
              </p>
            ) : (
              <p className="text-[11px] leading-relaxed mb-4" style={{ color: "var(--text-3)" }}>
                No meeting request written yet. Generate one, send it from your own inbox, then record the outcome here.
              </p>
            )}
            <div className="flex items-center gap-2">
              <span className="kv-key">Status</span>
              <Select
                value={lead.meetingStatus}
                onValueChange={v => meetingStatusMutation.mutate({ leadId: lead.id, status: v as MeetingStatusKey })}
              >
                <SelectTrigger className="w-[150px] h-8 text-xs uppercase tracking-[0.12em]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(MEETING_STATUS_LABELS) as MeetingStatusKey[]).map(k => (
                    <SelectItem key={k} value={k} className="text-xs uppercase tracking-[0.12em]">
                      {k === "none" ? "None" : MEETING_STATUS_LABELS[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Panel>
        </div>

        {/* Right column — sequence */}
        <div className="space-y-6">
          <SectionLabel
            count={(steps ?? []).length || undefined}
            actions={
              (steps ?? []).length === 0 ? (
                <Button
                  size="sm" className="h-8 text-[10px] uppercase tracking-[0.18em]"
                  disabled={sequenceMutation.isPending}
                  onClick={() => sequenceMutation.mutate({ leadId: lead.id })}
                >
                  <Mail className="h-3 w-3 mr-1" />
                  {sequenceMutation.isPending ? "Building…" : "Start sequence"}
                </Button>
              ) : undefined
            }
          >
            Follow-up sequence
          </SectionLabel>
          <Panel className="p-4 -mt-3">
            {(steps ?? []).length === 0 ? (
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                No sequence running. Starting one queues Day 1, Day 3 and Day 7 emails — Day 1 goes out when you send it, and the later two are sent automatically by the follow-up engine unless the lead replies first.
              </p>
            ) : (
              /* A left spine ties the steps into one timeline: a filled marker
                 means the step actually happened, a hollow one is still future. */
              <ol className="relative pl-5">
                <span
                  aria-hidden
                  className="absolute left-[2.5px] top-1 bottom-1 w-px"
                  style={{ background: "var(--hairline)" }}
                />
                {(steps ?? []).map(s => {
                  const done = s.status === "sent" || s.status === "replied";
                  return (
                    <li key={s.id} className="relative pb-4 last:pb-0">
                      <span
                        aria-hidden
                        className="absolute -left-5 top-1"
                        style={{
                          width: 6,
                          height: 6,
                          background: s.status === "replied" ? "var(--ok)" : done ? "var(--text)" : "transparent",
                          boxShadow: done ? undefined : "inset 0 0 0 1px var(--text-3)",
                        }}
                      />
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--text)" }}>
                          {s.dayLabel}
                        </span>
                        <TBadge
                          role={s.status === "replied" ? "ok" : s.status === "sent" ? "accent" : "muted"}
                          ghost={s.status === "pending" || s.status === "skipped"}
                          glyph={
                            s.status === "replied" ? "\u21B5"
                              : s.status === "sent" ? "\u2192"
                                : s.status === "skipped" ? "\u2715"
                                  : "\u25CB"
                          }
                        >
                          {s.status === "pending" ? "Scheduled" : s.status.charAt(0).toUpperCase() + s.status.slice(1)}
                        </TBadge>
                      </div>
                      {s.subject && <p className="text-xs font-semibold mb-1" style={{ color: "var(--text)" }}>{s.subject}</p>}
                      <p className="text-[11px] leading-relaxed line-clamp-3 whitespace-pre-wrap" style={{ color: "var(--text-2)" }}>
                        {s.body}
                      </p>
                      <div className="flex items-center justify-between mt-1.5">
                        <span className="text-[8px] uppercase tracking-[0.14em] tabular-nums" style={{ color: "var(--text-3)" }}>
                          {s.status === "pending" && s.scheduledFor
                            ? `Auto-sends ${new Date(s.scheduledFor).toLocaleDateString()}`
                            : s.sentAt ? `Sent ${new Date(s.sentAt).toLocaleDateString()}` : ""}
                        </span>
                        {s.status === "sent" && (
                          <Button
                            size="sm" variant="ghost" className="h-6 text-[9px] uppercase tracking-[0.16em]"
                            disabled={stepRepliedMutation.isPending}
                            onClick={() => stepRepliedMutation.mutate({ id: s.id })}
                          >
                            Mark replied
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
