/**
 * Up-front "how long will this import take" forecast.
 *
 * Distinct from `estimateRemaining` in BulkJobProgress.tsx, which measures a job
 * that is ALREADY running. This one has no observations yet, so it projects from
 * per-lead costs measured on real leads plus the queue's actual batch/concurrency
 * settings. It is deliberately expressed as a range and rounded coarsely — the
 * real cost per lead varies with how much of the company is findable on the web.
 *
 * Measured inputs (see .manus-perf-baseline.md):
 *   auto-research     ~4.6s per lead
 *   verified extract ~39.6s per lead (research ~26s + distill ~8s + verify ~6s)
 */

/** Per-lead seconds, measured end-to-end on real cold leads. */
export const MEASURED_SECONDS_PER_LEAD = {
  research: 4.6,
  extract: 39.6,
} as const;

/** Must mirror server/bulkQueue.ts. Duplicated because `shared/` cannot import server code. */
export const QUEUE_SHAPE = {
  research: { batch: 18, concurrency: 3 },
  extract: { batch: 9, concurrency: 3 },
} as const;

/** Cron cadence when the tab is closed — the drain crons fire every 60s. */
export const CRON_INTERVAL_S = 60;

export type ForecastStage = {
  /** Seconds, tab kept open (browser nudges the next batch immediately). */
  openS: number;
  /** Seconds, tab closed (each batch may wait out its cron window). */
  closedS: number;
};

export type ImportForecast = {
  leads: number;
  research: ForecastStage | null;
  extract: ForecastStage;
  totalOpenS: number;
  totalClosedS: number;
};

function stage(leads: number, perLeadS: number, batch: number, concurrency: number): ForecastStage {
  if (leads <= 0) return { openS: 0, closedS: 0 };
  const wavesPerBatch = Math.ceil(batch / concurrency);
  const batchS = wavesPerBatch * perLeadS;
  const batches = Math.ceil(leads / batch);
  return {
    openS: batches * batchS,
    // A batch that finishes early still waits for the next cron tick.
    closedS: batches * Math.max(batchS, CRON_INTERVAL_S),
  };
}

/**
 * Forecast an import of `leads` companies.
 *
 * `autoResearch` mirrors the dialog switch. When it is off, the research stage is
 * skipped entirely (null) rather than reported as zero, so the UI can say so.
 */
export function forecastImport(leads: number, autoResearch: boolean): ImportForecast {
  const research = autoResearch
    ? stage(leads, MEASURED_SECONDS_PER_LEAD.research, QUEUE_SHAPE.research.batch, QUEUE_SHAPE.research.concurrency)
    : null;
  const extract = stage(leads, MEASURED_SECONDS_PER_LEAD.extract, QUEUE_SHAPE.extract.batch, QUEUE_SHAPE.extract.concurrency);
  return {
    leads,
    research,
    extract,
    totalOpenS: (research?.openS ?? 0) + extract.openS,
    totalClosedS: (research?.closedS ?? 0) + extract.closedS,
  };
}

/**
 * Coarse human duration. Rounds hard on purpose: "about 50 min" is honest,
 * "51 min 12 s" pretends to a precision this model does not have.
 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "under a minute";
  const mins = seconds / 60;
  if (mins < 1) return "under a minute";
  if (mins < 1.5) return "about a minute";
  if (mins < 60) {
    // Round to 5-min granularity above 20 min so we don't imply stopwatch accuracy.
    const m = mins < 20 ? Math.round(mins) : Math.round(mins / 5) * 5;
    return `about ${m} min`;
  }
  const hrs = mins / 60;
  const rounded = Math.round(hrs * 2) / 2; // nearest half hour
  if (rounded === 1) return "about an hour";
  return `about ${rounded % 1 === 0 ? rounded : rounded.toFixed(1)} hrs`;
}
