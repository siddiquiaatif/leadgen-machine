/**
 * Rescue for lead rows stranded in a non-terminal AI status.
 *
 * Three lead actions — research, contact enrichment, verified extraction — return
 * to the browser immediately and finish in a background promise (see the
 * `start*` wrappers in `leadgenRouter.ts`). That promise lives in the web-server
 * process and nowhere else, so anything that ends the process mid-flight ends the
 * work with no record of it: a dev-server restart on file change, an Autoscale
 * instance scaling to zero between requests, a deploy, an OOM kill.
 *
 * Every one of those paths leaves the same footprint. The status flip to
 * `researching`/`enriching`/`extracting` was committed before the work began, and
 * the terminal write that would have replaced it never happens. The row is now in
 * a state nothing revisits, and the UI's status poller waits on it indefinitely —
 * which is exactly what a user reported: a lead showing "Extracting…" fifteen
 * minutes after the click, from a run whose process died at the three-minute mark.
 *
 * `try/catch` cannot fix this. A killed process runs no catch block. The only
 * reliable repair is out of band: notice rows that have sat too long and fail
 * them, so the UI can offer a retry instead of a spinner that never resolves.
 */

import * as db from "./db";
import { EXTRACTION_TIMEOUT_MS } from "./selfHostedAi";

/**
 * How long a run may sit in a non-terminal status before the sweep gives up on it.
 *
 * Anchored to the AI layer's own per-call ceiling rather than picked freehand:
 * a run that outlives its longest legal call by this much margin is not slow, it
 * is gone. The margin covers the several sequential AI+search calls a single lead
 * action makes, so a genuinely long extraction is never failed underneath a user
 * who is still waiting for it.
 *
 * Erring long is deliberate. Failing a live run is a worse bug than the one being
 * fixed — it would destroy work in progress and lie about the reason — whereas a
 * dead row that sits for an extra few minutes is merely still broken, briefly.
 */
export const STALE_AFTER_MS = EXTRACTION_TIMEOUT_MS * 4;

/** The three async lead jobs, each described by the columns that track it. */
export const SWEEPABLE_JOBS = [
  {
    kind: "research" as const,
    statusColumn: "researchStatus" as const,
    runningValue: "researching" as const,
    startedColumn: "researchStartedAt" as const,
    label: "Research",
  },
  {
    kind: "enrich" as const,
    statusColumn: "enrichmentStatus" as const,
    runningValue: "enriching" as const,
    startedColumn: "enrichmentStartedAt" as const,
    label: "Find contact info",
  },
  {
    kind: "extract" as const,
    statusColumn: "verifiedExtractStatus" as const,
    runningValue: "extracting" as const,
    startedColumn: "verifiedExtractStartedAt" as const,
    label: "Extract verified info",
  },
] as const;

export type SweepableJob = (typeof SWEEPABLE_JOBS)[number];

export interface StaleCandidate {
  leadId: number;
  userId: number;
  companyName: string;
  /** Epoch ms the run began, or null when the row predates start-time stamping. */
  startedAt: number | null;
  /** How long it has been running, in ms. Null when `startedAt` is null. */
  ageMs: number | null;
}

export interface SweepResult {
  /** Rows moved from a running status to `failed`. */
  failed: number;
  /** Per-job breakdown, for the cron response and the diagnostics panel. */
  byKind: Record<SweepableJob["kind"], number>;
  /** Rows examined but left alone because they are still inside the window. */
  stillRunning: number;
}

/**
 * Decide whether one running row should be failed.
 *
 * Split out from the sweep so the policy is testable without a database, and so
 * the two awkward cases are stated in one place rather than buried in a query:
 *
 * - A null `startedAt` means the row entered its running status before this
 *   column existed, so its age is unknowable from that column alone. The caller
 *   supplies `updatedAt` as a floor: it is not when the run started, but the run
 *   cannot have started *after* the row was last written, so using it can only
 *   make the measured age smaller and the sweep more conservative. With neither
 *   timestamp the row is left alone — an unmeasurable row is never failed.
 * - A row whose age is exactly the threshold is left running. Off-by-one here
 *   favours the live run.
 */
export function isStale(
  startedAt: Date | number | null | undefined,
  updatedAt: Date | number | null | undefined,
  now: number,
  staleAfterMs: number = STALE_AFTER_MS,
): boolean {
  const started = toMs(startedAt) ?? toMs(updatedAt);
  if (started === null) return false;
  return now - started > staleAfterMs;
}

function toMs(value: Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : Number(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The message written onto a swept row's activity log.
 *
 * Names the real cause rather than blaming the AI provider. "Extraction failed"
 * would send the user to check their model settings for a fault that was
 * actually a process restart, so the text says the run was interrupted and that
 * retrying is the fix.
 */
export function describeSweep(job: SweepableJob, ageMs: number | null): string {
  const age = ageMs === null ? "an unknown duration" : formatAge(ageMs);
  return `${job.label} was interrupted before it finished (no result after ${age}) — the server restarted or scaled down mid-run. Retry to start it again.`;
}

function formatAge(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 1) return "under a minute";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  return `${Math.round(hours / 24)} days`;
}

/**
 * Fail every lead row that has sat in a running AI status past the threshold.
 *
 * Runs across all users, because the process that died was shared by all of
 * them; scoping this to one user would leave other accounts stranded until they
 * happened to log in.
 *
 * Each row is failed independently and a failure to sweep one is logged rather
 * than thrown, so one bad row cannot block the rest of the sweep — the whole
 * point of this function is that it runs unattended.
 */
export async function sweepStaleJobs(now: number = Date.now()): Promise<SweepResult> {
  const byKind = { research: 0, enrich: 0, extract: 0 } as Record<SweepableJob["kind"], number>;
  let failed = 0;
  let stillRunning = 0;

  for (const job of SWEEPABLE_JOBS) {
    let candidates: StaleCandidate[] = [];
    try {
      candidates = await db.listRunningLeadJobs(job.runningValue, job.statusColumn, job.startedColumn);
    } catch (err) {
      console.warn(`[staleJobs] could not list ${job.kind} candidates:`, err instanceof Error ? err.message : err);
      continue;
    }
    for (const c of candidates) {
      // `listRunningLeadJobs` has already resolved the updatedAt floor into
      // `startedAt`, so there is no second timestamp left to fall back to here.
      if (!isStale(c.startedAt, null, now)) {
        stillRunning++;
        continue;
      }
      try {
        await db.updateLead(c.leadId, c.userId, { [job.statusColumn]: "failed" });
        await db.logActivity({
          userId: c.userId,
          leadId: c.leadId,
          type: `${job.kind}_interrupted`,
          detail: describeSweep(job, c.ageMs),
        });
        byKind[job.kind]++;
        failed++;
      } catch (err) {
        console.warn(`[staleJobs] could not fail lead ${c.leadId}:`, err instanceof Error ? err.message : err);
      }
    }
  }

  if (failed > 0) {
    console.warn(`[staleJobs] failed ${failed} stranded lead job(s):`, byKind);
  }
  return { failed, byKind, stillRunning };
}
