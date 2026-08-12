import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { PageHeader, ScoreBadge, StageBadge, MeetingBadge, SourceTag } from "@/components/leadline/SwissBits";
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
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowLeft, Calendar, Copy, Mail, MessageSquare, Search, Send, ShieldCheck, Sparkles, Trash2, Wand2 } from "lucide-react";
import { PIPELINE_STAGES, MEETING_STATUS_LABELS, type StageKey, type MeetingStatusKey } from "../../../shared/leadgen";
import type { OutreachMessage } from "../../../drizzle/schema";

type EnrichedContact = {
  emails: { value: string; source: string }[];
  phones: { value: string; source: string }[];
  management: { name: string; title: string; source: string }[];
  summary: string;
  foundOnWeb: boolean;
  enrichedAt: string;
  failureReason?: string;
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
};

type VerifiedExtract = {
  companyDomain: string;
  legalName: string;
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

function StatusChip({ status, title }: { status: VerificationStatus; title?: string }) {
  const verified = status === "verified";
  return (
    <span
      title={title}
      className={`font-mono-label text-[8px] uppercase px-1 py-px align-middle ${
        verified ? "bg-foreground text-background" : "border border-primary text-primary"
      }`}
    >
      {verified ? "Verified" : "Risky"}
    </span>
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
      <span
        title={email.provenStatement ?? "A real send to this address was delivered."}
        className="font-mono-label text-[8px] uppercase px-1 py-px align-middle bg-foreground text-background"
      >
        Send confirmed
      </span>
    );
  }
  if (email.suppressed || email.grade === "confirmed_invalid") {
    return (
      <span
        title={email.provenStatement ?? "A real send to this address hard-bounced — do not email it again."}
        className="font-mono-label text-[8px] uppercase px-1 py-px align-middle bg-primary text-primary-foreground"
      >
        Bounced
      </span>
    );
  }

  const confidence: EmailConfidence =
    email.confidence ?? (email.status === "invalid" ? "failed" : "domain_only");

  const spec: Record<EmailConfidence, { label: string; className: string; note: string }> = {
    mailbox_confirmed: {
      label: "Mailbox confirmed",
      className: "bg-foreground text-background",
      note: "The receiving mail server confirmed this specific mailbox exists.",
    },
    domain_only: {
      label: "Domain OK",
      className: "border border-foreground/40 text-foreground/70",
      note: "The domain accepts mail, but this mailbox itself was not confirmed. Mailbox-level checks are not possible from this server.",
    },
    catch_all: {
      label: "Catch-all",
      className: "border border-primary text-primary",
      note: "The domain accepts every address, so nothing specific can be proven about this one.",
    },
    failed: {
      label: "Invalid",
      className: "bg-primary text-primary-foreground",
      note: "Syntax or domain check failed — this address cannot receive mail.",
    },
  };

  const s = spec[confidence];
  return (
    <span
      title={email.reason ? `${s.note} — ${email.reason}` : s.note}
      className={`font-mono-label text-[8px] uppercase px-1 py-px align-middle ${s.className}`}
    >
      {s.label}
    </span>
  );
}

function CopyBtn({ value, label }: { value: string; label: string }) {
  return (
    <button
      type="button"
      aria-label={`Copy ${value}`}
      className="ml-1.5 text-muted-foreground hover:text-primary transition-colors align-middle"
      onClick={() => { navigator.clipboard.writeText(value); toast.success(`${label} copied`); }}
    >
      <Copy className="h-3 w-3 inline" />
    </button>
  );
}

function VerifiedEmailRow({ email }: { email: VerifiedEmail }) {
  return (
    <li className="text-xs break-all">
      <a href={`mailto:${email.value}`} className="hover:text-primary transition-colors">{email.value}</a>
      <CopyBtn value={email.value} label="Email" />
      <span className="ml-1.5"><EmailEvidenceChip email={email} /></span>
      {email.onCompanyDomain && (
        <span className="ml-1 font-mono-label text-[8px] uppercase text-muted-foreground">own domain</span>
      )}
      {email.isRoleAddress && (
        <span
          className="ml-1 font-mono-label text-[8px] uppercase text-muted-foreground"
          title="A shared inbox (info@, sales@, etc.) rather than a named person — deliverable, but not a decision-maker's own address."
        >
          shared inbox
        </span>
      )}
      {email.source && <span className="text-muted-foreground"> — {email.source}</span>}
      {email.suppressed && (
        <p className="font-mono-label text-[8px] uppercase text-primary mt-0.5">
          Suppressed — sending to this address is blocked
        </p>
      )}
    </li>
  );
}

function VerifiedPhoneRow({ phone }: { phone: VerifiedPhone }) {
  return (
    <li className="text-xs break-all">
      <a href={`tel:${(phone.normalized || phone.value).replace(/[^+\d]/g, "")}`} className="hover:text-primary transition-colors">{phone.value}</a>
      <CopyBtn value={phone.value} label="Phone" />
      <span className="ml-1.5"><StatusChip status={phone.status} title={phone.reason} /></span>
      {phone.kind !== "unknown" && (
        <span className="ml-1 font-mono-label text-[8px] uppercase text-muted-foreground">{phone.kind}</span>
      )}
      {phone.source && <span className="text-muted-foreground"> — {phone.source}</span>}
    </li>
  );
}

function verifiedExtractToText(v: VerifiedExtract): string {
  const lines: string[] = [];
  for (const p of v.people) {
    lines.push(`${p.name}\t${p.title || "—"}\t${ROLE_LABEL[p.role]}${p.since ? ` (since ${p.since})` : ""}`);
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
        <span className={`font-mono-label text-[10px] px-2 py-0.5 ${
          msg.status === "replied" ? "bg-primary text-primary-foreground"
          : msg.status === "sent" ? "bg-foreground text-background"
          : "border border-border text-muted-foreground"
        }`}>
          {msg.status === "replied" ? "Replied" : msg.status === "sent" ? "Sent" : "Draft"}
        </span>
        {msg.sentAt && (
          <span className="font-mono-label text-[9px] text-muted-foreground">
            Sent {new Date(msg.sentAt).toLocaleString()}
          </span>
        )}
      </div>
      {msg.channel === "email" && (
        <Input
          value={subject}
          onChange={e => { setSubject(e.target.value); setDirty(true); }}
          placeholder="Subject"
          className="font-medium"
        />
      )}
      <Textarea
        rows={msg.channel === "email" ? 9 : 5}
        value={body}
        onChange={e => { setBody(e.target.value); setDirty(true); }}
      />
      <div className="flex flex-wrap gap-2">
        {dirty && (
          <Button
            size="sm" variant="outline" className="font-mono-label text-[10px]"
            disabled={updateMutation.isPending}
            onClick={() => updateMutation.mutate({ id: msg.id, subject: msg.channel === "email" ? subject : undefined, body })}
          >
            {updateMutation.isPending ? "Saving…" : "Save edits"}
          </Button>
        )}
        {msg.status === "draft" && (
          <Button
            size="sm" className="font-mono-label text-[10px]"
            disabled={sentMutation.isPending}
            onClick={() => sentMutation.mutate({ id: msg.id })}
          >
            <Send className="h-3 w-3 mr-1" /> Mark sent
          </Button>
        )}
        {msg.status === "sent" && (
          <Button
            size="sm" variant="outline" className="font-mono-label text-[10px] border-primary text-primary"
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
      toast.success("Verified extraction started — checking registry records and testing each contact");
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
        toast.success(total > 0
          ? `Contact research done — ${e!.emails.length} email(s), ${e!.phones.length} phone(s), ${e!.management.length} decision-maker(s) found`
          : "Research finished — no verified contact details found on the web");
      } else if (status === "failed") {
        const reason = parseEnrichment(lead?.contactEnrichment)?.failureReason;
        toast.error(reason || "Contact research failed — please try again in a moment");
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
          ? `Verified info extracted — ${v.stats.people} decision-maker(s), ${v.stats.verifiedEmails} email(s) on a mail-accepting domain, ${v.stats.verifiedPhones} valid phone(s)`
          : "Verified extraction finished");
      } else if (status === "failed") {
        toast.error("Verified extraction failed — run Find Contact Info first, then try again");
      }
      invalidateAll();
    }
    prevExtractStatus.current = status;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.verifiedExtractStatus]);

  if (isLoading) {
    return (
      <div className="container py-6 space-y-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="container py-6">
        <p className="text-muted-foreground">Lead not found.</p>
        <Link href="/leads"><Button variant="outline" className="mt-4 font-mono-label text-xs">Back to leads</Button></Link>
      </div>
    );
  }

  const researched = lead.researchStatus === "done";
  const enrichment = parseEnrichment(lead.contactEnrichment);
  const enriching = enrichMutation.isPending || lead.enrichmentStatus === "enriching";
  const verified = parseVerifiedExtract(lead.verifiedExtract);
  const extracting = extractMutation.isPending || lead.verifiedExtractStatus === "extracting";

  return (
    <div className="container py-6">
      <div className="mb-4">
        <Link href="/leads">
          <Button variant="ghost" size="sm" className="font-mono-label text-[10px] -ml-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Leads
          </Button>
        </Link>
      </div>

      <PageHeader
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
              <SelectTrigger className="w-[170px] font-mono-label text-xs h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PIPELINE_STAGES.map(s => (
                  <SelectItem key={s.key} value={s.key} className="font-mono-label text-xs">{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="ghost" size="icon" aria-label="Delete lead"
              onClick={() => { if (confirm(`Delete lead "${lead.companyName}"?`)) deleteMutation.mutate({ id: lead.id }); }}
            >
              <Trash2 className="h-4 w-4 text-primary" />
            </Button>
          </div>
        }
      />

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Left column — contact + research */}
        <div className="space-y-6">
          <div className="border border-border p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="font-mono-label text-[10px] text-muted-foreground">Contact details</p>
              <Button
                size="sm" variant="outline" className="font-mono-label text-[10px]"
                disabled={enriching}
                onClick={() => enrichMutation.mutate({ leadId: lead.id })}
              >
                <Search className="h-3 w-3 mr-1" />
                {enriching ? "Researching…" : enrichment ? "Re-run search" : "Find Contact Info"}
              </Button>
            </div>
            <dl className="space-y-2 text-sm">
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
                  <dt className="font-mono-label text-[9px] text-muted-foreground w-20 shrink-0 pt-0.5">{k}</dt>
                  <dd className="break-all min-w-0 flex-1">
                    {!v ? "—"
                      : k === "Phone" ? <a href={`tel:${v.replace(/[^+\d]/g, "")}`} className="hover:text-primary transition-colors">{v}</a>
                      : k === "Email" ? <a href={`mailto:${v}`} className="hover:text-primary transition-colors">{v}</a>
                      : (k === "LinkedIn" || k === "Website") ? <a href={v.startsWith("http") ? v : `https://${v}`} target="_blank" rel="noreferrer" className="hover:text-primary transition-colors">{v}</a>
                      : v}
                  </dd>
                </div>
              ))}
            </dl>
            {lead.source === "web_search" && !lead.email && !lead.phone && !enrichment && !enriching && (
              <div className="mt-3 pt-3 border-t border-border">
                <p className="text-xs text-muted-foreground">
                  This is an AI-suggested lead — contact details are intentionally left blank because AI guesses are unreliable. Click <span className="font-medium text-foreground">Find Contact Info</span> to research real, verified emails, phones, and decision-makers from the web.
                </p>
              </div>
            )}
            {lead.sourceDetail && (
              <div className="mt-3 pt-3 border-t border-border">
                <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Source</p>
                <p className="text-xs text-muted-foreground break-words">{lead.sourceDetail}</p>
              </div>
            )}

            {enriching && (
              <div className="mt-3 pt-3 border-t border-border">
                <p className="text-xs text-muted-foreground animate-pulse">
                  Deep-searching the web for verified emails, phone numbers, and decision-makers… this can take up to a minute.
                </p>
              </div>
            )}
            {!enriching && lead.enrichmentStatus === "failed" && (
              <div className="mt-3 pt-3 border-t border-border">
                <p className="text-xs text-primary">{enrichment?.failureReason || "Contact research failed — try again."}</p>
              </div>
            )}
            {!enriching && enrichment && lead.enrichmentStatus !== "failed" && (
              <div className="mt-3 pt-3 border-t border-border space-y-3">
                <div className="flex items-center justify-between">
                  <p className="font-mono-label text-[9px] text-muted-foreground">Web research findings</p>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm" variant="outline" className="font-mono-label text-[9px] h-6 px-2"
                      disabled={extracting}
                      onClick={() => extractMutation.mutate({ leadId: lead.id })}
                    >
                      <ShieldCheck className="h-3 w-3 mr-1" />
                      {extracting ? "Extracting…" : verified ? "Re-extract verified info" : "Extract verified info"}
                    </Button>
                    {(enrichment.emails.length > 0 || enrichment.phones.length > 0 || enrichment.management.length > 0) && (
                      <button
                        type="button"
                        className="font-mono-label text-[8px] text-muted-foreground hover:text-primary transition-colors uppercase"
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
                    <span className="font-mono-label text-[8px] text-muted-foreground">
                      {new Date(enrichment.enrichedAt).toLocaleString()}
                    </span>
                  </div>
                </div>
                {extracting && (
                  <p className="text-xs text-muted-foreground animate-pulse">
                    Resolving founding vs current directors from registry records and testing every email/phone for deliverability… up to a minute.
                  </p>
                )}
                {!extracting && lead.verifiedExtractStatus === "failed" && !verified && (
                  <p className="text-xs text-primary">Verified extraction failed — please try again.</p>
                )}
                {!extracting && verified && (
                  <div className="border border-foreground p-3 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono-label text-[9px] text-foreground">Verified info</p>
                        <p className="font-mono-label text-[8px] text-muted-foreground mt-0.5">
                          {verified.stats.people} decision-maker(s) · {verified.stats.verifiedEmails} email(s) on a mail-accepting domain
                          {verified.stats.riskyEmails > 0 ? ` · ${verified.stats.riskyEmails} risky` : ""} · {verified.stats.verifiedPhones} valid phone(s)
                        </p>
                        {(verified.stats.confirmedMailboxes ?? 0) > 0 && (
                          <p className="font-mono-label text-[8px] text-foreground mt-0.5">
                            {verified.stats.confirmedMailboxes} mailbox(es) confirmed to exist
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          className="font-mono-label text-[8px] text-muted-foreground hover:text-primary transition-colors uppercase"
                          onClick={() => {
                            navigator.clipboard.writeText(verifiedExtractToText(verified));
                            toast.success("Verified info copied");
                          }}
                        >
                          Copy all
                        </button>
                        <span className="font-mono-label text-[8px] text-muted-foreground">
                          {new Date(verified.extractedAt).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    {(verified.legalName || verified.companyDomain) && (
                      <div className="text-xs text-muted-foreground break-words">
                        {verified.legalName && <span>{verified.legalName}</span>}
                        {verified.legalName && verified.companyDomain && <span> · </span>}
                        {verified.companyDomain && (
                          <a href={`https://${verified.companyDomain}`} target="_blank" rel="noreferrer" className="hover:text-primary transition-colors">
                            {verified.companyDomain}
                          </a>
                        )}
                      </div>
                    )}

                    {verified.people.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No founding or current director could be confirmed from public registry records.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {verified.people.map((p, i) => (
                          <div key={i} className="border-t border-border pt-2 first:border-t-0 first:pt-0">
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                              <span className="text-sm font-medium break-words">{p.name}</span>
                              <span className={`font-mono-label text-[8px] uppercase px-1 py-px ${
                                p.role === "both" ? "bg-primary text-primary-foreground"
                                : p.role === "current" ? "bg-foreground text-background"
                                : "border border-border text-muted-foreground"
                              }`}>
                                {ROLE_LABEL[p.role]}
                              </span>
                              {p.since && <span className="font-mono-label text-[8px] text-muted-foreground">since {p.since}</span>}
                            </div>
                            {p.title && <p className="text-xs text-muted-foreground break-words">{p.title}</p>}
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
                              <p className="text-xs text-muted-foreground mt-1">No direct contact published — use the company channels below.</p>
                            )}
                            {p.linkedinUrl && (
                              <a href={p.linkedinUrl} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground hover:text-primary transition-colors break-all">
                                {p.linkedinUrl}
                              </a>
                            )}
                            {p.source && <p className="font-mono-label text-[8px] text-muted-foreground mt-1 break-words">{p.source}</p>}
                          </div>
                        ))}
                      </div>
                    )}

                    {verified.companyEmails.length > 0 && (
                      <div>
                        <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Company emails (working)</p>
                        <ul className="space-y-1">
                          {verified.companyEmails.map((e, i) => <VerifiedEmailRow key={i} email={e} />)}
                        </ul>
                      </div>
                    )}
                    {verified.companyPhones.length > 0 && (
                      <div>
                        <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Company phones (working)</p>
                        <ul className="space-y-1">
                          {verified.companyPhones.map((p, i) => <VerifiedPhoneRow key={i} phone={p} />)}
                        </ul>
                      </div>
                    )}
                    {verified.summary && (
                      <p className="text-xs text-muted-foreground leading-relaxed">{verified.summary}</p>
                    )}
                    <p className="font-mono-label text-[8px] text-muted-foreground">
                      What was actually checked: each email's domain was queried live for MX records, plus disposable, role-address and typo checks; phones were validated against numbering-plan rules. Mailbox-level confirmation is not possible from this server (outbound port 25 is blocked), so "Domain OK" means the domain accepts mail while the individual mailbox stays unproven. Only a real send — a delivery or a bounce — upgrades an address to confirmed. Masked or partial values are never stored.
                    </p>
                  </div>
                )}
                {enrichment.emails.length === 0 && enrichment.phones.length === 0 && enrichment.management.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No complete, verified contact details were found publicly. Masked or partial data (e.g. numbers ending in XXXXXX) is never saved.
                  </p>
                ) : (
                  <>
                    {enrichment.emails.length > 0 && (
                      <div>
                        <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Emails found on the web</p>
                        <ul className="space-y-1">
                          {enrichment.emails.map((e, i) => (
                            <li key={i} className="text-xs break-all">
                              <a href={`mailto:${e.value}`} className="hover:text-primary transition-colors">{e.value}</a>
                              <button
                                type="button"
                                aria-label={`Copy ${e.value}`}
                                className="ml-1.5 text-muted-foreground hover:text-primary transition-colors align-middle"
                                onClick={() => { navigator.clipboard.writeText(e.value); toast.success("Email copied"); }}
                              >
                                <Copy className="h-3 w-3 inline" />
                              </button>
                              {e.source && <span className="text-muted-foreground"> — {e.source}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {enrichment.phones.length > 0 && (
                      <div>
                        <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Verified phones</p>
                        <ul className="space-y-1">
                          {enrichment.phones.map((p, i) => (
                            <li key={i} className="text-xs break-all">
                              <a href={`tel:${p.value.replace(/[^+\d]/g, "")}`} className="hover:text-primary transition-colors">{p.value}</a>
                              <button
                                type="button"
                                aria-label={`Copy ${p.value}`}
                                className="ml-1.5 text-muted-foreground hover:text-primary transition-colors align-middle"
                                onClick={() => { navigator.clipboard.writeText(p.value); toast.success("Phone copied"); }}
                              >
                                <Copy className="h-3 w-3 inline" />
                              </button>
                              {p.source && <span className="text-muted-foreground"> — {p.source}</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {enrichment.management.length > 0 && (
                      <div>
                        <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Management & decision-makers</p>
                        <ul className="space-y-1">
                          {enrichment.management.map((m, i) => (
                            <li key={i} className="text-xs break-words">
                              <span className="font-medium">{m.name}</span>
                              {m.title && <span className="text-muted-foreground"> — {m.title}</span>}
                              {m.source && <span className="text-muted-foreground"> ({m.source})</span>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
                {enrichment.summary && (
                  <p className="text-xs text-muted-foreground leading-relaxed">{enrichment.summary}</p>
                )}
              </div>
            )}
          </div>

          <div className="border border-border p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="font-mono-label text-[10px] text-muted-foreground">AI research & score</p>
              <Button
                size="sm" variant={researched ? "outline" : "default"} className="font-mono-label text-[10px]"
                disabled={researchMutation.isPending || lead.researchStatus === "researching"}
                onClick={() => researchMutation.mutate({ leadId: lead.id })}
              >
                <Wand2 className="h-3 w-3 mr-1" />
                {researchMutation.isPending ? "Researching…" : researched ? "Re-run" : "Research"}
              </Button>
            </div>
            {researched ? (
              <div className="space-y-4 text-sm">
                <div className="flex items-center gap-3">
                  <span className="swiss-heading text-4xl text-primary">{lead.scoreValue}</span>
                  <div>
                    <ScoreBadge score={lead.scoreLabel} />
                    <p className="text-xs text-muted-foreground mt-1">{lead.scoreReasoning}</p>
                  </div>
                </div>
                <div className="swiss-rule" />
                <div>
                  <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Background</p>
                  <p className="leading-relaxed">{lead.companyBackground}</p>
                </div>
                <div>
                  <p className="font-mono-label text-[9px] text-muted-foreground mb-1">Pain points</p>
                  <p className="leading-relaxed">{lead.painPoints}</p>
                </div>
                <div>
                  <p className="font-mono-label text-[9px] text-muted-foreground mb-1">ICP relevance</p>
                  <p className="leading-relaxed">{lead.icpRelevance}</p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {lead.researchStatus === "failed"
                  ? "Research failed — try again."
                  : "Run AI research to get company background, pain points, and a Hot/Warm/Cold score."}
              </p>
            )}
          </div>
        </div>

        {/* Middle column — outreach */}
        <div className="space-y-6">
          <div className="border border-border p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="font-mono-label text-[10px] text-muted-foreground">Personalized outreach</p>
              <Button
                size="sm" className="font-mono-label text-[10px]"
                disabled={outreachMutation.isPending}
                onClick={() => outreachMutation.mutate({ leadId: lead.id })}
              >
                <Sparkles className="h-3 w-3 mr-1" />
                {outreachMutation.isPending ? "Writing…" : (messages ?? []).length > 0 ? "Regenerate" : "Generate"}
              </Button>
            </div>
            {(messages ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Generate personalized email, LinkedIn, and SMS messages grounded in the research data.
              </p>
            ) : (
              <Tabs defaultValue="email">
                <TabsList className="w-full grid grid-cols-3">
                  <TabsTrigger value="email" className="font-mono-label text-[10px]">Email</TabsTrigger>
                  <TabsTrigger value="linkedin" className="font-mono-label text-[10px]">LinkedIn</TabsTrigger>
                  <TabsTrigger value="sms" className="font-mono-label text-[10px]">SMS</TabsTrigger>
                </TabsList>
                {(["email", "linkedin", "sms"] as const).map(ch => {
                  const msg = (messages ?? []).find(m => m.channel === ch);
                  return (
                    <TabsContent key={ch} value={ch} className="mt-3">
                      {msg ? (
                        <OutreachEditor msg={msg} onInvalidate={invalidateAll} />
                      ) : (
                        <p className="text-sm text-muted-foreground">Not generated yet.</p>
                      )}
                    </TabsContent>
                  );
                })}
              </Tabs>
            )}
          </div>

          {/* Meeting */}
          <div className="border border-border p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="font-mono-label text-[10px] text-muted-foreground">Meeting</p>
              <Button
                size="sm" variant="outline" className="font-mono-label text-[10px]"
                disabled={meetingGenMutation.isPending}
                onClick={() => meetingGenMutation.mutate({ leadId: lead.id })}
              >
                <Calendar className="h-3 w-3 mr-1" />
                {meetingGenMutation.isPending ? "Writing…" : lead.meetingMessage ? "Regenerate request" : "Generate request"}
              </Button>
            </div>
            {lead.meetingMessage ? (
              <p className="text-sm leading-relaxed whitespace-pre-wrap mb-4 border border-border p-3 bg-secondary/40">
                {lead.meetingMessage}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground mb-4">
                Generate a personalized meeting request message, then track its status here.
              </p>
            )}
            <div className="flex items-center gap-2">
              <span className="font-mono-label text-[9px] text-muted-foreground">Status</span>
              <Select
                value={lead.meetingStatus}
                onValueChange={v => meetingStatusMutation.mutate({ leadId: lead.id, status: v as MeetingStatusKey })}
              >
                <SelectTrigger className="w-[150px] font-mono-label text-xs h-8"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(MEETING_STATUS_LABELS) as MeetingStatusKey[]).map(k => (
                    <SelectItem key={k} value={k} className="font-mono-label text-xs">
                      {k === "none" ? "None" : MEETING_STATUS_LABELS[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {/* Right column — sequence */}
        <div className="space-y-6">
          <div className="border border-border p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="font-mono-label text-[10px] text-muted-foreground">Follow-up sequence</p>
              {(steps ?? []).length === 0 && (
                <Button
                  size="sm" className="font-mono-label text-[10px]"
                  disabled={sequenceMutation.isPending}
                  onClick={() => sequenceMutation.mutate({ leadId: lead.id })}
                >
                  <Mail className="h-3 w-3 mr-1" />
                  {sequenceMutation.isPending ? "Building…" : "Start sequence"}
                </Button>
              )}
            </div>
            {(steps ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Start the Day 1 / Day 3 / Day 7 sequence. Day 1 goes out immediately; Day 3 and Day 7 are sent automatically by the follow-up engine.
              </p>
            ) : (
              <div className="space-y-0 divide-y divide-border border border-border">
                {(steps ?? []).map(s => (
                  <div key={s.id} className="p-3">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <span className={`swiss-square ${s.status === "sent" || s.status === "replied" ? "" : "opacity-30"}`} />
                        <span className="font-mono-label text-[11px] font-semibold">{s.dayLabel}</span>
                      </div>
                      <span className={`font-mono-label text-[9px] px-1.5 py-0.5 ${
                        s.status === "replied" ? "bg-primary text-primary-foreground"
                        : s.status === "sent" ? "bg-foreground text-background"
                        : s.status === "skipped" ? "border border-border text-muted-foreground line-through"
                        : "border border-border text-muted-foreground"
                      }`}>
                        {s.status === "pending" ? "Scheduled" : s.status.charAt(0).toUpperCase() + s.status.slice(1)}
                      </span>
                    </div>
                    {s.subject && <p className="text-xs font-medium mb-1">{s.subject}</p>}
                    <p className="text-xs text-muted-foreground line-clamp-3 whitespace-pre-wrap">{s.body}</p>
                    <div className="flex items-center justify-between mt-2">
                      <span className="font-mono-label text-[8px] text-muted-foreground">
                        {s.status === "pending" && s.scheduledFor
                          ? `Auto-sends ${new Date(s.scheduledFor).toLocaleDateString()}`
                          : s.sentAt ? `Sent ${new Date(s.sentAt).toLocaleDateString()}` : ""}
                      </span>
                      {s.status === "sent" && (
                        <Button
                          size="sm" variant="ghost" className="font-mono-label text-[9px] h-6 text-primary"
                          disabled={stepRepliedMutation.isPending}
                          onClick={() => stepRepliedMutation.mutate({ id: s.id })}
                        >
                          Mark replied
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
