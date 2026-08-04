import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The bug these tests pin down: a lead action commits its "running" status before
 * doing the work, so when the process hosting the background promise dies, the row
 * keeps that status forever and the UI polls it indefinitely. The sweep is the only
 * thing that can end that state, so its threshold behaviour has to be exact — too
 * eager and it kills live runs, too lax and the spinner stays.
 */

vi.mock("./db", () => ({
  listRunningLeadJobs: vi.fn(),
  updateLead: vi.fn(async () => undefined),
  logActivity: vi.fn(async () => undefined),
}));

import * as db from "./db";
import {
  STALE_AFTER_MS,
  SWEEPABLE_JOBS,
  describeSweep,
  isStale,
  sweepStaleJobs,
} from "./staleJobs";

const mockDb = db as unknown as {
  listRunningLeadJobs: ReturnType<typeof vi.fn>;
  updateLead: ReturnType<typeof vi.fn>;
  logActivity: ReturnType<typeof vi.fn>;
};

const NOW = 1_800_000_000_000;

/** Return candidates for one kind only; the other two kinds come back empty. */
function onlyForKind(kind: string, rows: unknown[]) {
  mockDb.listRunningLeadJobs.mockImplementation(async (runningValue: string) => {
    const job = SWEEPABLE_JOBS.find(j => j.kind === kind)!;
    return runningValue === job.runningValue ? rows : [];
  });
}

function candidate(over: Partial<{ leadId: number; userId: number; companyName: string; startedAt: number | null; ageMs: number | null }> = {}) {
  const startedAt = over.startedAt === undefined ? NOW - STALE_AFTER_MS - 60_000 : over.startedAt;
  return {
    leadId: 1,
    userId: 7,
    companyName: "Balaji Wafers",
    startedAt,
    ageMs: startedAt === null ? null : NOW - startedAt,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockDb.listRunningLeadJobs.mockResolvedValue([]);
});

describe("isStale", () => {
  it("leaves a run that just started alone", () => {
    expect(isStale(NOW - 5_000, null, NOW)).toBe(false);
  });

  it("fails a run that has outlived the threshold", () => {
    expect(isStale(NOW - STALE_AFTER_MS - 1, null, NOW)).toBe(true);
  });

  it("spares a run sitting exactly on the threshold", () => {
    // Off-by-one must favour the live run: at exactly the boundary we cannot
    // distinguish "dead" from "about to finish", and killing real work is worse.
    expect(isStale(NOW - STALE_AFTER_MS, null, NOW)).toBe(false);
  });

  it("falls back to updatedAt when the run predates start-time stamping", () => {
    expect(isStale(null, NOW - STALE_AFTER_MS - 1, NOW)).toBe(true);
    expect(isStale(null, NOW - 1_000, NOW)).toBe(false);
  });

  it("prefers startedAt over updatedAt when both exist", () => {
    // updatedAt moves every time the row is touched, so a mid-run write would
    // otherwise reset the clock and let a dead run hide forever.
    expect(isStale(NOW - STALE_AFTER_MS - 60_000, NOW - 1_000, NOW)).toBe(true);
  });

  it("never fails a row whose age cannot be measured at all", () => {
    expect(isStale(null, null, NOW)).toBe(false);
    expect(isStale(undefined, undefined, NOW)).toBe(false);
  });

  it("ignores unparseable timestamps rather than treating them as epoch zero", () => {
    // NaN would compare as "infinitely old" under a naive subtraction and wrongly
    // fail the row.
    expect(isStale(new Date("nonsense"), null, NOW)).toBe(false);
  });

  it("accepts Date objects as well as epoch numbers", () => {
    expect(isStale(new Date(NOW - STALE_AFTER_MS - 1), null, NOW)).toBe(true);
  });
});

describe("sweepStaleJobs", () => {
  it("fails a stranded extraction and records why", async () => {
    onlyForKind("extract", [candidate({ leadId: 510001 })]);

    const result = await sweepStaleJobs(NOW);

    expect(result.failed).toBe(1);
    expect(result.byKind.extract).toBe(1);
    expect(mockDb.updateLead).toHaveBeenCalledWith(510001, 7, { verifiedExtractStatus: "failed" });

    const activity = mockDb.logActivity.mock.calls[0][0];
    expect(activity.leadId).toBe(510001);
    expect(activity.type).toBe("extract_interrupted");
    // The user must not be sent to debug their AI settings for a process restart.
    expect(activity.detail).toMatch(/interrupted/i);
    expect(activity.detail).toMatch(/retry/i);
  });

  it("leaves a live run untouched and reports it as still running", async () => {
    onlyForKind("extract", [candidate({ startedAt: NOW - 30_000 })]);

    const result = await sweepStaleJobs(NOW);

    expect(result.failed).toBe(0);
    expect(result.stillRunning).toBe(1);
    expect(mockDb.updateLead).not.toHaveBeenCalled();
    expect(mockDb.logActivity).not.toHaveBeenCalled();
  });

  it("writes the status column matching the job kind, not a shared one", async () => {
    mockDb.listRunningLeadJobs.mockImplementation(async (runningValue: string) => {
      const job = SWEEPABLE_JOBS.find(j => j.runningValue === runningValue)!;
      return [candidate({ leadId: job.kind === "research" ? 11 : job.kind === "enrich" ? 22 : 33 })];
    });

    const result = await sweepStaleJobs(NOW);

    expect(result.failed).toBe(3);
    expect(result.byKind).toEqual({ research: 1, enrich: 1, extract: 1 });
    expect(mockDb.updateLead).toHaveBeenCalledWith(11, 7, { researchStatus: "failed" });
    expect(mockDb.updateLead).toHaveBeenCalledWith(22, 7, { enrichmentStatus: "failed" });
    expect(mockDb.updateLead).toHaveBeenCalledWith(33, 7, { verifiedExtractStatus: "failed" });
  });

  it("sweeps across users, because the dead process was shared", async () => {
    onlyForKind("extract", [
      candidate({ leadId: 1, userId: 7 }),
      candidate({ leadId: 2, userId: 99 }),
    ]);

    const result = await sweepStaleJobs(NOW);

    expect(result.failed).toBe(2);
    expect(mockDb.updateLead).toHaveBeenCalledWith(2, 99, { verifiedExtractStatus: "failed" });
  });

  it("keeps sweeping after one row fails to update", async () => {
    onlyForKind("extract", [candidate({ leadId: 1 }), candidate({ leadId: 2 })]);
    mockDb.updateLead.mockRejectedValueOnce(new Error("row locked"));

    const result = await sweepStaleJobs(NOW);

    // The whole point is unattended operation: one bad row must not wedge the rest.
    expect(result.failed).toBe(1);
    expect(mockDb.updateLead).toHaveBeenCalledTimes(2);
  });

  it("survives a query failure for one kind and still sweeps the others", async () => {
    mockDb.listRunningLeadJobs.mockImplementation(async (runningValue: string) => {
      if (runningValue === "researching") throw new Error("connection reset");
      return runningValue === "extracting" ? [candidate({ leadId: 5 })] : [];
    });

    const result = await sweepStaleJobs(NOW);

    expect(result.failed).toBe(1);
    expect(result.byKind.extract).toBe(1);
    expect(result.byKind.research).toBe(0);
  });

  it("does nothing when no runs are in flight", async () => {
    const result = await sweepStaleJobs(NOW);
    expect(result).toEqual({ failed: 0, byKind: { research: 0, enrich: 0, extract: 0 }, stillRunning: 0 });
  });
});

describe("describeSweep", () => {
  const extractJob = SWEEPABLE_JOBS.find(j => j.kind === "extract")!;

  it("states the elapsed time in minutes for a typical stranded run", () => {
    expect(describeSweep(extractJob, 21 * 60_000)).toContain("21 minutes");
  });

  it("handles a missing age without printing NaN", () => {
    const text = describeSweep(extractJob, null);
    expect(text).not.toMatch(/NaN/);
    expect(text).toContain("unknown duration");
  });

  it("names the affected action so the log line stands alone", () => {
    expect(describeSweep(extractJob, 60_000)).toContain("Extract verified info");
  });
});

describe("threshold sizing", () => {
  it("allows a genuinely slow run far more time than one AI call takes", () => {
    // Guards against someone shrinking this to a value that would fail real work.
    expect(STALE_AFTER_MS).toBeGreaterThanOrEqual(10 * 60_000);
  });
});
