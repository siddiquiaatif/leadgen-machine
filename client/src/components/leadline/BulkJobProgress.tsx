import { useEffect } from "react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { AlertTriangle, CheckCircle2, Clock, Loader2, Pause, Play, X } from "lucide-react";

type Status = "queued" | "running" | "paused" | "done" | "failed";

const STATUS_META: Record<Status, { label: string; className: string; Icon: typeof Clock; spin?: boolean }> = {
  queued: { label: "QUEUED", className: "text-muted-foreground border-border", Icon: Clock },
  running: { label: "RUNNING", className: "text-primary border-primary", Icon: Loader2, spin: true },
  paused: { label: "PAUSED", className: "text-muted-foreground border-border", Icon: Pause },
  done: { label: "COMPLETE", className: "text-foreground border-border", Icon: CheckCircle2 },
  failed: { label: "FAILED", className: "text-destructive border-destructive", Icon: AlertTriangle },
};

/**
 * Live progress strip for the queued bulk lead actions.
 *
 * Each active job is polled and, while the tab is open, nudged forward one
 * batch per tick so the user sees steady progress. When the tab is closed the
 * cron keeps draining the same jobs, so nothing is lost.
 */
export function BulkJobProgress({ productId }: { productId?: number }) {
  const utils = trpc.useUtils();
  const { data: jobs } = trpc.leadgen.bulkActions.listActive.useQuery(
    { productId },
    { refetchInterval: q => ((q.state.data?.length ?? 0) > 0 ? 4000 : 15000) },
  );

  if (!jobs || jobs.length === 0) return null;

  return (
    <div className="space-y-2 mb-4">
      {jobs.map(job => <BulkJobRow key={job.id} job={job} utils={utils} />)}
    </div>
  );
}

type Job = RouterOutputs["leadgen"]["bulkActions"]["listActive"][number];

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
  const dismiss = trpc.leadgen.bulkActions.dismiss.useMutation({
    onSuccess: () => utils.leadgen.bulkActions.listActive.invalidate(),
    onError: e => toast.error(e.message),
  });

  // Nudge the queue forward while the user is watching. The mutation is
  // idempotent server-side (an in-flight guard makes concurrent calls no-ops).
  useEffect(() => {
    if (!active || drain.isPending) return;
    const t = setTimeout(() => drain.mutate({ jobId: job.id }), 400);
    return () => clearTimeout(t);
  }, [active, drain.isPending, job.id, job.processed]);

  const donePct = job.total > 0 ? (job.doneCount / job.total) * 100 : 0;
  const failPct = job.total > 0 ? (job.failedCount / job.total) * 100 : 0;
  const skipPct = job.total > 0 ? (job.skippedCount / job.total) * 100 : 0;

  return (
    <div className="border border-border bg-secondary/30 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2 mb-1.5">
        <span className={`font-mono-label text-[10px] border px-1.5 py-0.5 inline-flex items-center gap-1 ${meta.className}`}>
          <meta.Icon className={`h-3 w-3 ${meta.spin ? "animate-spin" : ""}`} /> {meta.label}
        </span>
        <span className="font-mono-label text-[10px]">{job.label}</span>
        <span className="font-mono-label text-[10px] text-muted-foreground">
          {job.processed}/{job.total} leads · {job.doneCount} done
          {job.failedCount > 0 ? ` · ${job.failedCount} failed` : ""}
          {job.skippedCount > 0 ? ` · ${job.skippedCount} skipped` : ""}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {active ? (
            <Button
              size="sm"
              variant="ghost"
              className="font-mono-label text-[10px] h-6"
              disabled={pause.isPending}
              onClick={() => pause.mutate({ jobId: job.id })}
            >
              <Pause className="h-3 w-3 mr-1" /> Pause
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="font-mono-label text-[10px] h-6"
              disabled={resume.isPending}
              onClick={() => resume.mutate({ jobId: job.id })}
            >
              <Play className="h-3 w-3 mr-1" /> Resume
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="font-mono-label text-[10px] h-6"
            disabled={dismiss.isPending}
            onClick={() => dismiss.mutate({ jobId: job.id })}
            title="Stop this job and hide it"
          >
            <X className="h-3 w-3" />
          </Button>
        </div>
      </div>
      <div className="h-1.5 w-full bg-muted overflow-hidden flex">
        <div
          className="h-full bg-primary transition-[width] duration-300"
          style={{ width: `${donePct}%`, transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)" }}
        />
        <div
          className="h-full bg-muted-foreground/40 transition-[width] duration-300"
          style={{ width: `${skipPct}%`, transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)" }}
        />
        <div
          className="h-full bg-destructive/60 transition-[width] duration-300"
          style={{ width: `${failPct}%`, transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)" }}
        />
      </div>
      <p className="font-mono-label text-[9px] text-muted-foreground mt-1.5">
        {active
          ? `Runs ${job.batchSize} leads at a time — safe to close this tab, the scheduler keeps going.`
          : "Paused — resume to continue from where it stopped."}
        {job.lastError ? ` Last error: ${job.lastError}` : ""}
      </p>
    </div>
  );
}
