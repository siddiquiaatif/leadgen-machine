import { useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  PageHeader,
  EmptyState,
  Panel,
  Badge,
  Dot,
  Skeleton,
  SectionLabel,
  type BadgeRole,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Check, Copy, Inbox as InboxIcon, Plus, RefreshCw, Search, Sparkles } from "lucide-react";

/**
 * Sentiment carries a role colour AND a glyph. The glyph is what does the work:
 * on the mono theme all four badges are the same grey, so a reader still needs
 * to tell an objection from a refusal at a glance.
 */
const SENTIMENT_VOCAB: Record<string, { role: BadgeRole; glyph: string; rule: string }> = {
  positive: { role: "ok", glyph: "▲", rule: "var(--ok)" },
  neutral: { role: "muted", glyph: "■", rule: "var(--border-strong)" },
  negative: { role: "err", glyph: "▼", rule: "var(--err)" },
  objection: { role: "warn", glyph: "!", rule: "var(--warn)" },
};

const CHANNEL_LABELS: Record<string, string> = {
  email: "Email",
  linkedin: "LinkedIn",
  sms: "SMS",
  phone: "Phone",
  other: "Other",
};

/** Channel is a category, not a status — glyph only, never a status colour. */
const CHANNEL_GLYPH: Record<string, string> = {
  email: "\u2709",
  linkedin: "in",
  sms: "\u25AD",
  phone: "\u260E",
  other: "\u00B7",
};

function SentimentBadge({ sentiment }: { sentiment: string | null }) {
  if (!sentiment) {
    return (
      <Badge role="muted" ghost title="No sentiment read recorded for this reply">
        Unread
      </Badge>
    );
  }
  const v = SENTIMENT_VOCAB[sentiment] ?? SENTIMENT_VOCAB.neutral;
  return (
    <Badge role={v.role} glyph={v.glyph} title={`AI sentiment read: ${sentiment}`}>
      {sentiment}
    </Badge>
  );
}

type SentimentFilter = "all" | "positive" | "neutral" | "negative" | "objection";

/** Segmented-control cell. Selection is a filled surface + left rule, never a lift. */
function SegCell({
  active,
  onClick,
  children,
  rule,
  title,
  first = false,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  rule?: string;
  title?: string;
  first?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className="text-[10px] font-bold uppercase tracking-[0.16em] px-3 py-2.5 whitespace-nowrap transition-colors duration-150"
      style={{
        borderLeft: first ? undefined : "1px solid var(--border-t)",
        background: active ? "var(--surface-3)" : "transparent",
        color: active ? "var(--text)" : "var(--text-3)",
        boxShadow: active && rule ? `inset 0 -2px 0 0 ${rule}` : undefined,
      }}
    >
      {children}
    </button>
  );
}

export default function InboxPage() {
  const utils = trpc.useUtils();
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "handled">("open");
  const [sentimentFilter, setSentimentFilter] = useState<SentimentFilter>("all");
  const { data: rows, isLoading } = trpc.leadgen.inbox.list.useQuery({ status: statusFilter, sentiment: sentimentFilter });
  const { data: sentimentCounts } = trpc.leadgen.inbox.sentimentCounts.useQuery({ status: statusFilter });

  const [captureOpen, setCaptureOpen] = useState(false);
  const [leadSearch, setLeadSearch] = useState("");
  const [selectedLeadId, setSelectedLeadId] = useState<number | null>(null);
  const [channel, setChannel] = useState<"email" | "linkedin" | "sms" | "phone" | "other">("email");
  const [body, setBody] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const { data: allLeads } = trpc.leadgen.leads.list.useQuery({}, { enabled: captureOpen });

  const leadOptions = useMemo(() => {
    const list = allLeads ?? [];
    if (!leadSearch.trim()) return list.slice(0, 30);
    const q = leadSearch.toLowerCase();
    return list.filter(l =>
      l.companyName.toLowerCase().includes(q) ||
      (l.contactName ?? "").toLowerCase().includes(q),
    ).slice(0, 30);
  }, [allLeads, leadSearch]);

  const captureMutation = trpc.leadgen.inbox.capture.useMutation({
    onSuccess: r => {
      utils.leadgen.inbox.list.invalidate();
      utils.leadgen.inbox.openCount.invalidate();
      utils.leadgen.inbox.sentimentCounts.invalidate();
      toast.success(r.suggestion ? `Reply captured — sentiment: ${r.suggestion.sentiment}` : "Reply captured (AI suggestion failed — use Regenerate)");
      setCaptureOpen(false);
      setBody("");
      setSelectedLeadId(null);
      setLeadSearch("");
    },
    onError: e => toast.error(e.message),
  });
  const regenerateMutation = trpc.leadgen.inbox.regenerate.useMutation({
    onSuccess: () => {
      utils.leadgen.inbox.list.invalidate();
      utils.leadgen.inbox.sentimentCounts.invalidate();
      toast.success("New suggestion generated");
    },
    onError: e => toast.error(e.message),
  });
  const setStatusMutation = trpc.leadgen.inbox.setStatus.useMutation({
    onSuccess: () => {
      utils.leadgen.inbox.list.invalidate();
      utils.leadgen.inbox.openCount.invalidate();
      utils.leadgen.inbox.sentimentCounts.invalidate();
    },
    onError: e => toast.error(e.message),
  });

  const handleCopy = async (id: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success("Suggested response copied");
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Reply desk"
        title="Inbox"
        subtitle="Captured lead replies · AI sentiment read · suggested next message"
        actions={
          <Button
            className="h-9 text-[10px] uppercase tracking-[0.18em]"
            onClick={() => setCaptureOpen(true)}
          >
            <Plus className="h-3.5 w-3.5 mr-1.5" /> Capture reply
          </Button>
        }
      />

      {/* Filters. Counts are omitted rather than shown as 0 until they load, so
          a filter never claims "no positive replies" while still fetching. */}
      <div className="flex flex-wrap items-center gap-3 sm:gap-4 mb-5">
        <div
          className="grid grid-cols-3 w-full sm:max-w-xs"
          style={{ border: "1px solid var(--border-t)" }}
          role="group"
          aria-label="Filter by handling status"
        >
          {(["open", "handled", "all"] as const).map((s, i) => (
            <SegCell
              key={s}
              first={i === 0}
              active={statusFilter === s}
              onClick={() => setStatusFilter(s)}
              rule="var(--accent-t)"
            >
              {s}
            </SegCell>
          ))}
        </div>

        {/* Sentiment filter — five options never fit a phone, so the strip
            scrolls sideways rather than pushing the page wider. */}
        <div className="w-full sm:w-auto overflow-x-auto custom-scrollbar -mx-1 px-1">
          <div
            className="flex items-stretch w-max"
            style={{ border: "1px solid var(--border-t)" }}
            role="group"
            aria-label="Filter by sentiment"
          >
            <span
              className="text-[9px] font-bold uppercase tracking-[0.18em] px-2.5 flex items-center shrink-0"
              style={{ borderRight: "1px solid var(--border-t)", color: "var(--text-3)" }}
            >
              Sentiment
            </span>
            <SegCell
              first
              active={sentimentFilter === "all"}
              onClick={() => setSentimentFilter("all")}
              rule="var(--accent-t)"
            >
              All{sentimentCounts ? ` · ${sentimentCounts.all}` : ""}
            </SegCell>
            {(["positive", "neutral", "negative", "objection"] as const).map(s => {
              const v = SENTIMENT_VOCAB[s];
              return (
                <SegCell
                  key={s}
                  active={sentimentFilter === s}
                  onClick={() => setSentimentFilter(s)}
                  rule={v.rule}
                  title={`Show ${s} replies`}
                >
                  <span aria-hidden className="mr-1.5">{v.glyph}</span>
                  {s}
                  {sentimentCounts ? ` · ${sentimentCounts[s] ?? 0}` : ""}
                </SegCell>
              );
            })}
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          <SectionLabel>Loading replies</SectionLabel>
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-32 w-full" />)}
        </div>
      ) : (rows ?? []).length === 0 ? (
        <EmptyState
          glyph="✉"
          title={
            sentimentFilter !== "all"
              ? `No ${sentimentFilter} replies`
              : statusFilter === "open"
                ? "No open replies"
                : "No replies yet"
          }
          description={
            sentimentFilter !== "all"
              ? `No ${statusFilter === "all" ? "" : statusFilter + " "}replies with ${sentimentFilter} sentiment. Try another filter.`
              : "When a lead responds to your outreach, capture the reply here to get an AI-suggested next message and sentiment read."
          }
          action={
            <Button
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
              onClick={() => setCaptureOpen(true)}
            >
              <Plus className="h-3.5 w-3.5 mr-1.5" /> Capture reply
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          <SectionLabel count={(rows ?? []).length}>Replies</SectionLabel>
          {(rows ?? []).map(({ reply, leadCompany, leadContact }) => {
            const v = reply.sentiment ? SENTIMENT_VOCAB[reply.sentiment] : undefined;
            return (
            <Panel
              key={reply.id}
              hoverable
              className="p-4"
              style={{
                borderLeft: `3px solid ${reply.status === "handled" ? "var(--border-strong)" : (v?.rule ?? "var(--border-strong)")}`,
                opacity: reply.status === "handled" ? 0.72 : 1,
              }}
            >
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <Dot state={reply.status === "handled" ? "off" : "warn"} />
                <Link href={`/leads/${reply.leadId}`} className="link-t font-bold text-sm">
                  {leadCompany}
                </Link>
                {leadContact ? (
                  <span className="text-xs" style={{ color: "var(--text-2)" }}>{leadContact}</span>
                ) : null}
                <Badge role="muted" glyph={CHANNEL_GLYPH[reply.channel]}>
                  {CHANNEL_LABELS[reply.channel] ?? reply.channel}
                </Badge>
                <SentimentBadge sentiment={reply.sentiment} />
                {reply.status === "handled" ? (
                  <Badge role="ok" glyph="✓">Handled</Badge>
                ) : (
                  <Badge role="warn" glyph="●">Open</Badge>
                )}
                <span
                  className="text-[9px] uppercase tracking-[0.14em] ml-auto tabular-nums"
                  style={{ color: "var(--text-3)" }}
                  title={`Received ${new Date(reply.receivedAt).toString()}`}
                >
                  {new Date(reply.receivedAt).toLocaleString()}
                </span>
              </div>

              <div className="pl-3 mb-3" style={{ borderLeft: "2px solid var(--border-t)" }}>
                <p className="kv-key mb-1.5">Their reply</p>
                <p className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: "var(--text)" }}>
                  {reply.body}
                </p>
              </div>

              {reply.suggestionStatus === "ready" && reply.aiSuggestion ? (
                <div
                  className="pl-3 py-2"
                  style={{
                    borderLeft: "2px solid var(--accent-t)",
                    background: "var(--surface-3)",
                  }}
                >
                  <p
                    className="text-[9px] font-bold uppercase tracking-[0.18em] mb-1.5 flex items-center gap-1.5"
                    style={{ color: "var(--accent-t)" }}
                  >
                    <Sparkles className="h-3 w-3" /> Suggested response
                    <span className="font-normal tracking-[0.1em]" style={{ color: "var(--text-3)" }}>
                      — AI draft, not sent
                    </span>
                  </p>
                  <p className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: "var(--text)" }}>
                    {reply.aiSuggestion}
                  </p>
                </div>
              ) : reply.suggestionStatus === "generating" ? (
                <p className="text-xs flex items-center gap-2" style={{ color: "var(--text-3)" }}>
                  <Dot state="warn" pulse /> Generating suggestion…
                </p>
              ) : (
                <p className="text-xs flex items-center gap-2" style={{ color: "var(--err)" }}>
                  <Dot state="err" /> Suggestion failed — nothing was drafted. Use Regenerate.
                </p>
              )}

              <div
                className="flex flex-wrap items-center gap-2 mt-3 pt-3"
                style={{ borderTop: "1px solid var(--border-t)" }}
              >
                {reply.aiSuggestion && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[10px] uppercase tracking-[0.16em]"
                    onClick={() => handleCopy(reply.id, reply.aiSuggestion!)}
                  >
                    {copiedId === reply.id ? <Check className="h-3 w-3 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
                    {copiedId === reply.id ? "Copied" : "Copy response"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[10px] uppercase tracking-[0.16em]"
                  disabled={regenerateMutation.isPending}
                  onClick={() => regenerateMutation.mutate({ replyId: reply.id })}
                >
                  <RefreshCw className={`h-3 w-3 mr-1 ${regenerateMutation.isPending ? "animate-spin" : ""}`} /> Regenerate
                </Button>
                {reply.status === "open" ? (
                  <Button
                    size="sm"
                    className="h-7 text-[10px] uppercase tracking-[0.16em]"
                    disabled={setStatusMutation.isPending}
                    onClick={() => setStatusMutation.mutate({ replyId: reply.id, status: "handled" })}
                  >
                    <Check className="h-3 w-3 mr-1" /> Mark handled
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-[10px] uppercase tracking-[0.16em]"
                    disabled={setStatusMutation.isPending}
                    onClick={() => setStatusMutation.mutate({ replyId: reply.id, status: "open" })}
                  >
                    <InboxIcon className="h-3 w-3 mr-1" /> Reopen
                  </Button>
                )}
              </div>
            </Panel>
            );
          })}
        </div>
      )}

      {/* Capture dialog */}
      <Dialog open={captureOpen} onOpenChange={setCaptureOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-extrabold uppercase tracking-[-0.01em] flex items-center gap-2">
              <Dot state="ok" /> Capture reply
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Paste a response you received from a lead. AI reads the sentiment and drafts your next message.
              Nothing is sent — the draft is yours to copy and edit.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="kv-key">Lead — required</Label>
              <div className="relative">
                <Search
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5"
                  style={{ color: "var(--text-3)" }}
                />
                <Input
                  className="pl-8 h-9 text-sm"
                  placeholder="Search company or contact…"
                  value={leadSearch}
                  onChange={e => { setLeadSearch(e.target.value); setSelectedLeadId(null); }}
                />
              </div>
              <div
                className="max-h-44 overflow-y-auto custom-scrollbar"
                style={{ border: "1px solid var(--border-t)" }}
              >
                {leadOptions.length === 0 ? (
                  <p className="text-xs p-3" style={{ color: "var(--text-3)" }}>
                    {leadSearch.trim()
                      ? "No leads match that search."
                      : "No leads available to attach a reply to yet."}
                  </p>
                ) : leadOptions.map(l => (
                  <button
                    key={l.id}
                    type="button"
                    className="w-full text-left px-3 py-2 text-sm press-t flex items-center gap-2"
                    style={{
                      borderTop: "1px solid var(--border-t)",
                      background: selectedLeadId === l.id ? "var(--surface-3)" : "transparent",
                      boxShadow: selectedLeadId === l.id ? "inset 2px 0 0 0 var(--ok)" : undefined,
                    }}
                    onClick={() => setSelectedLeadId(l.id)}
                    aria-pressed={selectedLeadId === l.id}
                  >
                    <Dot state={selectedLeadId === l.id ? "ok" : "off"} />
                    <span className="font-bold truncate" style={{ color: "var(--text)" }}>
                      {l.companyName}
                    </span>
                    {l.contactName ? (
                      <span className="text-xs truncate" style={{ color: "var(--text-3)" }}>
                        {l.contactName}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="kv-key">Channel</Label>
              <Select value={channel} onValueChange={v => setChannel(v as typeof channel)}>
                <SelectTrigger className="h-9 text-xs uppercase tracking-[0.14em]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(["email", "linkedin", "sms", "phone", "other"] as const).map(c => (
                    <SelectItem key={c} value={c} className="text-xs uppercase tracking-[0.14em]">
                      <span aria-hidden className="mr-2">{CHANNEL_GLYPH[c]}</span>
                      {CHANNEL_LABELS[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="kv-key">Their reply — required</Label>
              <Textarea
                rows={5}
                placeholder="Paste the lead's response here…"
                value={body}
                onChange={e => setBody(e.target.value)}
                className="text-sm leading-relaxed"
              />
              <p className="text-[10px]" style={{ color: "var(--text-3)" }}>
                {body.trim().length > 0
                  ? `${body.trim().length} characters — sentiment is read from this text only`
                  : "Paste the reply verbatim; sentiment is read from this text only"}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
              onClick={() => setCaptureOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
              disabled={captureMutation.isPending || !selectedLeadId || body.trim().length === 0}
              onClick={() => selectedLeadId && captureMutation.mutate({ leadId: selectedLeadId, channel, body: body.trim() })}
            >
              {captureMutation.isPending ? "Analyzing…" : "Capture & analyze"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
