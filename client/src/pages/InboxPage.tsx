import { useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { PageHeader, EmptyState } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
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

const SENTIMENT_STYLES: Record<string, string> = {
  positive: "border-emerald-600 text-emerald-600",
  neutral: "border-muted-foreground text-muted-foreground",
  negative: "border-red-600 text-red-600",
  objection: "border-amber-600 text-amber-600",
};

const CHANNEL_LABELS: Record<string, string> = {
  email: "Email",
  linkedin: "LinkedIn",
  sms: "SMS",
  phone: "Phone",
  other: "Other",
};

function SentimentBadge({ sentiment }: { sentiment: string | null }) {
  if (!sentiment) return null;
  return (
    <span className={`font-mono-label text-[9px] border px-1.5 py-0.5 ${SENTIMENT_STYLES[sentiment] ?? SENTIMENT_STYLES.neutral}`}>
      {sentiment.toUpperCase()}
    </span>
  );
}

type SentimentFilter = "all" | "positive" | "neutral" | "negative" | "objection";

const SENTIMENT_FILTER_STYLES: Record<Exclude<SentimentFilter, "all">, { active: string; inactive: string }> = {
  positive: { active: "bg-emerald-600 text-white", inactive: "text-emerald-600 hover:bg-emerald-600/10" },
  neutral: { active: "bg-foreground text-background", inactive: "text-muted-foreground hover:bg-secondary" },
  negative: { active: "bg-red-600 text-white", inactive: "text-red-600 hover:bg-red-600/10" },
  objection: { active: "bg-amber-600 text-white", inactive: "text-amber-600 hover:bg-amber-600/10" },
};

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
    <div className="container py-5 sm:py-6">
      <PageHeader
        title="Inbox"
        subtitle="Captured lead replies with AI-suggested responses"
        actions={
          <Button className="font-mono-label text-xs h-10" onClick={() => setCaptureOpen(true)}>
            <Plus className="h-4 w-4 mr-1" /> Capture reply
          </Button>
        }
      />

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 sm:gap-4 mb-5">
        <div className="grid grid-cols-3 border border-border w-full sm:max-w-xs">
          {(["open", "handled", "all"] as const).map(s => (
            <button
              key={s}
              type="button"
              className={`font-mono-label text-[10px] py-2.5 transition-colors ${statusFilter === s ? "bg-foreground text-background" : "bg-background text-foreground hover:bg-secondary"}`}
              onClick={() => setStatusFilter(s)}
            >
              {s.toUpperCase()}
            </button>
          ))}
        </div>

        {/* Sentiment filter — five options never fit a phone, so the strip
            scrolls sideways rather than pushing the page wider. */}
        <div className="w-full sm:w-auto overflow-x-auto custom-scrollbar -mx-1 px-1">
          <div className="flex items-stretch border border-border w-max">
            <span className="font-mono-label text-[9px] text-muted-foreground px-2.5 border-r border-border flex items-center shrink-0">
              SENTIMENT
            </span>
            <button
              type="button"
              className={`font-mono-label text-[10px] px-3 py-2.5 whitespace-nowrap transition-colors ${sentimentFilter === "all" ? "bg-foreground text-background" : "text-foreground hover:bg-secondary"}`}
              onClick={() => setSentimentFilter("all")}
            >
              ALL{sentimentCounts ? ` · ${sentimentCounts.all}` : ""}
            </button>
            {(["positive", "neutral", "negative", "objection"] as const).map(s => {
              const styles = SENTIMENT_FILTER_STYLES[s];
              const count = sentimentCounts?.[s] ?? 0;
              return (
                <button
                  key={s}
                  type="button"
                  className={`font-mono-label text-[10px] px-3 py-2.5 whitespace-nowrap border-l border-border transition-colors ${sentimentFilter === s ? styles.active : styles.inactive}`}
                  onClick={() => setSentimentFilter(s)}
                  title={`Show ${s} replies`}
                >
                  {s.toUpperCase()}{sentimentCounts ? ` · ${count}` : ""}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-32" />)}
        </div>
      ) : (rows ?? []).length === 0 ? (
        <EmptyState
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
            <Button className="font-mono-label text-xs" onClick={() => setCaptureOpen(true)}>
              <Plus className="h-4 w-4 mr-1" /> Capture reply
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {(rows ?? []).map(({ reply, leadCompany, leadContact }) => (
            <div key={reply.id} className={`border p-4 ${reply.status === "handled" ? "border-border opacity-70" : "border-border"}`}>
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <Link href={`/leads/${reply.leadId}`} className="font-medium hover:text-primary transition-colors">
                  {leadCompany}
                </Link>
                {leadContact && <span className="text-xs text-muted-foreground">{leadContact}</span>}
                <span className="font-mono-label text-[9px] border border-border px-1.5 py-0.5">
                  {CHANNEL_LABELS[reply.channel] ?? reply.channel}
                </span>
                <SentimentBadge sentiment={reply.sentiment} />
                {reply.status === "handled" && (
                  <span className="font-mono-label text-[9px] border border-emerald-600 text-emerald-600 px-1.5 py-0.5">HANDLED</span>
                )}
                <span className="font-mono-label text-[9px] text-muted-foreground ml-auto">
                  {new Date(reply.receivedAt).toLocaleString()}
                </span>
              </div>

              <div className="border-l-2 border-border pl-3 mb-3">
                <p className="font-mono-label text-[9px] text-muted-foreground mb-1">THEIR REPLY</p>
                <p className="text-sm whitespace-pre-wrap">{reply.body}</p>
              </div>

              {reply.suggestionStatus === "ready" && reply.aiSuggestion ? (
                <div className="border-l-2 border-primary pl-3 bg-primary/5 py-2">
                  <p className="font-mono-label text-[9px] text-primary mb-1 flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> SUGGESTED RESPONSE
                  </p>
                  <p className="text-sm whitespace-pre-wrap">{reply.aiSuggestion}</p>
                </div>
              ) : reply.suggestionStatus === "generating" ? (
                <p className="text-xs text-muted-foreground italic">Generating suggestion…</p>
              ) : (
                <p className="text-xs text-destructive">Suggestion failed — use Regenerate.</p>
              )}

              <div className="flex flex-wrap items-center gap-2 mt-3">
                {reply.aiSuggestion && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="font-mono-label text-[10px] h-7"
                    onClick={() => handleCopy(reply.id, reply.aiSuggestion!)}
                  >
                    {copiedId === reply.id ? <Check className="h-3 w-3 mr-1" /> : <Copy className="h-3 w-3 mr-1" />}
                    {copiedId === reply.id ? "Copied" : "Copy response"}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="font-mono-label text-[10px] h-7"
                  disabled={regenerateMutation.isPending}
                  onClick={() => regenerateMutation.mutate({ replyId: reply.id })}
                >
                  <RefreshCw className={`h-3 w-3 mr-1 ${regenerateMutation.isPending ? "animate-spin" : ""}`} /> Regenerate
                </Button>
                {reply.status === "open" ? (
                  <Button
                    size="sm"
                    className="font-mono-label text-[10px] h-7"
                    disabled={setStatusMutation.isPending}
                    onClick={() => setStatusMutation.mutate({ replyId: reply.id, status: "handled" })}
                  >
                    <Check className="h-3 w-3 mr-1" /> Mark handled
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="font-mono-label text-[10px] h-7"
                    disabled={setStatusMutation.isPending}
                    onClick={() => setStatusMutation.mutate({ replyId: reply.id, status: "open" })}
                  >
                    <InboxIcon className="h-3 w-3 mr-1" /> Reopen
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Capture dialog */}
      <Dialog open={captureOpen} onOpenChange={setCaptureOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="swiss-heading text-xl flex items-center gap-2">
              <span className="swiss-square" /> Capture reply
            </DialogTitle>
            <DialogDescription>
              Paste a response you received from a lead. AI reads the sentiment and drafts your next message.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Lead *</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder="Search company or contact…"
                  value={leadSearch}
                  onChange={e => { setLeadSearch(e.target.value); setSelectedLeadId(null); }}
                />
              </div>
              <div className="border border-border max-h-44 overflow-y-auto divide-y divide-border">
                {leadOptions.length === 0 ? (
                  <p className="text-xs text-muted-foreground p-3">No leads match.</p>
                ) : leadOptions.map(l => (
                  <button
                    key={l.id}
                    type="button"
                    className={`w-full text-left px-3 py-2 text-sm transition-colors ${selectedLeadId === l.id ? "bg-foreground text-background" : "hover:bg-secondary"}`}
                    onClick={() => setSelectedLeadId(l.id)}
                  >
                    <span className="font-medium">{l.companyName}</span>
                    {l.contactName && <span className={`text-xs ml-2 ${selectedLeadId === l.id ? "text-background/70" : "text-muted-foreground"}`}>{l.contactName}</span>}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Channel</Label>
              <Select value={channel} onValueChange={v => setChannel(v as typeof channel)}>
                <SelectTrigger className="font-mono-label text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(["email", "linkedin", "sms", "phone", "other"] as const).map(c => (
                    <SelectItem key={c} value={c} className="font-mono-label text-xs">{CHANNEL_LABELS[c]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Their reply *</Label>
              <Textarea
                rows={5}
                placeholder="Paste the lead's response here…"
                value={body}
                onChange={e => setBody(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="font-mono-label text-xs" onClick={() => setCaptureOpen(false)}>Cancel</Button>
            <Button
              className="font-mono-label text-xs"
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
