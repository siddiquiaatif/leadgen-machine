import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Loader2,
  FileSpreadsheet,
  PauseCircle,
  PlayCircle,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { ScoreBadge } from "@/components/leadline/SwissBits";
import {
  PageHeader,
  EmptyState,
  Panel,
  Badge,
  Dot,
  Skeleton,
  SectionLabel,
  NO_VALUE,
  type BadgeRole,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";

type JobStatus = "importing" | "queued" | "researching" | "done" | "failed";

/**
 * Job status carries a glyph + role, so the five states stay distinguishable
 * without leaning on colour alone. `spin` marks the two states where work is
 * genuinely in flight — meaning the counters below are provisional.
 */
const STATUS_META: Record<JobStatus, { label: string; role: BadgeRole; glyph: string; dot: "ok" | "warn" | "err" | "off" | "idle"; spin: boolean }> = {
  importing: { label: "Importing", role: "muted", glyph: "↑", dot: "warn", spin: true },
  queued: { label: "Queued", role: "muted", glyph: "◷", dot: "off", spin: false },
  researching: { label: "Researching", role: "warn", glyph: "◐", dot: "warn", spin: true },
  done: { label: "Complete", role: "ok", glyph: "✓", dot: "ok", spin: false },
  failed: { label: "Failed", role: "err", glyph: "✕", dot: "err", spin: false },
};

const LEAD_STATUS_META: Record<string, { label: string; role: BadgeRole; glyph: string }> = {
  pending: { label: "Pending", role: "muted", glyph: "◷" },
  researching: { label: "Running", role: "warn", glyph: "◐" },
  done: { label: "Done", role: "ok", glyph: "✓" },
  failed: { label: "Failed", role: "err", glyph: "✕" },
};

/**
 * Two-segment progress bar: researched vs failed. The unfilled remainder is
 * deliberately left as bare surface — it represents work not yet attempted,
 * which is neither a success nor a failure.
 */
function ProgressBar({ done, failed, total }: { done: number; failed: number; total: number }) {
  if (total === 0) return null;
  const donePct = (done / total) * 100;
  const failedPct = (failed / total) * 100;
  return (
    <div
      className="h-1.5 w-full overflow-hidden flex"
      style={{ background: "var(--surface-3)" }}
      role="img"
      aria-label={`${done} researched, ${failed} failed, of ${total}`}
    >
      <div
        className="h-full transition-[width] duration-300"
        style={{ width: `${donePct}%`, background: "var(--ok)", transitionTimingFunction: "var(--ease)" }}
      />
      <div
        className="h-full transition-[width] duration-300"
        style={{ width: `${failedPct}%`, background: "var(--err)", transitionTimingFunction: "var(--ease)" }}
      />
    </div>
  );
}

/** One stat cell in a job's accounting row. */
function JobStat({
  label,
  value,
  role,
  hint,
}: {
  label: string;
  value: number;
  role?: BadgeRole;
  hint?: string;
}) {
  const zero = value === 0;
  return (
    <div className="min-w-0" title={hint}>
      <div className="kv-key truncate">{label}</div>
      <div
        className="text-lg leading-tight font-bold tabular-nums"
        style={{
          color: zero
            ? "var(--text-3)"
            : role === "err"
              ? "var(--err)"
              : role === "warn"
                ? "var(--warn)"
                : "var(--text)",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function JobLeads({ jobId }: { jobId: number }) {
  const { data, isLoading } = trpc.leadgen.imports.jobLeads.useQuery({ jobId });

  if (isLoading) {
    return (
      <div className="space-y-1.5 px-4 pb-4">
        <p className="kv-key mb-2">Loading linked leads</p>
        {[1, 2, 3].map(i => <Skeleton key={i} className="h-8 w-full" />)}
      </div>
    );
  }
  if (!data || data.length === 0) {
    return (
      <div className="px-4 pb-4">
        <div
          className="p-3 flex items-start gap-2.5"
          style={{ border: "1px dashed var(--border-strong)" }}
        >
          <Dot state="off" className="mt-1.5" />
          <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>
            No leads are linked to this import — every row was a duplicate of an existing lead or
            was skipped as unusable. Nothing was created, and nothing was lost.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 pb-4">
      <SectionLabel count={data.length}>Linked leads</SectionLabel>
      <div style={{ border: "1px solid var(--border-t)" }}>
        {data.map((lead, i) => {
          const meta = LEAD_STATUS_META[lead.researchStatus] ?? {
            label: lead.researchStatus,
            role: "muted" as BadgeRole,
            glyph: "·",
          };
          const hasScore = lead.scoreValue !== null && lead.scoreValue !== undefined;
          return (
            <div
              key={lead.id}
              className="flex items-center gap-3 px-3 py-2 row-t"
              style={{ borderTop: i === 0 ? undefined : "1px solid var(--border-t)" }}
            >
              <span className="shrink-0 w-[5.5rem]">
                <Badge role={meta.role} glyph={meta.glyph}>{meta.label}</Badge>
              </span>
              <Link href={`/leads/${lead.id}`} className="text-sm truncate flex-1 link-t">
                {lead.companyName}
              </Link>
              <span
                className="text-[10px] tabular-nums shrink-0 w-8 text-right"
                style={{ color: hasScore ? "var(--text-2)" : "var(--text-3)" }}
                title={hasScore ? `Score ${lead.scoreValue}` : "Not scored yet"}
              >
                {hasScore ? lead.scoreValue : NO_VALUE}
              </span>
              <div className="shrink-0">
                <ScoreBadge score={lead.scoreLabel} />
              </div>
            </div>
          );
        })}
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

  const anyActive = (jobs ?? []).some(j => j.status === "queued" || j.status === "researching");

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Ingestion"
        title="Import History"
        subtitle="Uploaded lists · research progress · retries"
        actions={
          anyActive ? (
            <Badge role="warn" glyph="◐" title="Counters refresh every 8 seconds while work is in flight">
              Live · refreshing
            </Badge>
          ) : null
        }
      />

      {isLoading ? (
        <div>
          <SectionLabel>Loading imports</SectionLabel>
          <div className="space-y-2">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-20 w-full" />)}
          </div>
        </div>
      ) : (jobs ?? []).length === 0 ? (
        <EmptyState
          glyph="↑"
          title="No imports yet"
          description="Upload a CSV or Excel list of company names from the Leads page and it will appear here with live research progress. Nothing has been uploaded on this account."
          action={
            <Link href="/leads">
              <Button variant="outline" className="h-9 text-[10px] uppercase tracking-[0.18em]">
                Go to leads
              </Button>
            </Link>
          }
        />
      ) : (
        <div>
          <SectionLabel count={(jobs ?? []).length}>Imports · newest first</SectionLabel>
          <div className="space-y-3">
            {(jobs ?? []).map(job => {
              const meta = STATUS_META[job.status as JobStatus] ?? STATUS_META.queued;
              const isOpen = expanded === job.id;
              const rerunning = rerun.isPending && rerun.variables?.jobId === job.id;
              const togglingAuto = toggleAuto.isPending && toggleAuto.variables?.jobId === job.id;
              const inFlight = job.progress.pending + job.progress.researching;
              const processed = job.progress.done + job.progress.failed;

              return (
                <Panel
                  key={job.id}
                  style={{
                    borderLeft: `3px solid ${
                      meta.role === "err"
                        ? "var(--err)"
                        : meta.role === "ok"
                          ? "var(--ok)"
                          : meta.role === "warn"
                            ? "var(--warn)"
                            : "var(--border-strong)"
                    }`,
                  }}
                >
                  <div className="p-4">
                    <div className="flex items-start gap-3 flex-wrap sm:flex-nowrap">
                      <button
                        onClick={() => setExpanded(isOpen ? null : job.id)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left group press-t focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-expanded={isOpen}
                      >
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 shrink-0" style={{ color: "var(--text-3)" }} />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0" style={{ color: "var(--text-3)" }} />
                        )}
                        <FileSpreadsheet className="h-4 w-4 shrink-0" style={{ color: "var(--text-3)" }} />
                        <span
                          className="text-sm font-bold truncate"
                          style={{ color: "var(--text)" }}
                          title={job.filename}
                        >
                          {job.filename}
                        </span>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <Badge
                          role={meta.role}
                          glyph={meta.glyph}
                          title={
                            meta.spin
                              ? "Work is still in flight — the counters below are provisional"
                              : `Import ${meta.label.toLowerCase()}`
                          }
                        >
                          {meta.label}
                        </Badge>
                        <span
                          className="text-[10px] tabular-nums hidden sm:inline"
                          style={{ color: "var(--text-3)" }}
                        >
                          {new Date(job.createdAt).toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-3">
                      <JobStat label="Imported" value={job.createdCount} hint="New lead rows created by this file" />
                      <JobStat label="Researched" value={job.progress.done} hint="Research completed successfully" />
                      <JobStat
                        label="Pending"
                        value={inFlight}
                        role={inFlight > 0 ? "warn" : undefined}
                        hint="Queued or currently running — outcome not yet known"
                      />
                      <JobStat
                        label="Failed"
                        value={job.progress.failed}
                        role={job.progress.failed > 0 ? "err" : undefined}
                        hint="Research attempted and errored — re-runnable"
                      />
                      <JobStat label="Duplicates" value={job.duplicateCount} hint="Already existed as a lead; not re-created" />
                      <JobStat label="Skipped" value={job.skippedCount} hint="Unusable rows, e.g. blank company name" />
                    </div>

                    {job.progress.total > 0 ? (
                      <div className="mt-3.5">
                        <ProgressBar
                          done={job.progress.done}
                          failed={job.progress.failed}
                          total={job.progress.total}
                        />
                        <div className="mt-2 flex items-start justify-between gap-3 flex-wrap">
                          <div className="min-w-0">
                            <p
                              className="text-[10px] uppercase tracking-[0.14em] tabular-nums"
                              style={{ color: "var(--text-3)" }}
                            >
                              {processed} / {job.progress.total} processed
                              {job.companyColumn ? ` · column "${job.companyColumn}"` : ""}
                              {job.finishedAt
                                ? ` · finished ${new Date(job.finishedAt).toLocaleString()}`
                                : ""}
                            </p>
                            {inFlight > 0 ? (
                              <p className="text-[10px] mt-1" style={{ color: "var(--text-3)" }}>
                                {inFlight} still unprocessed — the bar's unfilled remainder is work
                                not yet attempted, not a failure.
                              </p>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-2">
                            {inFlight > 0 ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-[10px] uppercase tracking-[0.16em]"
                                disabled={togglingAuto}
                                onClick={() =>
                                  toggleAuto.mutate({ jobId: job.id, enabled: !job.autoResearch })
                                }
                                title={
                                  job.autoResearch
                                    ? "Stop starting new research for this import"
                                    : "Resume automatic research for this import"
                                }
                              >
                                {togglingAuto ? (
                                  <Loader2 className="h-3 w-3 animate-spin mr-1" />
                                ) : job.autoResearch ? (
                                  <PauseCircle className="h-3 w-3 mr-1" />
                                ) : (
                                  <PlayCircle className="h-3 w-3 mr-1" />
                                )}
                                {job.autoResearch ? "Pause" : "Resume"}
                              </Button>
                            ) : null}
                            {job.progress.failed > 0 ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-[10px] uppercase tracking-[0.16em]"
                                disabled={rerunning}
                                onClick={() => rerun.mutate({ jobId: job.id })}
                              >
                                {rerunning ? (
                                  <Loader2 className="h-3 w-3 animate-spin mr-1" />
                                ) : (
                                  <RotateCcw className="h-3 w-3 mr-1" />
                                )}
                                Re-run {job.progress.failed} failed
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[10px] mt-3" style={{ color: "var(--text-3)" }}>
                        No rows were queued for research from this file.
                      </p>
                    )}
                  </div>

                  {isOpen ? <JobLeads jobId={job.id} /> : null}
                </Panel>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
