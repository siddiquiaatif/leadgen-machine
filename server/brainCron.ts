/**
 * Honest schedule reporting for the Pipeline Brain.
 *
 * The Brain spec asserts as fact that "cron is unregistered; queues advance only
 * while the app is open". That is not true of this deployment — three heartbeat
 * schedules are registered, enabled and executing. Printing the spec's sentence
 * would put a false claim on the panel whose entire purpose is to be the honest
 * one, so this module derives the statement from the live schedule list instead
 * of hardcoding either answer.
 *
 * The important consequence: the warning fires when a schedule is genuinely
 * missing, disabled or stale, and stays silent when the queues really are being
 * drained on a timer. Both outcomes are reported with the evidence that produced
 * them (cron expression, last execution) so the reader can check the claim.
 */

/** The three schedules this pipeline depends on, and what each one drains. */
export const EXPECTED_SCHEDULES = [
  {
    name: "bulk-actions-drain",
    callbackPath: "/api/scheduled/bulkActions",
    drains: "queued bulk actions (research, contacts, extract, sequences)",
    /** How long between runs before "recent" stops being true, in ms. */
    freshnessMs: 15 * 60 * 1000,
  },
  {
    name: "import-auto-research",
    callbackPath: "/api/scheduled/importResearch",
    drains: "auto-research for bulk company imports",
    freshnessMs: 15 * 60 * 1000,
  },
  {
    name: "outreach-followups",
    callbackPath: "/api/scheduled/followups",
    drains: "due Day 3 / Day 7 follow-up steps",
    /** Daily job, so a day and a half of silence is the first real signal. */
    freshnessMs: 36 * 60 * 60 * 1000,
  },
] as const;

export type ScheduleHealthState =
  /** Registered, enabled, and has run inside its freshness window. */
  | "live"
  /** Registered and enabled but has never run, or not run recently. */
  | "stale"
  /** Registered but switched off. */
  | "disabled"
  /** Not registered at all. */
  | "missing";

export interface ScheduleHealth {
  name: string;
  drains: string;
  callbackPath: string;
  state: ScheduleHealthState;
  /** Null when the schedule is missing. */
  cronExpression: string | null;
  /** Epoch ms, or null when it has never executed. */
  lastExecutedAt: number | null;
  nextExecutionAt: number | null;
  /** Plain-language explanation of `state`, always populated. */
  detail: string;
}

export interface CronFacts {
  /** Null when the schedule service could not be reached at all. */
  schedules: ScheduleHealth[] | null;
  /** Why `schedules` is null. */
  unavailableReason?: string;
  /**
   * The honesty statement for the webhook ring and page subtitle, derived from
   * the live state rather than assumed.
   */
  statement: string;
  /** True when at least one expected schedule is not live. */
  degraded: boolean;
}

export interface RawScheduleJob {
  name: string;
  cronExpression: string;
  isEnable: boolean;
  lastExecutedAt?: string | null;
  nextExecutionAt?: string | null;
}

function parseTs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function describeAge(now: number, last: number | null): string {
  if (last === null) return "never executed";
  const mins = Math.max(0, Math.round((now - last) / 60000));
  if (mins < 1) return "ran under a minute ago";
  if (mins < 60) return `ran ${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `ran ${hours}h ago`;
  return `ran ${Math.round(hours / 24)}d ago`;
}

/**
 * Compare the expected schedules against what the scheduler actually reports.
 *
 * `jobs === null` means the lookup itself failed. That is deliberately NOT
 * treated as "unregistered": an unreachable scheduler and an empty scheduler are
 * different facts, and conflating them is how a dashboard ends up lying in the
 * reassuring direction.
 */
export function deriveCronFacts(
  jobs: RawScheduleJob[] | null,
  now: number,
  reason?: string,
): CronFacts {
  if (jobs === null) {
    return {
      schedules: null,
      unavailableReason: reason ?? "schedule service unreachable",
      statement:
        "Schedule state could not be read, so whether queues advance on a timer is unknown — not assumed.",
      degraded: true,
    };
  }

  const byName = new Map(jobs.map(j => [j.name, j]));
  const schedules: ScheduleHealth[] = EXPECTED_SCHEDULES.map(expected => {
    const job = byName.get(expected.name);
    if (!job) {
      return {
        name: expected.name,
        drains: expected.drains,
        callbackPath: expected.callbackPath,
        state: "missing" as const,
        cronExpression: null,
        lastExecutedAt: null,
        nextExecutionAt: null,
        detail: `Not registered, so ${expected.drains} advances only while a browser tab is open.`,
      };
    }
    const lastExecutedAt = parseTs(job.lastExecutedAt);
    const nextExecutionAt = parseTs(job.nextExecutionAt);
    const age = describeAge(now, lastExecutedAt);
    if (!job.isEnable) {
      return {
        name: expected.name,
        drains: expected.drains,
        callbackPath: expected.callbackPath,
        state: "disabled" as const,
        cronExpression: job.cronExpression,
        lastExecutedAt,
        nextExecutionAt,
        detail: `Registered on ${job.cronExpression} but disabled — ${age}. Re-enable it or ${expected.drains} stalls.`,
      };
    }
    const fresh =
      lastExecutedAt !== null && now - lastExecutedAt <= expected.freshnessMs;
    return {
      name: expected.name,
      drains: expected.drains,
      callbackPath: expected.callbackPath,
      state: fresh ? ("live" as const) : ("stale" as const),
      cronExpression: job.cronExpression,
      lastExecutedAt,
      nextExecutionAt,
      detail: fresh
        ? `${job.cronExpression} — ${age}.`
        : `${job.cronExpression} but ${age}, past its expected interval.`,
    };
  });

  const notLive = schedules.filter(s => s.state !== "live");
  const degraded = notLive.length > 0;

  return {
    schedules,
    statement: buildStatement(schedules),
    degraded,
  };
}

/**
 * The sentence printed on the webhook ring and the page subtitle.
 *
 * Written so it can never overstate: when everything is live it says the queues
 * advance on a timer AND names the interval evidence; when anything is not live
 * it names the specific schedule at fault rather than issuing a generic warning.
 */
export function buildStatement(schedules: ScheduleHealth[]): string {
  const broken = schedules.filter(s => s.state !== "live");
  if (broken.length === 0) {
    const drains = schedules.filter(s => s.name !== "outreach-followups");
    const cron = drains[0]?.cronExpression ?? "a timer";
    return `Queues advance on a schedule (${cron}), not only while the app is open — all ${schedules.length} schedules are registered, enabled and executing.`;
  }
  const names = broken.map(s => `${s.name} (${s.state})`).join(", ");
  return `Queue drains are not fully scheduled: ${names}. Affected work advances only while the app is open.`;
}
