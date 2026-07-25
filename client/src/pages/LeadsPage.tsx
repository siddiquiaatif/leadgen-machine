import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { PageHeader, EmptyState, ScoreBadge, StageBadge, SourceTag, ProductSelector } from "@/components/leadline/SwissBits";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Download, Plus, Search, Sparkles, Star, Upload, Wand2 } from "lucide-react";

/** Pull the Google rating out of a Places sourceDetail string, e.g. "… — rating 4.6 (120 reviews) — …" */
export function extractRating(sourceDetail: string | null | undefined): number | null {
  if (!sourceDetail) return null;
  const m = sourceDetail.match(/rating\s+(\d+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1]) : null;
}

function parseCsv(text: string) {
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line: string) => {
    const out: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQ) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ",") { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out.map(s => s.trim());
  };
  const header = parseLine(lines[0]).map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const map: Record<string, string> = {
    companyname: "companyName", company: "companyName", companynames: "companyName",
    contactname: "contactName", contact: "contactName", name: "contactName",
    jobtitle: "jobTitle", title: "jobTitle", role: "jobTitle",
    email: "email", phone: "phone", phonenumber: "phone",
    linkedinurl: "linkedinUrl", linkedin: "linkedinUrl",
    website: "website", url: "website",
    industry: "industry", companysize: "companySize", size: "companySize",
    location: "location", city: "location", geography: "location",
  };
  const fields = header.map(h => map[h] ?? null);
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseLine(lines[i]);
    const row: Record<string, string> = {};
    fields.forEach((f, idx) => {
      if (f && vals[idx]) row[f] = vals[idx];
    });
    if (row.companyName) rows.push(row);
  }
  return rows;
}

export default function LeadsPage() {
  const utils = trpc.useUtils();
  const { products, activeProductId } = useProducts();
  const { data: leads, isLoading } = trpc.leadgen.leads.list.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );

  const [search, setSearch] = useState("");
  const [scoreFilter, setScoreFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [ratingFilter, setRatingFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<string>("newest");
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discoverCount, setDiscoverCount] = useState("8");
  const [discoverMode, setDiscoverMode] = useState<"verified" | "ai">("verified");
  const [discoverLocation, setDiscoverLocation] = useState("");
  const [manualForm, setManualForm] = useState({ companyName: "", contactName: "", jobTitle: "", email: "", phone: "", website: "", industry: "", location: "" });
  const fileRef = useRef<HTMLInputElement>(null);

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
    onSuccess: () => {
      utils.leadgen.leads.list.invalidate();
      toast.success("Lead added");
      setAddOpen(false);
      setManualForm({ companyName: "", contactName: "", jobTitle: "", email: "", phone: "", website: "", industry: "", location: "" });
    },
    onError: e => toast.error(e.message),
  });
  const importMutation = trpc.leadgen.leads.importCsv.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      toast.success(`${r.count} leads imported from CSV`);
    },
    onError: e => toast.error(e.message),
  });
  const researchAllMutation = trpc.leadgen.research.runAll.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.analytics.overview.invalidate();
      toast.success(`Researched & scored ${r.done} leads${r.remaining > 0 ? ` — ${r.remaining} remaining, run again` : ""}`);
    },
    onError: e => toast.error(e.message),
  });

  const filtered = useMemo(() => {
    let list = leads ?? [];
    if (scoreFilter !== "all") {
      list = scoreFilter === "unscored"
        ? list.filter(l => !l.scoreLabel)
        : list.filter(l => l.scoreLabel === scoreFilter);
    }
    if (sourceFilter !== "all") {
      list = list.filter(l => l.source === sourceFilter);
    }
    if (ratingFilter !== "all") {
      const min = parseFloat(ratingFilter);
      list = list.filter(l => {
        const r = extractRating(l.sourceDetail);
        return r !== null && r >= min;
      });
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
      case "rating":
        sorted.sort((a, b) => (extractRating(b.sourceDetail) ?? -1) - (extractRating(a.sourceDetail) ?? -1));
        break;
      case "score":
        sorted.sort((a, b) => (b.scoreValue ?? -1) - (a.scoreValue ?? -1));
        break;
      case "company":
        sorted.sort((a, b) => a.companyName.localeCompare(b.companyName));
        break;
      default: // newest
        sorted.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    return sorted;
  }, [leads, search, scoreFilter, sourceFilter, ratingFilter, sortBy]);

  const unresearchedCount = (leads ?? []).filter(l => l.researchStatus === "pending" || l.researchStatus === "failed").length;

  const [exporting, setExporting] = useState(false);
  const handleExport = () => {
    if (filtered.length === 0) {
      toast.error("No leads match the current filters — nothing to export");
      return;
    }
    setExporting(true);
    try {
      const esc = (v: unknown): string => {
        const s = v == null ? "" : String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const header = [
        "Company", "Contact", "Job Title", "Email", "Phone", "Website", "LinkedIn",
        "Industry", "Company Size", "Location", "Google Rating", "Source", "Source Detail",
        "Score", "Score Value", "Score Reasoning", "Stage", "Company Background", "Pain Points", "ICP Relevance",
      ];
      const rows = filtered.map(l => [
        l.companyName, l.contactName, l.jobTitle, l.email, l.phone, l.website, l.linkedinUrl,
        l.industry, l.companySize, l.location, extractRating(l.sourceDetail) ?? "", l.source, l.sourceDetail,
        l.scoreLabel, l.scoreValue, l.scoreReasoning, l.stage, l.companyBackground, l.painPoints, l.icpRelevance,
      ].map(esc).join(","));
      const csv = [header.map(esc).join(","), ...rows].join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `leads-export-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`${filtered.length} lead${filtered.length === 1 ? "" : "s"} exported (respects current filters)`);
    } finally {
      setExporting(false);
    }
  };

  const handleCsvFile = (file: File) => {
    if (!activeProductId) return;
    const reader = new FileReader();
    reader.onload = () => {
      const rows = parseCsv(String(reader.result ?? ""));
      if (rows.length === 0) {
        toast.error("No valid rows found. CSV needs a header row with at least a Company Name column.");
        return;
      }
      importMutation.mutate({ productId: activeProductId, rows: rows as { companyName: string }[] });
    };
    reader.readAsText(file);
  };

  if (products.length === 0) {
    return (
      <div className="container py-6">
        <PageHeader title="Leads" subtitle="Discover, import, and manage leads" />
        <EmptyState
          title="Create a product first"
          description="Leads belong to a product. Set up your product and ICP before adding leads."
          action={
            <Link href="/products">
              <Button className="font-mono-label text-xs">Go to products</Button>
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="container py-6">
      <PageHeader
        title="Leads"
        subtitle={`${(leads ?? []).length} leads in database`}
        actions={
          <>
            <ProductSelector />
            <Button variant="outline" className="font-mono-label text-xs" onClick={handleExport} disabled={exporting || (leads ?? []).length === 0}>
              <Download className="h-4 w-4 mr-1" /> Export
            </Button>
            <Button variant="outline" className="font-mono-label text-xs" onClick={() => fileRef.current?.click()} disabled={importMutation.isPending}>
              <Upload className="h-4 w-4 mr-1" /> {importMutation.isPending ? "Importing…" : "CSV"}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) handleCsvFile(f);
                e.target.value = "";
              }}
            />
            <Button variant="outline" className="font-mono-label text-xs" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4 mr-1" /> Add
            </Button>
            <Button className="font-mono-label text-xs" onClick={() => setDiscoverOpen(true)}>
              <Sparkles className="h-4 w-4 mr-1" /> AI Discover
            </Button>
          </>
        }
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search company, contact, industry…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Select value={scoreFilter} onValueChange={setScoreFilter}>
          <SelectTrigger className="w-[140px] font-mono-label text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="font-mono-label text-xs">All scores</SelectItem>
            <SelectItem value="hot" className="font-mono-label text-xs">Hot</SelectItem>
            <SelectItem value="warm" className="font-mono-label text-xs">Warm</SelectItem>
            <SelectItem value="cold" className="font-mono-label text-xs">Cold</SelectItem>
            <SelectItem value="unscored" className="font-mono-label text-xs">Unscored</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sourceFilter} onValueChange={setSourceFilter}>
          <SelectTrigger className="w-[150px] font-mono-label text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="font-mono-label text-xs">All sources</SelectItem>
            <SelectItem value="places" className="font-mono-label text-xs">Verified (Places)</SelectItem>
            <SelectItem value="web_search" className="font-mono-label text-xs">AI Discovery</SelectItem>
            <SelectItem value="csv_import" className="font-mono-label text-xs">CSV Import</SelectItem>
            <SelectItem value="manual" className="font-mono-label text-xs">Manual</SelectItem>
          </SelectContent>
        </Select>
        <Select value={ratingFilter} onValueChange={setRatingFilter}>
          <SelectTrigger className="w-[140px] font-mono-label text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="font-mono-label text-xs">Any rating</SelectItem>
            <SelectItem value="4.5" className="font-mono-label text-xs">4.5+ stars</SelectItem>
            <SelectItem value="4" className="font-mono-label text-xs">4.0+ stars</SelectItem>
            <SelectItem value="3.5" className="font-mono-label text-xs">3.5+ stars</SelectItem>
            <SelectItem value="3" className="font-mono-label text-xs">3.0+ stars</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sortBy} onValueChange={setSortBy}>
          <SelectTrigger className="w-[150px] font-mono-label text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="newest" className="font-mono-label text-xs">Newest first</SelectItem>
            <SelectItem value="score" className="font-mono-label text-xs">Score high→low</SelectItem>
            <SelectItem value="rating" className="font-mono-label text-xs">Rating high→low</SelectItem>
            <SelectItem value="company" className="font-mono-label text-xs">Company A→Z</SelectItem>
          </SelectContent>
        </Select>
        {unresearchedCount > 0 && (
          <Button
            variant="outline"
            className="font-mono-label text-xs border-primary text-primary"
            disabled={researchAllMutation.isPending || !activeProductId}
            onClick={() => activeProductId && researchAllMutation.mutate({ productId: activeProductId })}
          >
            <Wand2 className="h-4 w-4 mr-1" />
            {researchAllMutation.isPending ? "Researching…" : `Research all (${unresearchedCount})`}
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-14" />)}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={(leads ?? []).length === 0 ? "No leads yet" : "No matches"}
          description={(leads ?? []).length === 0
            ? "Use AI Discover to find leads matching your ICP, import a CSV, or add leads manually."
            : "No leads match the current search or filter."}
          action={(leads ?? []).length === 0 ? (
            <Button className="font-mono-label text-xs" onClick={() => setDiscoverOpen(true)}>
              <Sparkles className="h-4 w-4 mr-1" /> AI Discover
            </Button>
          ) : undefined}
        />
      ) : (
        <div className="border border-border overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary/50">
                <th className="font-mono-label text-[9px] text-left p-3">Company</th>
                <th className="font-mono-label text-[9px] text-left p-3 hidden md:table-cell">Contact</th>
                <th className="font-mono-label text-[9px] text-left p-3 hidden lg:table-cell">Industry</th>
                <th className="font-mono-label text-[9px] text-left p-3 hidden lg:table-cell">Location</th>
                <th className="font-mono-label text-[9px] text-left p-3 hidden lg:table-cell">Rating</th>
                <th className="font-mono-label text-[9px] text-left p-3">Score</th>
                <th className="font-mono-label text-[9px] text-left p-3 hidden sm:table-cell">Stage</th>
                <th className="font-mono-label text-[9px] text-left p-3 hidden md:table-cell">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map(l => (
                <tr key={l.id} className="hover:bg-secondary/60 transition-colors">
                  <td className="p-3">
                    <Link href={`/leads/${l.id}`} className="font-medium hover:text-primary transition-colors">
                      {l.companyName}
                    </Link>
                  </td>
                  <td className="p-3 hidden md:table-cell">
                    <div>{l.contactName || "—"}</div>
                    <div className="text-xs text-muted-foreground">{l.jobTitle || ""}</div>
                  </td>
                  <td className="p-3 hidden lg:table-cell text-muted-foreground">{l.industry || "—"}</td>
                  <td className="p-3 hidden lg:table-cell text-muted-foreground">{l.location || "—"}</td>
                  <td className="p-3 hidden lg:table-cell">
                    {(() => {
                      const r = extractRating(l.sourceDetail);
                      return r !== null ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium">
                          <Star className="h-3 w-3 fill-amber-400 text-amber-400" /> {r.toFixed(1)}
                        </span>
                      ) : <span className="text-muted-foreground">—</span>;
                    })()}
                  </td>
                  <td className="p-3"><ScoreBadge score={l.scoreLabel} /></td>
                  <td className="p-3 hidden sm:table-cell"><StageBadge stage={l.stage} /></td>
                  <td className="p-3 hidden md:table-cell"><SourceTag source={l.source} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* AI Discover dialog */}
      <Dialog open={discoverOpen} onOpenChange={setDiscoverOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="swiss-heading text-xl flex items-center gap-2">
              <span className="swiss-square" /> Lead discovery
            </DialogTitle>
            <DialogDescription>
              {discoverMode === "verified"
                ? "Find real, verified businesses on Google Places in a specific location."
                : "AI generates ICP-matched prospect suggestions from your query."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 border border-border">
              <button
                type="button"
                className={`font-mono-label text-[10px] py-2 transition-colors ${discoverMode === "verified" ? "bg-foreground text-background" : "bg-background text-foreground hover:bg-secondary"}`}
                onClick={() => setDiscoverMode("verified")}
              >
                Verified (Google Places)
              </button>
              <button
                type="button"
                className={`font-mono-label text-[10px] py-2 transition-colors ${discoverMode === "ai" ? "bg-foreground text-background" : "bg-background text-foreground hover:bg-secondary"}`}
                onClick={() => setDiscoverMode("ai")}
              >
                AI Suggestions
              </button>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">
                {discoverMode === "verified" ? "Business type *" : "Search query *"}
              </Label>
              <Input
                value={discoverQuery}
                onChange={e => setDiscoverQuery(e.target.value)}
                placeholder={discoverMode === "verified"
                  ? "e.g. building material suppliers"
                  : "e.g. logistics companies in Mumbai with truck fleets"}
              />
            </div>
            {discoverMode === "verified" && (
              <div className="space-y-1.5">
                <Label className="font-mono-label text-[10px]">Location (city / area) *</Label>
                <Input
                  value={discoverLocation}
                  onChange={e => setDiscoverLocation(e.target.value)}
                  placeholder="e.g. Mumbai, Maharashtra"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Number of leads</Label>
              <Select value={discoverCount} onValueChange={setDiscoverCount}>
                <SelectTrigger className="font-mono-label text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["5", "8", "10", "15", "20"].map(n => (
                    <SelectItem key={n} value={n} className="font-mono-label text-xs">{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="font-mono-label text-xs" onClick={() => setDiscoverOpen(false)}>Cancel</Button>
            {discoverMode === "verified" ? (
              <Button
                className="font-mono-label text-xs"
                disabled={discoverVerifiedMutation.isPending || discoverQuery.trim().length < 2 || discoverLocation.trim().length < 2 || !activeProductId}
                onClick={() => activeProductId && discoverVerifiedMutation.mutate({ productId: activeProductId, query: discoverQuery.trim(), location: discoverLocation.trim(), count: Number(discoverCount) })}
              >
                {discoverVerifiedMutation.isPending ? "Searching Google Places…" : "Find verified businesses"}
              </Button>
            ) : (
              <Button
                className="font-mono-label text-xs"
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
            <DialogTitle className="swiss-heading text-xl flex items-center gap-2">
              <span className="swiss-square" /> Add lead
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5">
              <Label className="font-mono-label text-[10px]">Company name *</Label>
              <Input value={manualForm.companyName} onChange={e => setManualForm(f => ({ ...f, companyName: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Contact name</Label>
              <Input value={manualForm.contactName} onChange={e => setManualForm(f => ({ ...f, contactName: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Job title</Label>
              <Input value={manualForm.jobTitle} onChange={e => setManualForm(f => ({ ...f, jobTitle: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Email</Label>
              <Input type="email" value={manualForm.email} onChange={e => setManualForm(f => ({ ...f, email: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Phone</Label>
              <Input value={manualForm.phone} onChange={e => setManualForm(f => ({ ...f, phone: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Website</Label>
              <Input value={manualForm.website} onChange={e => setManualForm(f => ({ ...f, website: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Industry</Label>
              <Input value={manualForm.industry} onChange={e => setManualForm(f => ({ ...f, industry: e.target.value }))} />
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label className="font-mono-label text-[10px]">Location</Label>
              <Input value={manualForm.location} onChange={e => setManualForm(f => ({ ...f, location: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="font-mono-label text-xs" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button
              className="font-mono-label text-xs"
              disabled={createMutation.isPending || !manualForm.companyName.trim() || !activeProductId}
              onClick={() => activeProductId && createMutation.mutate({ productId: activeProductId, ...manualForm })}
            >
              {createMutation.isPending ? "Adding…" : "Add lead"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
