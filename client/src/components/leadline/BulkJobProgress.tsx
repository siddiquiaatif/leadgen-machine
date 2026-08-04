import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { AlertTriangle, CheckCircle2, Clock, Loader2, Pause, Play, Square, X } from "lucide-react";

type Status = "queued" | "running" | "paused" | "done" | "failed" | "cancelled";

const STATUS_META: Record<
  Status,
  { label: string; role: "ok" | "warn" | "err" | "accent" | "muted"; Icon: typeof Clock; spin?: boolean }
> = {
  queued: { label: "Queued", role: "muted", Icon: Clock },
  running: { label: "Running", role: "accent", Icon: Loader2, spin: true },
  paused: { label: "Paused", role: "warn", Icon: Pause },
  done: { label: "Complete", role: "ok", Icon: CheckCircle2 },
  failed: { label: "Failed", role: "err", Icon: AlertTriangle },
  cancelled: { label: "Stopped", role: "warn", Icon: Square },
};

type Job = RouterOutputs["leadgen"]["bulkActions"]["listActive"][number];

/**
 * Human "time left" from measured throughput. Deliberately coarse: the per-lead
 * cost varies a lot (a cached registry hit vs. a full extract), so a precise
 * countdown would be dishonest. Returns null until there is enough signal.
 */
export function estimateRemaining(job: Pick<Job, "processed" | "remaining" | "createdAt" | "lastBatchAt">): string | null {
  const started = job.createdAt ? new Date(job.createdAt).getTime() : NaN;
  const last = job.lastBatchAt ? new Date(job.lastBatchAt).getTime() : NaN;
  if (!Number.isFinite(started) || !Number.isFinite(last)) return null;
  if (job.processed < 2 || job.remaining <= 0) return null;

  const elapsedMs = last - started;
  if (elapsedMs <= 0) return null;

  const msPerLead = elapsedMs / job.processed;
  const leftMs = msPerLead * job.remaining;
  const mins = Math.round(leftMs / 60000);
  if (mins < 1) return "under a minute left";
  if (mins === 1) return "about a minute left";
  if (mins < 60) return `about ${mins} min left`;
  const hrs = Math.round(mins / 60);
  return hrs === 1 ? "about an hour left" : `about ${hrs} hrs left`;
}

/**
 * Live progress strip for the queued bulk lead actions.
 *
 * Each active job is polled and, while the tab is open, nudged forward one
 * batch per tick so the user sees steady progress. When the tab is closed the
 * cron keeps draining the same jobs, so nothing is lost.
 *
 * Jobs that finish while the user is watching do not simply vanish: the last
 * snapshot is kept as a dismissible completion summary, so a long extraction
 * ends with a visible result rather than an empty space.
 */
export function BulkJobProgress({ productId }: { productId?: number }) {
  const utils = trpc.useUtils();
  const { data: jobs } = trpc.leadgen.bulkActions.listActive.useQuery(
    { productId },
    { refetchInterval: q => ((q.state.data?.length ?? 0) > 0 ? 3000 : 15000) },
  );

  // Last snapshot of every job we have seen active, so we can report the
  // outcome of jobs that drop out of `listActive` once they finish.
  const seen = useRef(new Map<number, Job>());
  const [finished, setFinished] = useState<Job[]>([]);

  /**
   * Refresh the table whenever a running job's progress advances, so rows fill in
   * batch by batch instead of all at once when the job ends. Keyed on the summed
   * processed count across live jobs — cheap to compare and monotonic while draining.
   */
  const lastProgress = useRef(0);
  useEffect(() => {
    if (!jobs || jobs.length === 0) return;
    const progress = jobs.reduce((sum, j) => sum + j.processed, 0);
    if (progress !== lastProgress.current) {
      lastProgress.current = progress;
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.leads.get.invalidate();
    }
  }, [jobs, utils]);

  useEffect(() => {
    if (!jobs) return;
    const liveIds = new Set(jobs.map(j => j.id));
    for (const job of jobs) seen.current.set(job.id, job);

    const justFinished: Job[] = [];
    for (const [id, snapshot] of Array.from(seen.current.entries())) {
      if (!liveIds.has(id)) {
        justFinished.push(snapshot);
        seen.current.delete(id);
      }
    }
    if (justFinished.length > 0) {
      setFinished(prev => [...justFinished, ...prev].slice(0, 3));
      // The rows these jobs wrote are now stale in the table.
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.leads.get.invalidate();
      // The last *active* snapshot was taken one poll before the job ended, so
      // it under-reports the final counts. Pull the authoritative terminal row
      // for each job and replace the snapshot, which also gives us the real
      // status (`done` vs `cancelled`) rather than an inferred one.
      for (const snap of justFinished) {
        utils.leadgen.bulkActions.status
          .fetch({ jobId: snap.id })
          .then(fresh => {
            setFinished(prev => prev.map(j => (j.id === fresh.id ? { ...j, ...fresh } : j)));
          })
          .catch(() => {
            /* Keep the snapshot; it is stale but never fabricated. */
          });
      }
    }
  }, [jobs, utils]);

  const hasLive = (jobs?.length ?? 0) > 0;
  if (!hasLive && finished.length === 0) return null;

  return (
    <div className="space-y-2 mb-4">
      {jobs?.map(job => <BulkJobRow key={job.id} job={job} utils={utils} />)}
      {finished.map(job => (
        <FinishedJobRow
          key={`done-${job.id}`}
          job={job}
          onDismiss={() => setFinished(prev => prev.filter(j => j.id !== job.id))}
        />
      ))}
    </div>
  );
}

/** Shared three-segment bar: completed / skipped / failed against the total. */
function ProgressBar({ job, animate }: { job: Job; animate: boolean }) {
  const pct = (n: number) => (job.total > 0 ? (n / job.total) * 100 : 0);
  const ease = "cubic-bezier(0.23, 1, 0.32, 1)";
  return (
    <div
      className="relative h-2.5 w-full overflow-hidden flex"
      style={{ background: "var(--surface-3)" }}
      role="progressbar"
      aria-valuenow={job.percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${job.label}: ${job.processed} of ${job.total} leads processed`}
    >
      <div
        className="h-full transition-[width] duration-500"
        style={{ width: `${pct(job.doneCount)}%`, transitionTimingFunction: ease, background: "var(--accent-t)" }}
      />
      <div
        className="h-full transition-[width] duration-500"
        style={{ width: `${pct(job.skippedCount)}%`, transitionTimingFunction: ease, background: "var(--text-3)" }}
      />
      <div
        className="h-full transition-[width] duration-500"
        style={{ width: `${pct(job.failedCount)}%`, transitionTimingFunction: ease, background: "var(--err)" }}
      />
      {/* A batch can take many seconds, during which the width does not move.
          The sweep proves work is still happening instead of looking frozen. */}
      {animate && <div className="absolute inset-0 bulk-progress-sweep" />}
    </div>
  );
}

function BulkJobRow({ job, utils }: { job: Job; utils: ReturnType<typeof trpc.useUtils> }) {
  const meta = STATUS_META[job.status as Status] ?? STATUS_META.queued;
  const active = job.status === "queued" || job.status === "running";

  const drain = trpc.leadgen.bulkActions.drain.useMutation({
    onSuccess: () => {
      utils.leadgen.bulkActions.listActive.invalidate();
      utils.leadgen.leads.list.invalidate();
    },
  });
  const pause = trpc.leadgen.bulkActions.pause.useMutation({
    onSuccess: () => utils.leadgen.bulkActions.listActive.invalidate(),
    onError: e => toast.error(e.message),
  });
  const resume = trpc.leadgen.bulkActions.resume.useMutation({
    onSuccess: () => utils.leadgen.bulkActions.listActive.invalidate(),
    onError: e => toast.error(e.message),
  });
  const cancel = trpc.leadgen.bulkActions.cancel.useMutation({
    onSuccess: job => {
      utils.leadgen.bulkActions.listActive.invalidate();
      utils.leadgen.leads.list.invalidate();
      toast.info(
        job.stoppedEarly
          ? `${job.label} stopped at ${job.processed} of ${job.total} leads — the ${job.remaining} remaining were not processed`
          : `${job.label} finished — ${job.doneCount} of ${job.total} leads`,
      );
    },
    onError: (e: { message: string }) => toast.error(e.message),
  });

  // Nudge the queue forward while the user is watching. The mutation is
  // idempotent server-side (an in-flight guard makes concurrent calls no-ops).
  useEffect(() => {
    if (!active || drain.isPending) return;
    const t = setTimeout(() => drain.mutate({ jobId: job.id }), 400);
    return () => clearTimeout(t);
  }, [active, drain.isPending, job.id, job.processed]);

  const eta = active ? estimateRemaining(job) : null;

  return (
    <div
      className="px-3 py-2.5"
      style={{
        border: "1px solid var(--border-t)",
        background: "var(--surface-2)",
        borderLeftWidth: "3px",
        borderLeftColor: active ? "var(--accent-t)" : "var(--warn)",
      }}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2">
        <Badge role={meta.role}>
          <meta.Icon className={`h-3 w-3 ${meta.spin ? "animate-spin" : ""}`} /> {meta.label}
        </Badge>
        <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "var(--text-2)" }}>
          {job.label}
        </span>
        <span
          className="text-lg leading-none tabular-nums ml-0.5 font-extrabold"
          style={{ color: active ? "var(--accent-t)" : "var(--text-2)" }}
        >
          {job.percent}%
        </span>
        <div className="ml-auto flex items-center gap-1">
          {active ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-[10px] uppercase tracking-[0.16em] h-7"
              disabled={pause.isPending}
              onClick={() => pause.mutate({ jobId: job.id })}
            >
              <Pause className="h-3 w-3 mr-1" /> Pause
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="text-[10px] uppercase tracking-[0.16em] h-7"
              disabled={resume.isPending}
              onClick={() => resume.mutate({ jobId: job.id })}
            >
              <Play className="h-3 w-3 mr-1" /> Resume
            </Button>
          )}
          {/* Separated from Pause by a divider and gated behind a confirm: this
              button ends the run for good, and a stray click used to bury a
              62-lead job as "complete". */}
          <span className="w-px h-4 bg-border mx-0.5" aria-hidden="true" />
          {/* eslint-disable-next-line */}
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="text-[10px] uppercase tracking-[0.16em] h-7"
                style={{ color: "var(--text-3)" }}
                disabled={cancel.isPending}
                title="Stop this job for good"
              >
                <Square className="h-3 w-3 mr-1" /> Stop
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle className="uppercase tracking-[-0.01em] font-extrabold">
                  Stop {job.label.toLowerCase()}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {job.remaining} of {job.total} leads have not been processed yet. Stopping ends this
                  job for good and it will be recorded as stopped, not completed. The {job.doneCount} leads
                  already processed keep their results. Use Pause instead if you want to continue later.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="text-[10px] uppercase tracking-[0.18em]">Keep running</AlertDialogCancel>
                <AlertDialogAction
                  className="text-[10px] uppercase tracking-[0.18em]"
                  style={{ background: "var(--err)", color: "var(--bg)" }}
                  onClick={() => cancel.mutate({ jobId: job.id })}
                >
                  Stop job
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>

      <ProgressBar job={job} animate={active} />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
        <span className="text-[11px] tabular-nums" style={{ color: "var(--text)" }}>
          {job.processed}/{job.total} leads
        </span>
        <span className="text-[11px] tabular-nums" style={{ color: "var(--text-3)" }}>
          {job.doneCount} done
          {job.skippedCount > 0 ? ` · ${job.skippedCount} skipped` : ""}
          {job.failedCount > 0 ? ` · ${job.failedCount} failed` : ""}
          {job.remaining > 0 ? ` · ${job.remaining} to go` : ""}
        </span>
        {eta && (
          <span className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "var(--accent-t)" }}>
            {eta}
          </span>
        )}
      </div>

      <p className="text-[10px] leading-relaxed mt-1.5" style={{ color: "var(--text-3)" }}>
        {active
          ? `Runs ${job.batchSize} leads at a time — safe to close this tab, the scheduler keeps going.`
          : "Paused — resume to continue from where it stopped."}
        {job.lastError ? ` Last error: ${job.lastError}` : ""}
      </p>
    </div>
  );
}

/**
 * Outcome card for a job that finished while the page was open. Uses the last
 * snapshot we saw, so the counts are the ones the user was watching.
 *
 * It must never inflate the bar: a job that stopped at 1 of 62 is drawn at its
 * real 2% and labelled STOPPED, because the previous version forced
 * `percent: 100` and called every outcome "COMPLETE".
 */
function FinishedJobRow({ job, onDismiss }: { job: Job; onDismiss: () => void }) {
  const complete = job.fullyProcessed;
  const clean = complete && job.failedCount === 0;
  const label = !complete
    ? "Stopped — incomplete"
    : job.failedCount === 0
      ? "Complete"
      : "Finished with errors";
  const Icon = clean ? CheckCircle2 : !complete ? Square : AlertTriangle;
  const role = clean ? "ok" : complete ? "err" : "warn";
  return (
    <div
      className="px-3 py-2.5"
      style={{
        border: "1px solid var(--border-t)",
        background: "var(--surface-2)",
        borderLeftWidth: "3px",
        borderLeftColor: clean ? "var(--ok)" : complete ? "var(--err)" : "var(--warn)",
      }}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2">
        <Badge role={role}>
          <Icon className="h-3 w-3" />
          {label}
        </Badge>
        <span className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "var(--text-2)" }}>
          {job.label}
        </span>
        <span className="text-lg leading-none tabular-nums ml-0.5 font-extrabold" style={{ color: "var(--text-2)" }}>
          {job.percent}%
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="text-[10px] uppercase tracking-[0.16em] h-7 ml-auto"
          onClick={onDismiss}
        >
          <X className="h-3 w-3 mr-1" /> Dismiss
        </Button>
      </div>
      <ProgressBar job={job} animate={false} />
      <p className="text-[11px] mt-2 tabular-nums" style={{ color: "var(--text-2)" }}>
        {job.doneCount} of {job.total} done
        {job.skippedCount > 0 ? ` · ${job.skippedCount} skipped` : ""}
        {job.failedCount > 0 ? ` · ${job.failedCount} failed` : ""}
        {!complete ? ` · ${job.remaining} never processed` : ""}
        {job.lastError ? ` · Last error: ${job.lastError}` : ""}
      </p>
      {!complete && (
        <p className="text-[10px] leading-relaxed mt-1.5" style={{ color: "var(--text-3)" }}>
          This job was stopped before the end of the selection — re-select the remaining leads to finish them.
        </p>
      )}
    </div>
  );
}
import { Badge } from "@/components/leadline/Terminal";
