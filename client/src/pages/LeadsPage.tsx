import { Fragment, useMemo, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { StageBadge, ProductSelector } from "@/components/leadline/SwissBits";
import {
  Badge,
  EmptyState,
  NO_VALUE,
  PageHeader,
  Panel,
  SectionLabel,
  Skeleton,
} from "@/components/leadline/Terminal";
import { BulkImportDialog } from "@/components/leadline/BulkImportDialog";
import { BulkJobProgress } from "@/components/leadline/BulkJobProgress";
import { ExpandToggle, VerifiedCell, VerifiedDetail, type ExtractStatus } from "@/components/leadline/VerifiedRow";
import {
  QuotaKeyPrompt,
  StaleQuotaNotice,
  shouldPromptForKey,
  shouldShowStaleQuotaNotice,
} from "@/components/leadline/QuotaKeyPrompt";
import { parseVerifiedExtractError } from "@shared/extractError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Download, ListChecks, Plus, RefreshCw, Search, SearchCheck, Send, ShieldCheck, Sparkles, Trash2, Upload, Wand2, X } from "lucide-react";
import {
  matchesVerifiedFilter,
  needsProfileRefresh,
  needsRegistryRefresh,
  verifiedSummary,
  VERIFIED_FILTER_HINTS,
  VERIFIED_FILTER_LABELS,
  VERIFIED_FILTER_OPTIONS,
  type VerifiedFilter,
} from "@shared/verifiedSummary";
import { exportLeadsToExcel, type ExportableLead } from "@/lib/leadsExport";

/**
 * Industry / Location cell.
 *
 * A blank cell has two very different meanings and the user cannot tell them
 * apart from a bare dash: either nothing was ever gathered for this field, or
 * the lead was extracted before extraction collected company profile data at
 * all. The second case is fixable by re-running Extract verified, so it gets a
 * distinct marker and says so, instead of looking like a broken column.
 */
function ProfileCell({
  value,
  stale,
  field,
  extracting,
}: {
  value: string | null | undefined;
  stale: boolean;
  field: "industry" | "location";
  extracting?: boolean;
}) {
  const filled = !!value && !!value.trim();
  return (
    <td
      className="p-3 hidden lg:table-cell max-w-[160px] truncate text-[11px]"
      style={{ color: filled ? "var(--text-2)" : "var(--text-3)" }}
      title={
        filled
          ? value!
          : extracting
            ? `Extraction is running — ${field} will fill in automatically when it finishes.`
            : stale
              ? `No ${field} yet — this lead was extracted before extraction collected company profile data. Select it and run Extract verified to fill this in.`
              : `No ${field} on record for this lead.`
      }
    >
      {filled
        ? value
        : extracting
          ? <span className="text-[9px] uppercase tracking-[0.18em] animate-pulse" style={{ color: "var(--accent-t)" }}>Extracting</span>
          : stale
            ? <span className="text-[9px] uppercase tracking-[0.18em]" style={{ color: "var(--warn)" }}>Re-extract</span>
            : <span style={{ color: "var(--hairline)" }}>{NO_VALUE}</span>}
    </td>
  );
}

export default function LeadsPage() {
  const utils = trpc.useUtils();
  const { products, activeProductId, isLoading: productsLoading } = useProducts();
  const { data: leads, isLoading } = trpc.leadgen.leads.list.useQuery(
    { productId: activeProductId },
    {
      enabled: !!activeProductId,
      /**
       * Poll while ANY lead in the list has background work running, so finished
       * results land in the table without a manual refresh — no matter whether
       * the job was started here, on the lead detail page, or by the bulk queue
       * in another tab. Polling stops as soon as nothing is in flight.
       */
      refetchInterval: q =>
        (q.state.data ?? []).some(
          l =>
            l.enrichmentStatus === "enriching" ||
            l.verifiedExtractStatus === "extracting" ||
            l.researchStatus === "researching",
        )
          ? 4000
          : false,
      /**
       * The detail page writes to the same rows while this list is unmounted.
       * Invalidation alone only marks an inactive query stale, so without this
       * the table could paint cached pre-extraction values on the way back.
       */
      refetchOnMount: "always",
    },
  );

  const [search, setSearch] = useState("");
  const [verifiedFilter, setVerifiedFilter] = useState<VerifiedFilter>("any");
  const [sortBy, setSortBy] = useState<string>("newest");
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discoverCount, setDiscoverCount] = useState("8");
  const [discoverMode, setDiscoverMode] = useState<"verified" | "ai">("verified");
  const [discoverLocation, setDiscoverLocation] = useState("");
  /** Add-lead only collects the company name; verified extraction fills the rest. */
  const [manualForm, setManualForm] = useState({ companyName: "" });
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkStage, setBulkStage] = useState<string>("");
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  /** Lead ids whose verified detail row is open. */
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const toggleExpanded = (id: number) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const discoverMutation = trpc.leadgen.leads.discover.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      toast.success(`${r.count} leads discovered`);
      setDiscoverOpen(false);
      setDiscoverQuery("");
    },
    onError: e => toast.error(e.message),
  });
  const discoverVerifiedMutation = trpc.leadgen.leads.discoverVerified.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      toast.success(`${r.count} verified businesses added${r.enriched > 0 ? `, ${r.enriched} auto-researched & scored` : ""}${r.skipped > 0 ? ` (${r.skipped} duplicates skipped)` : ""}`);
      setDiscoverOpen(false);
      setDiscoverQuery("");
    },
    onError: e => toast.error(e.message),
  });
  const createMutation = trpc.leadgen.leads.create.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      toast.success(
        r.extracting
          ? "Lead added — finding contacts then verifying; the row fills in as they land"
          : "Lead added, but verified extraction could not be started. Use RE-EXTRACT on the row to retry.",
      );
      setAddOpen(false);
      setManualForm({ companyName: "" });
    },
    onError: e => toast.error(e.message),
  });
  /**
   * Shared by the dialog button and the Enter key so both paths trim the name
   * and request auto-extraction identically.
   */
  const submitManualLead = () => {
    const companyName = manualForm.companyName.trim();
    if (!companyName || !activeProductId || createMutation.isPending) return;
    createMutation.mutate({ productId: activeProductId, companyName, autoExtract: true });
  };
  const researchAllMutation = trpc.leadgen.research.runAll.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.analytics.overview.invalidate();
      toast.success(`Researched & scored ${r.done} leads${r.remaining > 0 ? ` — ${r.remaining} remaining, run again` : ""}`);
    },
    onError: e => toast.error(e.message),
  });
  const bulkResearchMutation = trpc.leadgen.research.runBulk.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.analytics.overview.invalidate();
      toast.success(`Researched & scored ${r.done} lead${r.done === 1 ? "" : "s"}${r.failed.length > 0 ? ` — ${r.failed.length} failed` : ""}`);
      setSelectedIds(new Set());
    },
    onError: e => toast.error(e.message),
  });
  const bulkSequenceMutation = trpc.leadgen.sequences.startBulk.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      toast.success(`Sequences started for ${r.done} lead${r.done === 1 ? "" : "s"}${r.skipped.length > 0 ? ` — ${r.skipped.length} already had one` : ""}${r.failed.length > 0 ? `, ${r.failed.length} failed` : ""}`);
      setSelectedIds(new Set());
    },
    onError: e => toast.error(e.message),
  });
  const bulkMoveStageMutation = trpc.leadgen.bulk.moveStage.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      toast.success(`${r.done} lead${r.done === 1 ? "" : "s"} moved`);
      setSelectedIds(new Set());
      setBulkStage("");
    },
    onError: e => toast.error(e.message),
  });
  const bulkRemoveMutation = trpc.leadgen.bulk.remove.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      toast.success(`${r.done} lead${r.done === 1 ? "" : "s"} deleted`);
      setSelectedIds(new Set());
      setDeleteConfirmOpen(false);
    },
    onError: e => toast.error(e.message),
  });
  const bulkEnrichMutation = trpc.leadgen.enrichment.runBulk.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      // The detail page caches each lead separately; drop those too so opening
      // a lead right after starting work here shows the fresh row, not a stale
      // pre-extraction copy.
      utils.leadgen.leads.get.invalidate();
      toast.success(`Deep contact research started for ${r.started} lead${r.started === 1 ? "" : "s"}${r.failed.length > 0 ? ` — ${r.failed.length} failed to start` : ""} — results appear on each lead in 1–2 minutes`);
      setSelectedIds(new Set());
    },
    onError: e => { utils.leadgen.leads.list.invalidate(); utils.leadgen.leads.get.invalidate(); toast.error(e.message); },
  });
  const bulkExtractMutation = trpc.leadgen.enrichment.extractVerifiedBulk.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.leads.get.invalidate();
      toast.success(`Contact pipeline started for ${r.started} lead${r.started === 1 ? "" : "s"}${r.failed.length > 0 ? ` — ${r.failed.length} failed to start` : ""} — finding contacts then verifying; table fills in as each finishes`);
      setSelectedIds(new Set());
    },
    onError: e => { utils.leadgen.leads.list.invalidate(); utils.leadgen.leads.get.invalidate(); toast.error(e.message); },
  });

  /**
   * Queued bulk actions. Selections above the synchronous limit for a given
   * action are handed to the background queue instead of being blocked: the job
   * is created instantly, drained in batches, and continues via the scheduler
   * even if this tab is closed.
   */
  const queueBulkMutation = trpc.leadgen.bulkActions.create.useMutation({
    onSuccess: job => {
      utils.leadgen.bulkActions.listActive.invalidate();
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.leads.get.invalidate();
      toast.success(`${job.label} queued for ${job.total} leads — progress shows above the table, and it keeps running if you close the tab`);
      setSelectedIds(new Set());
    },
    onError: e => toast.error(e.message),
  });

  /**
   * Stale sweep. The count comes from the server rather than from the rows
   * currently loaded in the table, so it stays right even when a filter or the
   * page size hides some of the stale leads.
   */
  /*
   * Whether the tenant supplied their OWN key. This replaces a day-wide quota
   * refusal counter that was previously used to gate the row prompt: because
   * that counter covered the whole day and every lead, a single refusal made
   * every failed row demand a key for the rest of the day, and adding a key
   * could not clear it. The prompt is now decided per row from that lead's own
   * stored failure text, and suppressed entirely once a personal key exists.
   */
  const { data: aiConfig } = trpc.leadgen.settings.getAiConfig.useQuery(undefined, { staleTime: 60_000 });
  const ownKeyConfigured = aiConfig?.ownKeyConfigured ?? false;
  /*
   * Whether ANY provider can serve right now, including the platform key. This
   * is a different question from `ownKeyConfigured` and answering only the
   * latter was the remaining defect: the tenant's Gemini row is empty while the
   * platform Gemini key answers every call, so the prompt kept asking for
   * capacity the user already had.
   */
  const providerServing =
    (aiConfig?.geminiKeyConfigured ?? false) ||
    (aiConfig?.groqKeyConfigured ?? false) ||
    (aiConfig?.openRouterKeyConfigured ?? false);
  const lastProviderSuccessAt = aiConfig?.lastProviderSuccessAt ?? null;

  const staleCountQuery = trpc.leadgen.bulkActions.staleCount.useQuery(
    { productId: activeProductId ?? 0 },
    { enabled: !!activeProductId },
  );
  const staleCount = staleCountQuery.data?.count ?? 0;
  const [staleConfirmOpen, setStaleConfirmOpen] = useState(false);

  const queueStaleMutation = trpc.leadgen.bulkActions.queueStaleReextract.useMutation({
    onSuccess: r => {
      utils.leadgen.bulkActions.listActive.invalidate();
      utils.leadgen.bulkActions.staleCount.invalidate();
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.leads.get.invalidate();
      setStaleConfirmOpen(false);
      toast.success(
        `Re-extract queued for ${r.queued} stale lead${r.queued === 1 ? "" : "s"}`
        + (r.totalStale > r.queued ? ` — ${r.totalStale - r.queued} beyond the per-job cap, run again after this one` : "")
        + " — progress shows above the table",
      );
    },
    onError: e => { setStaleConfirmOpen(false); toast.error(e.message); },
  });

  const filtered = useMemo(() => {
    let list = leads ?? [];
    // Runs on the same distillation the expanded row and the Excel export use,
    // so the filter can never disagree with what the user actually sees.
    if (verifiedFilter !== "any") {
      list = list.filter(l =>
        matchesVerifiedFilter(
          verifiedSummary({ verifiedExtract: l.verifiedExtract, website: l.website }),
          verifiedFilter,
        ),
      );
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(l =>
        l.companyName.toLowerCase().includes(q) ||
        (l.contactName ?? "").toLowerCase().includes(q) ||
        (l.industry ?? "").toLowerCase().includes(q) ||
        (l.location ?? "").toLowerCase().includes(q),
      );
    }
    const sorted = [...list];
    switch (sortBy) {
      case "company":
        sorted.sort((a, b) => a.companyName.localeCompare(b.companyName));
        break;
      default: // newest
        sorted.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    return sorted;
  }, [leads, search, verifiedFilter, sortBy]);

  const unresearchedCount = (leads ?? []).filter(l => l.researchStatus === "pending" || l.researchStatus === "failed").length;

  const selectedLeads = useMemo(() => filtered.filter(l => selectedIds.has(l.id)), [filtered, selectedIds]);
  const selCount = selectedLeads.length;
  const allVisibleSelected = filtered.length > 0 && filtered.every(l => selectedIds.has(l.id));
  const toggleSelectAll = () => {
    setSelectedIds(prev => {
      if (allVisibleSelected) return new Set<number>();
      const next = new Set(prev);
      filtered.forEach(l => next.add(l.id));
      return next;
    });
  };
  const toggleSelect = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const bulkBusy = bulkResearchMutation.isPending || bulkSequenceMutation.isPending || bulkMoveStageMutation.isPending || bulkRemoveMutation.isPending || bulkEnrichMutation.isPending || bulkExtractMutation.isPending;

  /**
   * Selection sizes each action can still finish inside one request. Anything
   * larger is routed to the background queue rather than disabling the button.
   */
  const SYNC_LIMIT = { research: 15, sequence: 10, enrich: 8, extract: 8 } as const;

  const runBulkAction = (kind: "research" | "sequence" | "enrich" | "extract") => {
    const leadIds = selectedLeads.map(l => l.id);
    if (leadIds.length === 0) return;
    if (leadIds.length > SYNC_LIMIT[kind]) {
      if (!activeProductId) {
        toast.error("Select a product first");
        return;
      }
      queueBulkMutation.mutate({ kind, productId: activeProductId, leadIds });
      return;
    }
    switch (kind) {
      case "research": bulkResearchMutation.mutate({ leadIds }); break;
      case "sequence": bulkSequenceMutation.mutate({ leadIds }); break;
      case "enrich": bulkEnrichMutation.mutate({ leadIds }); break;
      case "extract": bulkExtractMutation.mutate({ leadIds }); break;
    }
  };

  /** Tooltip explaining what pressing the button will do for the current selection. */
  const actionHint = (kind: keyof typeof SYNC_LIMIT, verb: string) =>
    selCount > SYNC_LIMIT[kind]
      ? `${selCount} leads is more than one request can handle — this will run in the background and keep going after you close the tab`
      : verb;

  const handleExportSelected = () => {
    if (selCount === 0) return;
    try {
      const n = exportLeadsToExcel(selectedLeads as ExportableLead[], "leads-selected");
      toast.success(`${n} selected lead${n === 1 ? "" : "s"} exported to Excel`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed");
    }
  };

  const [exporting, setExporting] = useState(false);
  const handleExport = () => {
    if (filtered.length === 0) {
      toast.error("No leads match the current filters — nothing to export");
      return;
    }
    setExporting(true);
    try {
      const n = exportLeadsToExcel(filtered as ExportableLead[], "leads-export");
      toast.success(`${n} lead${n === 1 ? "" : "s"} exported to Excel (respects current filters)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  // Only claim "no products" once the query has actually resolved — otherwise the
  // first frame flashes the create-a-product empty state for existing users.
  if (productsLoading) {
    return (
      <div className="container py-6">
        <PageHeader eyebrow="Module 03" title="Leads" subtitle="Discover, import, and manage leads" />
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="container py-6">
        <PageHeader eyebrow="Module 03" title="Leads" subtitle="Discover, import, and manage leads" />
        <EmptyState
          title="Create a product first"
          description="Leads belong to a product. Set up your product and ICP before adding leads."
          action={
            <Link href="/products">
              <Button className="h-9 text-[10px] uppercase tracking-[0.18em]">Go to products</Button>
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="container py-6 max-w-[1600px]">
      <PageHeader
        eyebrow="Module 03"
        title="Leads"
        subtitle={
          isLoading
            ? "Loading"
            : `${(leads ?? []).length} lead${(leads ?? []).length === 1 ? "" : "s"} in this product`
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
            <div className="w-full sm:w-auto">
              <ProductSelector />
            </div>
            <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto sm:overflow-visible">
              <Button
                variant="outline"
                className="h-9 gap-1.5 text-[10px] uppercase tracking-[0.18em] shrink-0"
                onClick={handleExport}
                disabled={exporting || (leads ?? []).length === 0}
                title="Download the rows currently matching your filters as an Excel file"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Export</span>
              </Button>
              <Button variant="outline" className="h-9 gap-1.5 text-[10px] uppercase tracking-[0.18em] shrink-0" onClick={() => setImportOpen(true)}>
                <Upload className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Import</span>
              </Button>
              <Button variant="outline" className="h-9 gap-1.5 text-[10px] uppercase tracking-[0.18em] shrink-0" onClick={() => setAddOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Add</span>
              </Button>
              <Button className="h-9 gap-1.5 text-[10px] uppercase tracking-[0.18em] shrink-0" onClick={() => setDiscoverOpen(true)}>
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Discover</span>
              </Button>
            </div>
          </div>
        }
      />

      {/* Toolbar */}
      {/* On phones the four selects sit in a 2x2 grid at full width so each is
          tappable; from sm up they return to a single inline row. */}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-3 mb-5">
        <div className="relative col-span-2 sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5" style={{ color: "var(--text-3)" }} />
          <Input
            className="pl-8 h-10 sm:h-9 text-[11px]"
            placeholder="Search company, contact, industry…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        <Select value={verifiedFilter} onValueChange={v => setVerifiedFilter(v as VerifiedFilter)}>
          <SelectTrigger
            className="w-full h-10 sm:h-9 sm:w-[190px] text-[10px] uppercase tracking-[0.14em]"
            style={verifiedFilter !== "any"
              ? { borderColor: "var(--accent-t)", color: "var(--accent-t)" }
              : undefined}
            title={VERIFIED_FILTER_HINTS[verifiedFilter]}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 opacity-70" />
            <SelectValue />
          </SelectTrigger>
          {/* Items stay label-only: shadcn's SelectValue mirrors the selected
              item's children, so any hint text placed here would overflow the
              trigger. The explanation lives under the toolbar instead. */}
          <SelectContent>
            {VERIFIED_FILTER_OPTIONS.map(opt => (
              <SelectItem key={opt} value={opt} className="text-[10px] uppercase tracking-[0.14em]" title={VERIFIED_FILTER_HINTS[opt]}>
                {VERIFIED_FILTER_LABELS[opt]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={sortBy} onValueChange={setSortBy}>
          <SelectTrigger className="w-full h-10 sm:h-9 sm:w-[160px] text-[10px] uppercase tracking-[0.14em]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest" className="text-[10px] uppercase tracking-[0.14em]">Newest first</SelectItem>
            <SelectItem value="score" className="text-[10px] uppercase tracking-[0.14em]">Score high→low</SelectItem>
            <SelectItem value="rating" className="text-[10px] uppercase tracking-[0.14em]">Rating high→low</SelectItem>
            <SelectItem value="company" className="text-[10px] uppercase tracking-[0.14em]">Company A→Z</SelectItem>
          </SelectContent>
        </Select>
        {unresearchedCount > 0 && (
          <Button
            variant="outline"
            className="h-10 sm:h-9 gap-1.5 text-[10px] uppercase tracking-[0.18em]"
            style={{ borderColor: "var(--accent-t)", color: "var(--accent-t)" }}
            disabled={researchAllMutation.isPending || !activeProductId}
            onClick={() => activeProductId && researchAllMutation.mutate({ productId: activeProductId })}
          >
            <Wand2 className="h-3.5 w-3.5" />
            {researchAllMutation.isPending ? "Researching…" : `Research all (${unresearchedCount})`}
          </Button>
        )}
      </div>

      {/* Bulk action toolbar */}
      {/* One honest line explaining exactly what the active verification filter
          admits, so "verified" is never mistaken for "extraction finished". */}
      {verifiedFilter !== "any" && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-4 px-3 py-2"
          style={{
            borderLeft: "2px solid var(--accent-t)",
            background: "var(--surface-2)",
          }}
        >
          <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "var(--accent-t)" }}>
            {VERIFIED_FILTER_LABELS[verifiedFilter]}
          </span>
          <span className="text-[11px]" style={{ color: "var(--text-2)" }}>
            {VERIFIED_FILTER_HINTS[verifiedFilter]}
          </span>
          <span className="text-[10px] tabular-nums uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
            {filtered.length}/{(leads ?? []).length} shown
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 ml-auto gap-1 text-[9px] uppercase tracking-[0.18em]"
            onClick={() => setVerifiedFilter("any")}
          >
            <X className="h-3 w-3" /> Clear
          </Button>
        </div>
      )}

      <BulkJobProgress productId={activeProductId ?? undefined} />

      {/* Stale sweep. Deliberately outside the selection toolbar: the whole point
          is to act on every RE-EXTRACT row without hunting them down first. */}
      {staleCount > 0 && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-4 px-3 py-2"
          style={{
            borderLeft: "2px solid var(--warn)",
            background: "var(--surface-2)",
          }}
        >
          <span className="text-[10px] tabular-nums uppercase tracking-[0.18em]" style={{ color: "var(--warn)" }}>
            {staleCount} stale
          </span>
          <span className="text-[11px]" style={{ color: "var(--text-2)" }}>
            {(staleCountQuery.data?.preRegistry ?? 0) > 0
              ? `Extracted by an older pipeline that could not reach a company's own investor or board pages,
                 or read its statutory filings — ${staleCountQuery.data?.preRegistry} of these may gain phones,
                 emails or filed officers.`
              : "Extracted before company facts were collected — re-extracting can fill their blank Industry, Location and Size columns."}
            {staleCountQuery.data?.sample?.length
              ? ` e.g. ${staleCountQuery.data.sample.join(", ")}`
              : ""}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 ml-auto gap-1 text-[9px] uppercase tracking-[0.18em]"
            disabled={queueStaleMutation.isPending}
            title={`Queue verified re-extraction for all ${staleCount} stale leads (about ${Math.max(1, Math.round(staleCount * 40 / 3 / 60))} min in the background)`}
            onClick={() => setStaleConfirmOpen(true)}
          >
            <RefreshCw className="h-3 w-3" />
            {queueStaleMutation.isPending ? "Queueing…" : `Re-extract all stale (${staleCount})`}
          </Button>
        </div>
      )}

      <AlertDialog open={staleConfirmOpen} onOpenChange={setStaleConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Re-extract {staleCount} stale lead{staleCount === 1 ? "" : "s"}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  These are the leads marked <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "var(--warn)" }}>Re-extract</span>:
                  they were extracted before the pipeline collected company facts, so their blank
                  columns may be fillable.
                </p>
                <p>
                  This runs in the background and takes roughly{" "}
                  <strong>{Math.max(1, Math.round(staleCount * 40 / 3 / 60))} minutes</strong> at
                  about 40 seconds per lead, three at a time. You can close the tab — progress is
                  saved after every batch and you will be notified when it finishes.
                </p>
                <p>
                  Existing values are never overwritten; only empty fields get filled. Leads whose
                  extract already ran on the current pipeline are left alone.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => activeProductId && queueStaleMutation.mutate({ productId: activeProductId })}
            >
              Re-extract {staleCount}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {selCount > 0 && (
        <div
          className="mb-4 px-3 py-2"
          style={{ border: "1px solid var(--accent-t)", background: "var(--surface-2)" }}
        >
          <div className="flex items-center gap-2 mb-2">
            <span className="flex items-center gap-1.5 text-[10px] tabular-nums uppercase tracking-[0.18em]" style={{ color: "var(--accent-t)" }}>
              <ListChecks className="h-3.5 w-3.5" /> {selCount} selected
            </span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <Button
            size="sm"
            className="h-7 gap-1 text-[9px] uppercase tracking-[0.16em] shrink-0"
            disabled={bulkBusy || queueBulkMutation.isPending}
            title={actionHint("extract", "Run verified extraction one lead at a time: management/director, verified phones, emails and website — results fill the Verified column")}
            onClick={() => runBulkAction("extract")}
          >
            <ShieldCheck className="h-3 w-3" />
            {bulkExtractMutation.isPending ? "Extracting…" : `Extract verified (${selCount})${selCount > SYNC_LIMIT.extract ? " ↻" : ""}`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-[9px] uppercase tracking-[0.16em] shrink-0"
            disabled={bulkBusy || queueBulkMutation.isPending}
            title={actionHint("research", "Research and score every selected lead")}
            onClick={() => runBulkAction("research")}
          >
            <Wand2 className="h-3 w-3" />
            {bulkResearchMutation.isPending ? "Researching…" : `Research (${selCount})${selCount > SYNC_LIMIT.research ? " ↻" : ""}`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-[9px] uppercase tracking-[0.16em] shrink-0"
            disabled={bulkBusy || queueBulkMutation.isPending}
            title={actionHint("sequence", "Sends outreach email: starts the Day 1/3/7 follow-up sequence for every selected lead. This does NOT extract contact data — use Extract verified for that.")}
            onClick={() => runBulkAction("sequence")}
          >
            <Send className="h-3 w-3" />
            {bulkSequenceMutation.isPending ? "Starting…" : `Start email sequence (${selCount})${selCount > SYNC_LIMIT.sequence ? " ↻" : ""}`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-[9px] uppercase tracking-[0.16em] shrink-0"
            disabled={bulkBusy || queueBulkMutation.isPending}
            title={actionHint("enrich", "Deep web research for emails, phones and management")}
            onClick={() => runBulkAction("enrich")}
          >
            <SearchCheck className="h-3 w-3" />
            {bulkEnrichMutation.isPending ? "Finding contacts…" : `Find contacts (${selCount})${selCount > SYNC_LIMIT.enrich ? " ↻" : ""}`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-[9px] uppercase tracking-[0.16em] shrink-0"
            disabled={bulkBusy}
            onClick={handleExportSelected}
          >
            <Download className="h-3 w-3" /> Export Excel ({selCount})
          </Button>
          <Select
            value={bulkStage}
            onValueChange={v => {
              setBulkStage(v);
              bulkMoveStageMutation.mutate({ leadIds: selectedLeads.map(l => l.id), stage: v as "new" | "researched" | "outreach_sent" | "follow_up" | "meeting_booked" | "closed" });
            }}
            disabled={bulkBusy}
          >
            <SelectTrigger className="w-[150px] h-7 text-[9px] uppercase tracking-[0.16em]">
              <SelectValue placeholder="Move to stage…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="new" className="text-[10px] uppercase tracking-[0.14em]">New</SelectItem>
              <SelectItem value="researched" className="text-[10px] uppercase tracking-[0.14em]">Researched</SelectItem>
              <SelectItem value="outreach_sent" className="text-[10px] uppercase tracking-[0.14em]">Outreach sent</SelectItem>
              <SelectItem value="follow_up" className="text-[10px] uppercase tracking-[0.14em]">Follow-up</SelectItem>
              <SelectItem value="meeting_booked" className="text-[10px] uppercase tracking-[0.14em]">Meeting booked</SelectItem>
              <SelectItem value="closed" className="text-[10px] uppercase tracking-[0.14em]">Closed</SelectItem>
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-[9px] uppercase tracking-[0.16em] shrink-0"
            style={{ borderColor: "var(--err)", color: "var(--err)" }}
            disabled={bulkBusy}
            onClick={() => setDeleteConfirmOpen(true)}
          >
            <Trash2 className="h-3 w-3" /> Delete ({selCount})
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 text-[9px] uppercase tracking-[0.16em] shrink-0 ml-2"
            onClick={() => setSelectedIds(new Set())}
          >
            <X className="h-3 w-3" /> Clear
          </Button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-14" />)}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={(leads ?? []).length === 0
            ? "No leads yet"
            : verifiedFilter !== "any" ? `No leads match "${VERIFIED_FILTER_LABELS[verifiedFilter]}"` : "No matches"}
          description={(leads ?? []).length === 0
            ? "Use AI Discover to find leads matching your ICP, import a CSV, or add leads manually."
            : verifiedFilter !== "any"
              ? `${VERIFIED_FILTER_HINTS[verifiedFilter]} Select leads and run Extract verified to populate contact data, or clear this filter.`
              : "No leads match the current search or filter."}
          action={(leads ?? []).length === 0 ? (
            <Button className="h-9 gap-1.5 text-[10px] uppercase tracking-[0.18em]" onClick={() => setDiscoverOpen(true)}>
              <Sparkles className="h-3.5 w-3.5" /> Discover leads
            </Button>
          ) : verifiedFilter !== "any" ? (
            <Button variant="outline" className="h-9 gap-1.5 text-[10px] uppercase tracking-[0.18em]" onClick={() => setVerifiedFilter("any")}>
              <X className="h-3.5 w-3.5" /> Clear verification filter
            </Button>
          ) : undefined}
        />
      ) : (
        <>
        <SectionLabel count={filtered.length}>Lead register</SectionLabel>
        <Panel className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[11px]">
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border-t)", background: "var(--surface-3)" }}>
                <th className="p-3 w-10">
                  <Checkbox
                    checked={allVisibleSelected}
                    onCheckedChange={toggleSelectAll}
                    aria-label="Select all leads"
                  />
                </th>
                <th className="p-3 w-8" title="Expand to see decision-makers, verified phones, emails and website">
                  <span className="sr-only">Expand verified details</span>
                </th>
                <th className="th-t text-left p-3">Company</th>
                <th className="th-t text-left p-3 hidden md:table-cell">Contact</th>
                <th className="th-t text-left p-3 hidden lg:table-cell">Industry</th>
                <th className="th-t text-left p-3 hidden lg:table-cell">Location</th>
                <th className="th-t text-left p-3 hidden sm:table-cell">Stage</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(l => {
                const summary = verifiedSummary({ verifiedExtract: l.verifiedExtract, website: l.website });
                // Mark on either reason, so a row the sweep would queue is never
                // shown as clean. Previously a pre-registry lead with full
                // firmographics looked settled while still being swept up.
                const staleProfile = needsProfileRefresh(l) || needsRegistryRefresh(l);
                const extracting = l.verifiedExtractStatus === "extracting";
                const expanded = expandedIds.has(l.id);
                return (
                <Fragment key={l.id}>
                <tr
                  className="row-t"
                  style={{
                    borderTop: "1px solid var(--hairline)",
                    background: selectedIds.has(l.id) ? "var(--surface-2)" : undefined,
                  }}
                >
                  <td className="p-3 w-10">
                    <Checkbox
                      checked={selectedIds.has(l.id)}
                      onCheckedChange={() => toggleSelect(l.id)}
                      aria-label={`Select ${l.companyName}`}
                    />
                  </td>
                  <td className="p-3 w-8 align-top">
                    <ExpandToggle
                      status={(l.verifiedExtractStatus ?? "none") as ExtractStatus}
                      summary={summary}
                      expanded={expanded}
                      onToggle={() => toggleExpanded(l.id)}
                      companyName={l.companyName}
                    />
                  </td>
                  <td className="p-3">
                    <Link href={`/leads/${l.id}`} className="link-t text-[12px]" style={{ color: "var(--text)" }}>
                      {l.companyName}
                    </Link>
                    {/* On small screens the Contact column is hidden — surface phone here */}
                    {l.phone && (
                      <a href={`tel:${l.phone.replace(/[^+\d]/g, "")}`} className="link-t block md:hidden text-[10px] tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }}>
                        {l.phone}
                      </a>
                    )}
                    {/* Counts live next to the company name rather than in a
                        far-right column, which needed horizontal scrolling to
                        reach on every viewport once all columns were shown. */}
                    {(summary.hasExtract || l.verifiedExtractStatus === "extracting" || l.verifiedExtractStatus === "failed") && (
                      <div className="mt-1">
                        <VerifiedCell
                          status={(l.verifiedExtractStatus ?? "none") as ExtractStatus}
                          summary={summary}
                        />
                      </div>
                    )}
                    {/* One compact link per failed row rather than the full
                        explanatory card used on the detail page: in a table the
                        remedy has to fit a cell, and repeating a paragraph on
                        every failed row would drown the list. */}
                    {l.verifiedExtractStatus === "failed"
                      && shouldPromptForKey({
                        leadFailureText: parseVerifiedExtractError(l.verifiedExtract),
                        ownKeyConfigured,
                        providerServing,
                        failedAt: l.verifiedExtractAt ?? null,
                        lastProviderSuccessAt,
                      }) && (
                      <div className="mt-1">
                        <QuotaKeyPrompt compact />
                      </div>
                    )}
                    {/* When the refusal has since been superseded, the honest
                        remedy is a re-run, not a key — and the stored error text
                        still says "rate-limited", so without this line the user
                        has no way to tell that it is history. */}
                    {l.verifiedExtractStatus === "failed"
                      && shouldShowStaleQuotaNotice({
                        leadFailureText: parseVerifiedExtractError(l.verifiedExtract),
                        providerServing,
                        failedAt: l.verifiedExtractAt ?? null,
                        lastProviderSuccessAt,
                      }) && (
                      <div className="mt-1">
                        <StaleQuotaNotice compact />
                      </div>
                    )}
                  </td>
                  <td className="p-3 hidden md:table-cell max-w-[240px]">
                    <div>
                      {l.contactName
                        ? l.contactName
                        : extracting
                          ? <span className="text-[9px] uppercase tracking-[0.18em] animate-pulse" style={{ color: "var(--accent-t)" }}>Extracting</span>
                          : <span style={{ color: "var(--hairline)" }}>{NO_VALUE}</span>}
                    </div>
                    <div className="text-[10px] truncate" style={{ color: "var(--text-3)" }}>{l.jobTitle || ""}</div>
                    {l.phone && (
                      <a href={`tel:${l.phone.replace(/[^+\d]/g, "")}`} className="link-t block text-[10px] tabular-nums whitespace-nowrap" style={{ color: "var(--text-3)" }} onClick={e => e.stopPropagation()}>
                        {l.phone}
                      </a>
                    )}
                    {l.email && (
                      <a href={`mailto:${l.email}`} className="link-t block text-[10px] truncate" style={{ color: "var(--text-3)" }} onClick={e => e.stopPropagation()} title={l.email}>
                        {l.email}
                      </a>
                    )}
                  </td>
                  <ProfileCell value={l.industry} stale={staleProfile} field="industry" extracting={extracting} />
                  <ProfileCell value={l.location} stale={staleProfile} field="location" extracting={extracting} />
                  <td className="p-3 hidden sm:table-cell"><StageBadge stage={l.stage} /></td>
                </tr>
                {expanded && (
                  <tr style={{ background: selectedIds.has(l.id) ? "var(--surface-2)" : undefined }}>
                    <td colSpan={7} className="p-0">
                      <VerifiedDetail summary={summary} />
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </Panel>
        </>
      )}

      {/* Bulk delete confirm */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="uppercase tracking-[-0.01em] font-extrabold">
              Delete {selCount} lead{selCount === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the selected leads and their research, outreach, and sequence data. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="text-[10px] uppercase tracking-[0.18em]">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="text-[10px] uppercase tracking-[0.18em]"
              style={{ background: "var(--err)", color: "var(--bg)" }}
              disabled={bulkRemoveMutation.isPending}
              onClick={e => {
                e.preventDefault();
                bulkRemoveMutation.mutate({ leadIds: selectedLeads.map(l => l.id) });
              }}
            >
              {bulkRemoveMutation.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* AI Discover dialog */}
      <Dialog open={discoverOpen} onOpenChange={setDiscoverOpen}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-extrabold uppercase tracking-[-0.01em] flex items-center gap-2">
              <span aria-hidden style={{ color: "var(--accent-t)" }}>▪</span> Lead discovery
            </DialogTitle>
            <DialogDescription>
              {discoverMode === "verified"
                ? "Find real, verified businesses on Google Places in a specific location."
                : "AI generates ICP-matched prospect suggestions from your query."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2" style={{ border: "1px solid var(--border-t)" }}>
              <button
                type="button"
                className="text-[10px] uppercase tracking-[0.16em] py-2 transition-colors"
                style={discoverMode === "verified"
                  ? { background: "var(--accent-t)", color: "var(--bg)" }
                  : { background: "transparent", color: "var(--text-2)" }}
                onClick={() => setDiscoverMode("verified")}
              >
                Verified (Google Places)
              </button>
              <button
                type="button"
                className="text-[10px] uppercase tracking-[0.16em] py-2 transition-colors"
                style={discoverMode === "ai"
                  ? { background: "var(--accent-t)", color: "var(--bg)" }
                  : { background: "transparent", color: "var(--text-2)" }}
                onClick={() => setDiscoverMode("ai")}
              >
                AI Suggestions
              </button>
            </div>
            <div className="space-y-1.5">
              <Label className="kv-key">
                {discoverMode === "verified" ? "Business type *" : "Search query *"}
              </Label>
              <Input
                value={discoverQuery}
                onChange={e => setDiscoverQuery(e.target.value)}
                maxLength={1000}
                placeholder={discoverMode === "verified"
                  ? "e.g. building material suppliers"
                  : "e.g. logistics companies in Mumbai with truck fleets"}
              />
              {discoverMode === "verified" && (
                <p
                  className="text-[10px]"
                  style={{ color: discoverQuery.split(/[,;\n]/).some(t => t.trim().length > 140) ? "var(--err)" : "var(--text-3)" }}
                >
                  {discoverQuery.split(/[,;\n]/).some(t => t.trim().length > 140)
                    ? "One of your business types is over 140 characters — it will be shortened. Use concise terms like \"logistics companies\"."
                    : "Separate multiple business types with commas — each is searched individually (up to 5)."}
                </p>
              )}
            </div>
            {discoverMode === "verified" && (
              <div className="space-y-1.5">
                <Label className="kv-key">Location (city / area) *</Label>
                <Input
                  value={discoverLocation}
                  onChange={e => setDiscoverLocation(e.target.value)}
                  maxLength={1000}
                  placeholder="e.g. Mumbai, Maharashtra"
                />
                <p
                  className="text-[10px]"
                  style={{ color: discoverLocation.split(/[,;\n]/).some(t => t.trim().length > 140) ? "var(--err)" : "var(--text-3)" }}
                >
                  {discoverLocation.split(/[,;\n]/).some(t => t.trim().length > 140)
                    ? "One of your locations is over 140 characters — it will be shortened. Use concise entries like \"Hubli, Karnataka\"."
                    : "Separate multiple cities/areas with commas — each is searched individually (up to 5)."}
                </p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="kv-key">Number of leads</Label>
              <Select value={discoverCount} onValueChange={setDiscoverCount}>
                <SelectTrigger className="text-[11px] tabular-nums"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["5", "8", "10", "15", "20"].map(n => (
                    <SelectItem key={n} value={n} className="text-[11px] tabular-nums">{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-9 text-[10px] uppercase tracking-[0.18em]" onClick={() => setDiscoverOpen(false)}>Cancel</Button>
            {discoverMode === "verified" ? (
              <Button
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
                disabled={discoverVerifiedMutation.isPending || discoverQuery.trim().length < 2 || discoverLocation.trim().length < 2 || !activeProductId}
                onClick={() => activeProductId && discoverVerifiedMutation.mutate({ productId: activeProductId, query: discoverQuery.trim(), location: discoverLocation.trim(), count: Number(discoverCount) })}
              >
                {discoverVerifiedMutation.isPending ? "Searching Google Places…" : "Find verified businesses"}
              </Button>
            ) : (
              <Button
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
                disabled={discoverMutation.isPending || discoverQuery.trim().length < 2 || !activeProductId}
                onClick={() => activeProductId && discoverMutation.mutate({ productId: activeProductId, query: discoverQuery.trim(), count: Number(discoverCount) })}
              >
                {discoverMutation.isPending ? "Discovering…" : "Discover leads"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manual add dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-extrabold uppercase tracking-[-0.01em] flex items-center gap-2">
              <span aria-hidden style={{ color: "var(--accent-t)" }}>▪</span> Add lead
            </DialogTitle>
          </DialogHeader>
          {/* Name-only: everything else is filled by verified extraction, so
              asking for contact/email/industry up front would just create
              hand-typed values that the extractor then refuses to overwrite. */}
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="kv-key">Company name *</Label>
              <Input
                autoFocus
                placeholder="e.g. Tata Consultancy Services"
                value={manualForm.companyName}
                onChange={e => setManualForm(f => ({ ...f, companyName: e.target.value }))}
                onKeyDown={e => {
                  if (e.key === "Enter" && manualForm.companyName.trim() && activeProductId && !createMutation.isPending) {
                    submitManualLead();
                  }
                }}
              />
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
              <SearchCheck className="inline h-3.5 w-3.5 mr-1 -mt-0.5" style={{ color: "var(--accent-t)" }} />
              The name is all we need. Contact, title, email, phone, website, industry, location
              and company size are pulled by verified extraction and filled into the row
              automatically. This runs in the background and usually takes under a minute — the
              row appears straight away and shows{" "}
              <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "var(--accent-t)" }}>Extracting</span>{" "}
              while it works.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-9 text-[10px] uppercase tracking-[0.18em]" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
              disabled={createMutation.isPending || !manualForm.companyName.trim() || !activeProductId}
              onClick={submitManualLead}
            >
              {createMutation.isPending ? "Adding…" : "Add & extract"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Feature 28: bulk company-list import with auto-research */}
      <BulkImportDialog open={importOpen} onOpenChange={setImportOpen} productId={activeProductId ?? null} />
    </div>
  );
}
