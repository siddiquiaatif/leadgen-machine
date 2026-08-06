import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * A finished bulk job must ping the owner exactly once.
 *
 * The browser's poller and the 60s cron can both observe the same job as
 * finished, and the in-process `inFlight` set cannot stop a cron invocation in
 * another process. Completion is therefore claimed with a conditional UPDATE, and
 * only the caller that actually flipped the row announces it. These tests drive
 * that contract through the real drain function with the DB layer mocked.
 */

const notifyOwner = vi.fn().mockResolvedValue(undefined);
vi.mock("./_core/notification", () => ({ notifyOwner: (...a: unknown[]) => notifyOwner(...a) }));

/** Job row shared by both "racing" drains, as a single DB row would be. */
function makeJob() {
  return {
    id: 7,
    userId: 1,
    productId: 2,
    kind: "extract" as const,
    leadIds: JSON.stringify([101]),
    totalCount: 1,
    cursor: 0,
    doneCount: 0,
    failedCount: 0,
    skippedCount: 0,
    status: "queued" as string,
    lastError: null as string | null,
  };
}

let job = makeJob();

// Partial mock: spread the real module first so helpers the extract path touches
// incidentally (updateLead, etc.) still exist. A total replacement made every lead
// throw "No export is defined", which silently turned healthy jobs into "failed"
// and let the notification assertions pass for the wrong reason.
vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getBulkJob: vi.fn(async () => ({ ...job })),
  updateBulkJob: vi.fn(async (_id: number, patch: Record<string, unknown>) => {
    job = { ...job, ...patch } as typeof job;
  }),
  // Mirrors the real conditional UPDATE: only a queued/running row can be claimed.
  finishBulkJob: vi.fn(async (_id: number, _userId: number, status: string) => {
    if (job.status !== "queued" && job.status !== "running") return false;
    job = { ...job, status };
    return true;
  }),
  logActivity: vi.fn(async () => {}),
  updateLead: vi.fn(async () => {}),
  getLead: vi.fn(async () => ({
    id: 101,
    companyName: "Acme",
    verifiedExtract: null,
    verifiedExtractStatus: "pending",
    industry: null,
    location: null,
    companySize: null,
  })),
}));

// Keep the test about scheduling, not about extraction: the worker succeeds fast.
// The drain imports its workers from ./leadgenRouter, NOT ./verifiedExtraction —
// mocking the wrong module left the real worker in place, it threw, and the job
// silently finished as "failed" while the ping-count assertions still passed.
vi.mock("./leadgenRouter", async importOriginal => ({
  ...(await importOriginal<typeof import("./leadgenRouter")>()),
  runFullEnrichAndExtract: vi.fn(async () => ({ ok: true })),
  runResearchAndScore: vi.fn(async () => ({ ok: true })),
  runContactEnrichment: vi.fn(async () => ({ ok: true })),
  startSequenceForLead: vi.fn(async () => ({ ok: true })),
}));

describe("bulk job completion notification", () => {
  beforeEach(() => {
    job = makeJob();
    notifyOwner.mockClear();
  });

  it("notifies once when a job finishes", async () => {
    const { drainBulkJob } = await import("./bulkQueue");
    await drainBulkJob(7, 1);
    expect(notifyOwner).toHaveBeenCalledTimes(1);
    // Assert the OUTCOME too, not just the ping count: a job whose leads all threw
    // would still ping exactly once, so ping-count alone cannot detect a broken run.
    expect(job.status).toBe("done");
    expect(job.lastError).toBeNull();
    // The ping must carry whole-job totals, not just the final batch.
    const arg = notifyOwner.mock.calls[0][0] as { title: string; content: string };
    expect(arg.title).toContain("1");
    expect(arg.content).toContain("of 1 leads");
  });

  it("does not notify a second time when another drain arrives after completion", async () => {
    const { drainBulkJob } = await import("./bulkQueue");
    await drainBulkJob(7, 1);
    expect(notifyOwner).toHaveBeenCalledTimes(1);

    // Second drain — the cron waking up on a job the browser already finished.
    await drainBulkJob(7, 1);
    expect(notifyOwner).toHaveBeenCalledTimes(1);
  });

  /**
   * The race that actually motivated the fix.
   *
   * A sequential second drain proves little: it returns early at the
   * `status !== queued/running` guard and never reaches the notify block. The real
   * hazard is two callers in DIFFERENT processes (dev server + cron) that both
   * read `running`, both finish the last wave, and both try to announce. Only the
   * conditional UPDATE inside `finishBulkJob` can break that tie, so this test
   * reproduces it by racing two claims against one shared row.
   */
  it("lets only one of two concurrent claims announce completion", async () => {
    const dbMod = await import("./db");
    const claim = dbMod.finishBulkJob as unknown as (
      id: number, userId: number, status: string,
    ) => Promise<boolean>;

    job = { ...makeJob(), status: "running", cursor: 1, doneCount: 1 };

    const [a, b] = await Promise.all([
      claim(7, 1, "done"),
      claim(7, 1, "done"),
    ]);

    // Exactly one winner — never two, never zero.
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(job.status).toBe("done");
  });

  it("cannot claim a job that already reached a terminal state", async () => {
    const dbMod = await import("./db");
    const claim = dbMod.finishBulkJob as unknown as (
      id: number, userId: number, status: string,
    ) => Promise<boolean>;

    job = { ...makeJob(), status: "done" };
    expect(await claim(7, 1, "done")).toBe(false);

    // A cancelled job must not be resurrected into "done" by a late drain.
    job = { ...makeJob(), status: "cancelled" };
    expect(await claim(7, 1, "done")).toBe(false);
    expect(job.status).toBe("cancelled");
  });

  /**
   * The assertion that actually pins the reported bug.
   *
   * The claim test above only proves the DB helper picks one winner; it says
   * nothing about whether the drain CONSULTS that winner before pinging. Deleting
   * `if (claimed)` from bulkQueue.ts left every other test green, so this drives
   * two concurrent drains through the real notify path and counts the pings.
   */
  it("pings once when two drains finish the same job concurrently", async () => {
    const { drainBulkJob } = await import("./bulkQueue");

    await Promise.all([drainBulkJob(7, 1), drainBulkJob(7, 1)]);

    expect(notifyOwner).toHaveBeenCalledTimes(1);
    expect(job.status).toBe("done");
  });

  it("does not ping when the completion claim was lost to another process", async () => {
    const dbMod = await import("./db");
    // Simulate the cron having already claimed and announced this job: the claim
    // fails, so this drain must stay silent even though it processed the leads.
    vi.mocked(dbMod.finishBulkJob).mockResolvedValueOnce(false);

    const { drainBulkJob } = await import("./bulkQueue");
    await drainBulkJob(7, 1);

    expect(notifyOwner).not.toHaveBeenCalled();
  });

  it("cannot claim a job that already reached a terminal state (direct)", async () => {
    const dbMod = await import("./db");
    const claim = dbMod.finishBulkJob as unknown as (
      id: number, userId: number, status: string,
    ) => Promise<boolean>;

    job = { ...makeJob(), status: "done" };
    expect(await claim(7, 1, "done")).toBe(false);

    // A cancelled job must not be resurrected into "done" by a late drain.
    job = { ...makeJob(), status: "cancelled" };
    expect(await claim(7, 1, "done")).toBe(false);
    expect(job.status).toBe("cancelled");
  });

  it("does not notify for a job that was paused before the drain completed", async () => {
    const { drainBulkJob } = await import("./bulkQueue");
    job = { ...makeJob(), status: "paused" };
    await drainBulkJob(7, 1);
    expect(notifyOwner).not.toHaveBeenCalled();
  });
});
