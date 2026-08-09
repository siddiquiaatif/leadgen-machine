import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { forecastImport, formatDuration } from "@shared/importForecast";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Badge, Metric } from "@/components/leadline/Terminal";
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
  columnMapping?: Partial<Record<string, string>>;
  enrichedPreview?: Array<{
    companyName: string;
    website: string | null;
    location: string | null;
    industry: string | null;
    contactName: string | null;
    email: string | null;
    phone: string | null;
    companySize: string | null;
    notes: string | null;
  }>;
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
          <DialogTitle className="text-lg font-extrabold uppercase tracking-[-0.01em] flex items-center gap-2">
            <span aria-hidden style={{ color: "var(--accent-t)" }}>▪</span> Import company list
          </DialogTitle>
          <DialogDescription className="text-[11px] leading-relaxed">
            Upload a CSV or Excel file of company names. LeadLine detects the company column, skips duplicates, and can research every company automatically.
          </DialogDescription>
        </DialogHeader>

        {/* Stage 3: running import with progress */}
        {jobId != null ? (
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "var(--text-3)" }}>
                {finished ? "Pipeline complete" : "Processing companies"}
              </span>
              <span className="text-sm tabular-nums font-extrabold" style={{ color: "var(--accent-t)" }}>
                {progressPct}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden" style={{ background: "var(--surface-3)" }}>
              <div
                className="h-full transition-[width] duration-500"
                style={{
                  width: `${progressPct}%`,
                  background: "var(--accent-t)",
                  transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)",
                }}
              />
            </div>
            <div className="grid grid-cols-4 divide-x" style={{ border: "1px solid var(--border-t)", borderColor: "var(--border-t)" }}>
              {[
                { label: "Total", value: status?.progress.total },
                { label: "Researched", value: status?.progress.done },
                {
                  label: "Pending",
                  value: status == null ? undefined : status.progress.pending + status.progress.researching,
                },
                { label: "Failed", value: status?.progress.failed },
              ].map(s => (
                <div key={s.label} className="px-3 py-2" style={{ borderColor: "var(--border-t)" }}>
                  <Metric
                    label={s.label}
                    value={s.value ?? null}
                    provenance={status == null ? "unknown" : "measured"}
                    size="sm"
                  />
                </div>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              {finished
                ? "All imported companies have been processed (research, contacts, verification). You can close this dialog."
                : "The full pipeline (research → find contacts → verify) runs in small batches in the background. You can close this dialog — it continues on the server and picks up where it left off."}
            </p>
            <DialogFooter>
              <Button
                variant="outline"
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
                onClick={() => onOpenChange(false)}
              >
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
                className="flex cursor-pointer flex-col items-center gap-2 border border-dashed p-8 text-center transition-colors duration-150"
                style={{
                  borderColor: dragging ? "var(--accent-t)" : "var(--border-t)",
                  background: dragging ? "var(--surface-2)" : "transparent",
                }}
              >
                <FileSpreadsheet className="h-6 w-6" style={{ color: "var(--text-3)" }} />
                <p className="text-[11px] uppercase tracking-[0.18em]" style={{ color: "var(--text)" }}>
                  Drop file or click to browse
                </p>
                <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                  .csv, .xlsx or .xls — up to 1,000 companies
                </p>
              </div>
            ) : (
              <div
                className="flex items-center justify-between px-3 py-2"
                style={{ border: "1px solid var(--border-t)", background: "var(--surface-2)" }}
              >
                <div className="flex items-center gap-2 truncate">
                  <FileSpreadsheet className="h-4 w-4 shrink-0" style={{ color: "var(--text-3)" }} />
                  <span className="truncate text-[11px]" style={{ color: "var(--text)" }}>{file.name}</span>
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
              <div className="flex items-center gap-2 text-[11px]" style={{ color: "var(--text-3)" }}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading file…
              </div>
            )}

            {/* Stage 2: preview */}
            {analysis && (
              <div className="space-y-3 p-3" style={{ border: "1px solid var(--border-t)" }}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge role="muted">Column: {analysis.companyColumn || "auto-detected"}</Badge>
                  <Badge role="accent">{analysis.willImport} to import</Badge>
                  {analysis.duplicatesExisting > 0 && (
                    <Badge role="warn">{analysis.duplicatesExisting} already held</Badge>
                  )}
                  {analysis.duplicatesInFile > 0 && (
                    <Badge role="warn">{analysis.duplicatesInFile} repeated in file</Badge>
                  )}
                  {analysis.skipped > 0 && (
                    <Badge role="err">{analysis.skipped} unreadable rows</Badge>
                  )}
                </div>
                {/* Column mapping — shows which CSV headers mapped to which lead fields */}
                {analysis.columnMapping && Object.keys(analysis.columnMapping).length > 0 && (
                  <div className="space-y-1.5">
                    <p className="kv-key">Detected columns</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.entries(analysis.columnMapping) as [string, string][]).map(([field, header]) => (
                        <span
                          key={field}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] uppercase tracking-[0.12em]"
                          style={{ background: "var(--surface-2)", border: "1px solid var(--accent-t)", color: "var(--accent-t)" }}
                        >
                          <span style={{ color: "var(--text-3)" }}>{header}</span>
                          <span style={{ color: "var(--text-3)" }}>→</span>
                          <span>{field === "contactName" ? "contact" : field === "companySize" ? "employees" : field}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {/* Enriched preview table — shows first few rows with all detected fields */}
                {analysis.enrichedPreview && analysis.enrichedPreview.length > 0 && (() => {
                  const detectedFields = (Object.keys(analysis.columnMapping ?? {}) as string[])
                    .filter(f => analysis.enrichedPreview!.some(r => r[f as keyof typeof r]));
                  if (detectedFields.length === 0) return null;
                  return (
                    <div className="space-y-1">
                      <p className="kv-key">Data preview</p>
                      <div className="overflow-x-auto">
                        <table className="w-full text-[10px]" style={{ borderCollapse: "collapse" }}>
                          <thead>
                            <tr style={{ borderBottom: "1px solid var(--border-t)" }}>
                              <th className="py-1 pr-3 text-left uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>Company</th>
                              {detectedFields.map(f => (
                                <th key={f} className="py-1 pr-3 text-left uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>
                                  {f === "contactName" ? "Contact" : f === "companySize" ? "Employees" : f}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {analysis.enrichedPreview.map((row, i) => (
                              <tr key={i} style={{ borderBottom: "1px solid var(--hairline)" }}>
                                <td className="py-1 pr-3 font-medium truncate max-w-[120px]" style={{ color: "var(--text)" }}>{row.companyName}</td>
                                {detectedFields.map(f => (
                                  <td key={f} className="py-1 pr-3 truncate max-w-[100px]" style={{ color: "var(--text-2)" }}>
                                    {(row[f as keyof typeof row] as string | null) ?? <span style={{ color: "var(--text-3)" }}>—</span>}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {analysis.willImport > analysis.enrichedPreview.length && (
                        <p className="text-[10px]" style={{ color: "var(--text-3)" }}>
                          + {analysis.willImport - analysis.enrichedPreview.length} more rows not shown
                        </p>
                      )}
                    </div>
                  );
                })()}
                {analysis.truncated && (
                  <p className="text-[11px]" style={{ color: "var(--warn)" }}>
                    Only the first 1,000 rows will be imported. Split the file to import more.
                  </p>
                )}
                <div
                  className="flex items-center justify-between gap-3 p-2"
                  style={{ background: "var(--surface-2)", border: "1px solid var(--hairline)" }}
                >
                  <div className="space-y-0.5">
                    <Label htmlFor="auto-research" className="text-[10px] uppercase tracking-[0.18em]">
                      Auto-research after import
                    </Label>
                    <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                      Researches, scores, finds contacts, and verifies each company in the background.
                    </p>
                  </div>
                  <Switch id="auto-research" checked={autoResearch} onCheckedChange={setAutoResearch} />
                </div>

                {/* Up-front time forecast, so a 200-row file does not surprise anyone.
                    Projected from per-lead timings measured on real leads. */}
                {analysis.willImport > 0 && (() => {
                  const f = forecastImport(analysis.willImport, autoResearch);
                  return (
                    <div
                      className="space-y-1.5 p-2"
                      style={{ borderLeft: "3px solid var(--warn)", background: "var(--surface-2)" }}
                    >
                      <p className="kv-key">Estimated time — projected, not measured</p>
                      <div className="space-y-1 text-[11px]">
                        <p style={{ color: "var(--text)" }}>
                          Rows land in your leads list <span className="font-medium">immediately</span>. Enrichment then
                          runs in the background:
                        </p>
                        {f.research && (
                          <p style={{ color: "var(--text-2)" }}>
                            Step 1 — Company basics (industry, location, size) —{" "}
                            <span className="tabular-nums" style={{ color: "var(--text)" }}>
                              {formatDuration(f.research.openS)}
                            </span>
                          </p>
                        )}
                        <p style={{ color: "var(--text-2)" }}>
                          Step 2 — Find contact info (emails, phones, decision-makers) —{" "}
                          <span className="tabular-nums" style={{ color: "var(--text)" }}>
                            {formatDuration(f.extract.openS)}
                          </span>
                        </p>
                        <p className="pt-0.5" style={{ color: "var(--text-3)" }}>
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
              <Button
                variant="outline"
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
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
