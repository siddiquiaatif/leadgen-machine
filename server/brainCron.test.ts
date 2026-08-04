import { describe, expect, it } from "vitest";
import {
  buildStatement,
  deriveCronFacts,
  EXPECTED_SCHEDULES,
  type RawScheduleJob,
} from "./brainCron";

const now = Date.UTC(2026, 7, 4, 13, 0, 0);
const minute = 60_000;
const hour = 3_600_000;

/** All three expected schedules, registered, enabled and recently executed. */
function healthyJobs(): RawScheduleJob[] {
  return [
    {
      name: "bulk-actions-drain",
      cronExpression: "0 * * * * *",
      isEnable: true,
      lastExecutedAt: new Date(now - 2 * minute).toISOString(),
      nextExecutionAt: new Date(now + minute).toISOString(),
    },
    {
      name: "import-auto-research",
      cronExpression: "0 * * * * *",
      isEnable: true,
      lastExecutedAt: new Date(now - minute).toISOString(),
      nextExecutionAt: new Date(now + minute).toISOString(),
    },
    {
      name: "outreach-followups",
      cronExpression: "0 0 4 * * *",
      isEnable: true,
      lastExecutedAt: new Date(now - 9 * hour).toISOString(),
      nextExecutionAt: new Date(now + 15 * hour).toISOString(),
    },
  ];
}

describe("deriveCronFacts", () => {
  it("reports live schedules as live instead of asserting cron is unregistered", () => {
    const facts = deriveCronFacts(healthyJobs(), now);
    expect(facts.degraded).toBe(false);
    expect(facts.schedules?.every(s => s.state === "live")).toBe(true);
    expect(facts.statement).toContain("advance on a schedule");
    // The spec's blanket claim must not be presented as the current state.
    expect(facts.statement).not.toContain("advances only while the app is open");
    expect(facts.statement).not.toContain("not fully scheduled");
    expect(facts.statement).toContain("registered, enabled and executing");
  });

  it("distinguishes an unreachable scheduler from an empty one", () => {
    const unreachable = deriveCronFacts(null, now, "network down");
    expect(unreachable.schedules).toBeNull();
    expect(unreachable.unavailableReason).toBe("network down");
    expect(unreachable.statement).toContain("could not be read");
    // Unknown must not be presented as fine.
    expect(unreachable.degraded).toBe(true);

    const empty = deriveCronFacts([], now);
    expect(empty.schedules).toHaveLength(EXPECTED_SCHEDULES.length);
    expect(empty.schedules?.every(s => s.state === "missing")).toBe(true);
  });

  it("names the missing schedule and its consequence", () => {
    const facts = deriveCronFacts(
      healthyJobs().filter(j => j.name !== "bulk-actions-drain"),
      now,
    );
    const missing = facts.schedules?.find(s => s.name === "bulk-actions-drain");
    expect(missing?.state).toBe("missing");
    expect(missing?.cronExpression).toBeNull();
    expect(missing?.detail).toContain("only while a browser tab is open");
    expect(facts.degraded).toBe(true);
    expect(facts.statement).toContain("bulk-actions-drain (missing)");
  });

  it("treats a registered but disabled schedule as broken, not live", () => {
    const jobs = healthyJobs().map(j =>
      j.name === "import-auto-research" ? { ...j, isEnable: false } : j,
    );
    const facts = deriveCronFacts(jobs, now);
    const disabled = facts.schedules?.find(s => s.name === "import-auto-research");
    expect(disabled?.state).toBe("disabled");
    // The cron expression is still known and should still be shown as evidence.
    expect(disabled?.cronExpression).toBe("0 * * * * *");
    expect(facts.degraded).toBe(true);
  });

  it("flags an enabled schedule that has stopped firing", () => {
    const jobs = healthyJobs().map(j =>
      j.name === "bulk-actions-drain"
        ? { ...j, lastExecutedAt: new Date(now - 3 * hour).toISOString() }
        : j,
    );
    const facts = deriveCronFacts(jobs, now);
    const stale = facts.schedules?.find(s => s.name === "bulk-actions-drain");
    expect(stale?.state).toBe("stale");
    expect(stale?.detail).toContain("past its expected interval");
  });

  it("does not call a daily job stale merely for being hours old", () => {
    const facts = deriveCronFacts(healthyJobs(), now);
    expect(facts.schedules?.find(s => s.name === "outreach-followups")?.state).toBe("live");
  });

  it("treats a never-executed schedule as stale rather than live", () => {
    const jobs = healthyJobs().map(j =>
      j.name === "bulk-actions-drain" ? { ...j, lastExecutedAt: null } : j,
    );
    const stale = deriveCronFacts(jobs, now).schedules?.find(s => s.name === "bulk-actions-drain");
    expect(stale?.state).toBe("stale");
    expect(stale?.lastExecutedAt).toBeNull();
    expect(stale?.detail).toContain("never executed");
  });

  it("keeps every schedule's detail populated", () => {
    for (const schedule of deriveCronFacts(healthyJobs(), now).schedules ?? []) {
      expect(schedule.detail.length).toBeGreaterThan(0);
      expect(schedule.drains.length).toBeGreaterThan(0);
    }
  });

  it("survives an unparseable timestamp without crashing", () => {
    const jobs = healthyJobs().map(j =>
      j.name === "bulk-actions-drain" ? { ...j, lastExecutedAt: "not-a-date" } : j,
    );
    const schedule = deriveCronFacts(jobs, now).schedules?.find(
      s => s.name === "bulk-actions-drain",
    );
    expect(schedule?.lastExecutedAt).toBeNull();
    expect(schedule?.state).toBe("stale");
  });
});

describe("buildStatement", () => {
  it("lists every broken schedule with its state", () => {
    const statement = buildStatement([
      {
        name: "a",
        drains: "x",
        callbackPath: "/a",
        state: "missing",
        cronExpression: null,
        lastExecutedAt: null,
        nextExecutionAt: null,
        detail: "",
      },
      {
        name: "b",
        drains: "y",
        callbackPath: "/b",
        state: "disabled",
        cronExpression: "0 * * * * *",
        lastExecutedAt: null,
        nextExecutionAt: null,
        detail: "",
      },
    ]);
    expect(statement).toContain("a (missing)");
    expect(statement).toContain("b (disabled)");
    expect(statement).toContain("only while the app is open");
  });
});
