import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { forecastImport, formatDuration } from "@shared/importForecast";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { FileSpreadsheet, Loader2, Upload, X } from "lucide-react";

const SPREADSHEET_RE = /\.(xlsx|xlsm|xls)$/i;

interface AnalyzeResult {
  companyColumn: string;
  totalRowsSeen: number;
  parsed: number;
  skipped: number;
  duplicatesInFile: number;
  duplicatesExisting: number;
  willImport: number;
  preview: string[];
  truncated: boolean;
}

/** Read a File as plain text (CSV) or base64 (spreadsheets). */
function readFile(file: File): Promise<{ content: string; encoding: "text" | "base64" }> {
  const isSheet = SPREADSHEET_RE.test(file.name);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that file"));
    reader.onload = () => {
      if (isSheet) {
        const buf = reader.result as ArrayBuffer;
        let binary = "";
        const bytes = new Uint8Array(buf);
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          const chunk = bytes.subarray(i, i + CHUNK);
          binary += String.fromCharCode.apply(null, Array.prototype.slice.call(chunk));
        }
        resolve({ content: btoa(binary), encoding: "base64" });
      } else {
        resolve({ content: String(reader.result ?? ""), encoding: "text" });
      }
    };
    if (isSheet) reader.readAsArrayBuffer(file);
    else reader.readAsText(file);
  });
}

export function BulkImportDialog({
  open,
  onOpenChange,
  productId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  productId: number | null;
}) {
  const utils = trpc.useUtils();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [payload, setPayload] = useState<{ content: string; encoding: "text" | "base64" } | null>(null);
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [autoResearch, setAutoResearch] = useState(true);
  const [jobId, setJobId] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const reset = () => {
    setFile(null);
    setPayload(null);
    setAnalysis(null);
    setJobId(null);
    setDragging(false);
  };

  const analyzeMutation = trpc.leadgen.imports.analyze.useMutation({
    onSuccess: r => setAnalysis(r),
    onError: e => {
      toast.error(e.message);
      reset();
    },
  });

  const runMutation = trpc.leadgen.imports.run.useMutation({
    onSuccess: r => {
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.analytics.overview.invalidate();
      toast.success(
        `${r.imported} compan${r.imported === 1 ? "y" : "ies"} imported` +
          (r.duplicatesExisting > 0 ? ` — ${r.duplicatesExisting} duplicate${r.duplicatesExisting === 1 ? "" : "s"} skipped` : "")
      );
      if (r.autoResearch) setJobId(r.jobId);
      else onOpenChange(false);
    },
    onError: e => toast.error(e.message),
  });

  // Progress polling: also nudges the background queue forward each tick.
  const statusQuery = trpc.leadgen.imports.status.useQuery(
    { jobId: jobId ?? 0, drain: false },
    { enabled: jobId != null, refetchInterval: jobId != null ? 4000 : false }
  );
  const drainMutation = trpc.leadgen.imports.drain.useMutation();

  const status = statusQuery.data;
  const finished = status?.job.status === "done" || status?.job.status === "failed";

  useEffect(() => {
    if (jobId == null || finished || drainMutation.isPending) return;
    const t = setTimeout(() => {
      drainMutation.mutate(
        { jobId },
        {
          onSuccess: () => {
            utils.leadgen.imports.status.invalidate({ jobId, drain: false });
            utils.leadgen.leads.list.invalidate();
          },
        }
      );
    }, 300);
    return () => clearTimeout(t);
    // Re-runs whenever a drain settles or fresh progress arrives.
  }, [jobId, finished, drainMutation.isPending, status?.progress.done, status?.progress.failed]);

  useEffect(() => {
    if (finished && status) {
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.analytics.overview.invalidate();
    }
  }, [finished]);

  const pickFile = async (f: File) => {
    if (!productId) return;
    setFile(f);
    setAnalysis(null);
    try {
      const p = await readFile(f);
      setPayload(p);
      analyzeMutation.mutate({ productId, filename: f.name, content: p.content, encoding: p.encoding });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read that file");
      reset();
    }
  };

  const handleImport = () => {
    if (!productId || !file || !payload) return;
    runMutation.mutate({
      productId,
      filename: file.name,
      content: payload.content,
      encoding: payload.encoding,
      autoResearch,
    });
  };

  const progressPct = status && status.progress.total > 0
    ? Math.round(((status.progress.done + status.progress.failed) / status.progress.total) * 100)
    : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={v => {
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono-label text-sm uppercase tracking-wide">Import company list</DialogTitle>
          <DialogDescription className="text-xs">
            Upload a CSV or Excel file of company names. LeadLine detects the company column, skips duplicates, and can research every company automatically.
          </DialogDescription>
        </DialogHeader>

        {/* Stage 3: running import with progress */}
        {jobId != null ? (
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between">
              <span className="font-mono-label text-xs uppercase tracking-wide text-muted-foreground">
                {finished ? "Research complete" : "Researching companies"}
              </span>
              <span className="font-mono-label text-xs">{progressPct}%</span>
            </div>
            <Progress value={progressPct} />
            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { label: "Total", value: status?.progress.total ?? 0 },
                { label: "Researched", value: status?.progress.done ?? 0 },
                { label: "Pending", value: (status?.progress.pending ?? 0) + (status?.progress.researching ?? 0) },
                { label: "Failed", value: status?.progress.failed ?? 0 },
              ].map(s => (
                <div key={s.label} className="rounded-md border border-border/60 p-2">
                  <div className="font-mono-label text-[10px] uppercase tracking-wide text-muted-foreground">{s.label}</div>
                  <div className="text-lg font-semibold tabular-nums">{s.value}</div>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {finished
                ? "All imported companies have been researched and scored. You can close this dialog."
                : "Research runs in small batches in the background. You can close this dialog — it continues on the server and picks up where it left off."}
            </p>
            <DialogFooter>
              <Button variant="outline" className="font-mono-label text-xs" onClick={() => onOpenChange(false)}>
                {finished ? "Done" : "Close and keep running"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            {/* Stage 1: file picker */}
            {!file ? (
              <div
                role="button"
                tabIndex={0}
                onClick={() => inputRef.current?.click()}
                onKeyDown={e => { if (e.key === "Enter" || e.key === " ") inputRef.current?.click(); }}
                onDragOver={e => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={e => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void pickFile(f);
                }}
                className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center transition-colors duration-150 ${
                  dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/60"
                }`}
              >
                <FileSpreadsheet className="h-6 w-6 text-muted-foreground" />
                <p className="font-mono-label text-xs uppercase tracking-wide">Drop file or click to browse</p>
                <p className="text-xs text-muted-foreground">.csv, .xlsx or .xls — up to 1,000 companies</p>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2">
                <div className="flex items-center gap-2 truncate">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate text-xs">{file.name}</span>
                </div>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={reset} aria-label="Remove file">
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}

            <input
              ref={inputRef}
              type="file"
              accept=".csv,.xlsx,.xls,.xlsm,text/csv"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void pickFile(f);
                e.target.value = "";
              }}
            />

            {analyzeMutation.isPending && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading file…
              </div>
            )}

            {/* Stage 2: preview */}
            {analysis && (
              <div className="space-y-3 rounded-md border border-border/60 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono-label text-[10px] uppercase">
                    Column: {analysis.companyColumn || "auto"}
                  </Badge>
                  <Badge variant="secondary" className="font-mono-label text-[10px] uppercase">
                    {analysis.willImport} to import
                  </Badge>
                  {analysis.duplicatesExisting > 0 && (
                    <Badge variant="outline" className="font-mono-label text-[10px] uppercase">
                      {analysis.duplicatesExisting} already in database
                    </Badge>
                  )}
                  {analysis.duplicatesInFile > 0 && (
                    <Badge variant="outline" className="font-mono-label text-[10px] uppercase">
                      {analysis.duplicatesInFile} repeated in file
                    </Badge>
                  )}
                  {analysis.skipped > 0 && (
                    <Badge variant="outline" className="font-mono-label text-[10px] uppercase">
                      {analysis.skipped} unusable rows
                    </Badge>
                  )}
                </div>
                {analysis.preview.length > 0 && (
                  <div className="space-y-1">
                    <p className="font-mono-label text-[10px] uppercase tracking-wide text-muted-foreground">Preview</p>
                    <ul className="space-y-0.5 text-xs">
                      {analysis.preview.map(name => (
                        <li key={name} className="truncate text-muted-foreground">{name}</li>
                      ))}
                      {analysis.willImport > analysis.preview.length && (
                        <li className="text-muted-foreground/70">+{analysis.willImport - analysis.preview.length} more</li>
                      )}
                    </ul>
                  </div>
                )}
                {analysis.truncated && (
                  <p className="text-xs text-amber-600 dark:text-amber-500">
                    Only the first 1,000 rows will be imported. Split the file to import more.
                  </p>
                )}
                <div className="flex items-center justify-between gap-3 rounded-md bg-muted/40 p-2">
                  <div className="space-y-0.5">
                    <Label htmlFor="auto-research" className="font-mono-label text-xs uppercase tracking-wide">
                      Auto-research after import
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Researches and scores each company in the background.
                    </p>
                  </div>
                  <Switch id="auto-research" checked={autoResearch} onCheckedChange={setAutoResearch} />
                </div>

                {/* Up-front time forecast, so a 200-row file does not surprise anyone.
                    Projected from per-lead timings measured on real leads. */}
                {analysis.willImport > 0 && (() => {
                  const f = forecastImport(analysis.willImport, autoResearch);
                  return (
                    <div className="space-y-1.5 rounded-md border border-border/60 p-2">
                      <p className="font-mono-label text-[10px] uppercase tracking-wide text-muted-foreground">
                        Estimated time
                      </p>
                      <div className="space-y-1 text-[11px]">
                        <p className="text-foreground">
                          Rows land in your leads list <span className="font-medium">immediately</span>. Enrichment then
                          runs in the background:
                        </p>
                        {f.research && (
                          <p className="text-muted-foreground">
                            Company basics (industry, location, size) —{" "}
                            <span className="text-foreground">{formatDuration(f.research.openS)}</span>
                          </p>
                        )}
                        <p className="text-muted-foreground">
                          Verified contacts (decision-makers, checked email &amp; phone) —{" "}
                          <span className="text-foreground">{formatDuration(f.extract.openS)}</span>
                        </p>
                        <p className="pt-0.5 text-muted-foreground/80">
                          Keep this tab open for {formatDuration(f.totalOpenS)} total, or close it and the background
                          scheduler finishes in {formatDuration(f.totalClosedS)}. Nothing is lost either way — progress
                          is saved after every lead.
                        </p>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            <DialogFooter>
              <Button variant="outline" className="font-mono-label text-xs" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                className="font-mono-label text-xs"
                disabled={!analysis || analysis.willImport === 0 || runMutation.isPending}
                onClick={handleImport}
              >
                {runMutation.isPending ? (
                  <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> Importing…</>
                ) : (
                  <><Upload className="mr-1 h-3.5 w-3.5" /> Import {analysis?.willImport ?? 0}</>
                )}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
