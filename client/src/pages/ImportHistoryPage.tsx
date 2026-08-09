import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Clock,
  FileSpreadsheet,
  PauseCircle,
  PlayCircle,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { PageHeader, EmptyState, ScoreBadge } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

type JobStatus = "importing" | "queued" | "researching" | "done" | "failed";

const STATUS_META: Record<JobStatus, { label: string; className: string; Icon: typeof Clock }> = {
  importing: { label: "IMPORTING", className: "text-muted-foreground border-border", Icon: Loader2 },
  queued: { label: "QUEUED", className: "text-muted-foreground border-border", Icon: Clock },
  researching: { label: "RESEARCHING", className: "text-primary border-primary", Icon: Loader2 },
  done: { label: "COMPLETE", className: "text-foreground border-border", Icon: CheckCircle2 },
  failed: { label: "FAILED", className: "text-destructive border-destructive", Icon: AlertTriangle },
};

const LEAD_STATUS_LABEL: Record<string, string> = {
  pending: "PENDING",
  researching: "RUNNING",
  done: "DONE",
  failed: "FAILED",
};

function ProgressBar({ done, failed, total }: { done: number; failed: number; total: number }) {
  if (total === 0) return null;
  const donePct = (done / total) * 100;
  const failedPct = (failed / total) * 100;
  return (
    <div className="h-1.5 w-full bg-muted overflow-hidden flex">
      <div
        className="h-full bg-primary transition-[width] duration-300"
        style={{ width: `${donePct}%`, transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)" }}
      />
      <div
        className="h-full bg-destructive/60 transition-[width] duration-300"
        style={{ width: `${failedPct}%`, transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)" }}
      />
    </div>
  );
}

function JobLeads({ jobId }: { jobId: number }) {
  const { data, isLoading } = trpc.leadgen.imports.jobLeads.useQuery({ jobId });

  if (isLoading) {
    return (
      <div className="space-y-1.5 p-4 pt-0">
        {[1, 2, 3].map(i => <Skeleton key={i} className="h-8" />)}
      </div>
    );
  }
  if (!data || data.length === 0) {
    return (
      <p className="px-4 pb-4 text-sm text-muted-foreground">
        No leads are linked to this import — every row was a duplicate or was skipped.
      </p>
    );
  }

  return (
    <div className="px-4 pb-4">
      <div className="border border-border divide-y divide-border">
        {data.map(lead => (
          <div key={lead.id} className="flex items-center gap-3 px-3 py-2">
            <span
              className={`font-mono-label text-[9px] w-16 shrink-0 ${
                lead.researchStatus === "failed"
                  ? "text-destructive"
                  : lead.researchStatus === "done"
                    ? "text-foreground"
                    : "text-muted-foreground"
              }`}
            >
              {LEAD_STATUS_LABEL[lead.researchStatus] ?? lead.researchStatus.toUpperCase()}
            </span>
            <Link
              href={`/leads/${lead.id}`}
              className="text-sm truncate hover:text-primary transition-colors flex-1"
            >
              {lead.companyName}
            </Link>
            {lead.scoreValue !== null && lead.scoreValue !== undefined && (
              <span className="font-mono-label text-[9px] text-muted-foreground shrink-0">
                {lead.scoreValue}
              </span>
            )}
            <div className="shrink-0">
              <ScoreBadge score={lead.scoreLabel} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ImportHistoryPage() {
  const { activeProductId } = useProducts();
  const utils = trpc.useUtils();
  const [expanded, setExpanded] = useState<number | null>(null);

  const { data: jobs, isLoading } = trpc.leadgen.imports.history.useQuery(
    { productId: activeProductId, limit: 20 },
    {
      // Keep counters fresh while any job still has work in flight.
      refetchInterval: q => {
        const rows = q.state.data;
        const active = rows?.some(j => j.status === "queued" || j.status === "researching");
        return active ? 8000 : false;
      },
    },
  );

  const rerun = trpc.leadgen.imports.rerunFailed.useMutation({
    onSuccess: res => {
      if (res.requeued === 0) {
        toast.info("Nothing to re-run — no failed companies in this import.");
        return;
      }
      toast.success(
        `${res.requeued} ${res.requeued === 1 ? "company" : "companies"} re-queued. Research resumes in the background.`,
      );
      utils.leadgen.imports.history.invalidate();
      utils.leadgen.imports.jobLeads.invalidate();
      utils.leadgen.leads.invalidate();
    },
    onError: e => toast.error(e.message || "Could not re-queue the failed companies."),
  });

  const toggleAuto = trpc.leadgen.imports.setAutoResearch.useMutation({
    onSuccess: () => utils.leadgen.imports.history.invalidate(),
    onError: e => toast.error(e.message || "Could not change auto-research."),
  });

  return (
    <div className="container py-6">
      <PageHeader
        title="Import History"
        subtitle="Every company list you uploaded, its research progress, and retries"
      />

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-20" />)}
        </div>
      ) : (jobs ?? []).length === 0 ? (
        <EmptyState
          title="No imports yet"
          description="Upload a CSV or Excel list of company names from the Leads page and it will appear here with live research progress."
          action={
            <Link href="/leads">
              <Button variant="outline" className="font-mono-label text-xs">
                GO TO LEADS
              </Button>
            </Link>
          }
        />
      ) : (
        <div className="space-y-3">
          {(jobs ?? []).map(job => {
            const meta = STATUS_META[job.status as JobStatus] ?? STATUS_META.queued;
            const isOpen = expanded === job.id;
            const spinning = job.status === "researching" || job.status === "importing";
            const rerunning = rerun.isPending && rerun.variables?.jobId === job.id;
            const togglingAuto = toggleAuto.isPending && toggleAuto.variables?.jobId === job.id;

            return (
              <div key={job.id} className="border border-border">
                <div className="p-4">
                  <div className="flex items-start gap-3 flex-wrap sm:flex-nowrap">
                    <button
                      onClick={() => setExpanded(isOpen ? null : job.id)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-expanded={isOpen}
                    >
                      {isOpen
                        ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                        : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
                      <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="text-sm font-medium truncate group-hover:text-primary transition-colors">
                        {job.filename}
                      </span>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`font-mono-label text-[9px] px-1.5 py-0.5 border flex items-center gap-1 ${meta.className}`}
                      >
                        <meta.Icon className={`h-3 w-3 ${spinning ? "animate-spin" : ""}`} />
                        {meta.label}
                      </span>
                      <span className="font-mono-label text-[9px] text-muted-foreground hidden sm:inline">
                        {new Date(job.createdAt).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-x-4 gap-y-2">
                    {[
                      { label: "IMPORTED", value: job.createdCount },
                      { label: "RESEARCHED", value: job.progress.done },
                      { label: "PENDING", value: job.progress.pending + job.progress.researching },
                      { label: "FAILED", value: job.progress.failed, accent: job.progress.failed > 0 },
                      { label: "DUPLICATES", value: job.duplicateCount },
                      { label: "SKIPPED", value: job.skippedCount },
                    ].map(stat => (
                      <div key={stat.label}>
                        <div className="font-mono-label text-[9px] text-muted-foreground">{stat.label}</div>
                        <div className={`text-lg leading-tight ${stat.accent ? "text-destructive" : ""}`}>
                          {stat.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {job.progress.total > 0 && (
                    <div className="mt-3">
                      <ProgressBar
                        done={job.progress.done}
                        failed={job.progress.failed}
                        total={job.progress.total}
                      />
                      <div className="mt-1.5 flex items-center justify-between gap-3 flex-wrap">
                        <span className="font-mono-label text-[9px] text-muted-foreground">
                          {job.progress.done + job.progress.failed} / {job.progress.total} PROCESSED
                          {job.companyColumn ? ` · COLUMN "${job.companyColumn}"` : ""}
                          {job.finishedAt ? ` · FINISHED ${new Date(job.finishedAt).toLocaleString()}` : ""}
                        </span>

                        <div className="flex items-center gap-2">
                          {job.progress.pending + job.progress.researching > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="font-mono-label text-[10px] h-7"
                              disabled={togglingAuto}
                              onClick={() =>
                                toggleAuto.mutate({ jobId: job.id, enabled: !job.autoResearch })
                              }
                            >
                              {togglingAuto ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : job.autoResearch ? (
                                <PauseCircle className="h-3 w-3" />
                              ) : (
                                <PlayCircle className="h-3 w-3" />
                              )}
                              {job.autoResearch ? "PAUSE" : "RESUME"}
                            </Button>
                          )}
                          {job.progress.failed > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="font-mono-label text-[10px] h-7"
                              disabled={rerunning}
                              onClick={() => rerun.mutate({ jobId: job.id })}
                            >
                              {rerunning
                                ? <Loader2 className="h-3 w-3 animate-spin" />
                                : <RotateCcw className="h-3 w-3" />}
                              RE-RUN {job.progress.failed} FAILED
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {isOpen && <JobLeads jobId={job.id} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
