import { describe, it, expect, vi, beforeEach } from "vitest";
/* ------------------------------------------------------------------ *
 * Feature 30 — queued bulk lead actions of any size.
 *
 * The contract we protect here:
 *   - a selection larger than one request can handle becomes a job with a
 *     cursor, and each drain advances only one batch
 *   - the cursor persists per lead, so a killed request never repeats work
 *   - failures of a single lead do not stop the job
 *   - pause/resume/cancel respect ownership and job state
 *   - stopping a job early is recorded as `cancelled`, never as a completion
 *   - jobs of other users are invisible and untouchable
 * ------------------------------------------------------------------ */

type JobRow = {
  id: number;
  userId: number;
  productId: number;
  kind: "research" | "enrich" | "extract" | "sequence";
  leadIds: string;
  cursor: number;
  totalCount: number;
  doneCount: number;
  failedCount: number;
  skippedCount: number;
  status: "queued" | "running" | "paused" | "done" | "failed" | "cancelled";
  lastError: string | null;
  lastBatchAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const state = vi.hoisted(() => ({
  jobs: [] as Record<string, unknown>[],
  nextId: 1,
  activities: [] as Record<string, unknown>[],
  /** leadIds that runResearchAndScore was asked to process, in order */
  researched: [] as number[],
  /** leadIds that must throw when processed */
  failing: new Set<number>(),
  /** leadIds that no longer exist */
  deleted: new Set<number>(),
  /** leads that already have a sequence */
  withSequence: new Set<number>(),
}));

const dbMock = vi.hoisted(() => ({
  createBulkJob: vi.fn(async (data: Record<string, unknown>) => {
    const id = state.nextId++;
    state.jobs.push({
      id,
      cursor: 0,
      doneCount: 0,
      failedCount: 0,
      skippedCount: 0,
      status: "queued",
      lastError: null,
      lastBatchAt: null,
      finishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...data,
    });
    return id;
  }),
  getBulkJob: vi.fn(async (id: number, userId: number) =>
    state.jobs.find(j => j.id === id && j.userId === userId)),
  updateBulkJob: vi.fn(async (id: number, data: Record<string, unknown>) => {
    const job = state.jobs.find(j => j.id === id);
    if (job) Object.assign(job, data);
  }),
  /**
   * Mirrors the real conditional UPDATE: a job only moves to a terminal state if
   * it is still queued/running, and the boolean tells the single winning caller it
   * may announce completion. Faking this as an unconditional write would hide the
   * exact double-notification bug the claim exists to prevent.
   */
  finishBulkJob: vi.fn(async (id: number, userId: number, status: string) => {
    const job = state.jobs.find(j => j.id === id && j.userId === userId);
    if (!job) return false;
    if (!["queued", "running"].includes(job.status as string)) return false;
    Object.assign(job, { status, finishedAt: new Date() });
    return true;
  }),
  listBulkJobs: vi.fn(async (userId: number, productId?: number, limit = 20) =>
    state.jobs
      .filter(j => j.userId === userId && (productId === undefined || j.productId === productId))
      .slice(0, limit)),
  listUnfinishedBulkJobs: vi.fn(async (userId: number, productId?: number) =>
    state.jobs.filter(j =>
      j.userId === userId &&
      (productId === undefined || j.productId === productId) &&
      ["queued", "running", "paused"].includes(j.status as string))),
  listActiveBulkJobs: vi.fn(async () =>
    state.jobs.filter(j => ["queued", "running"].includes(j.status as string))),
  getProduct: vi.fn(async (id: number) => ({ id, name: "Test product" })),
  getLead: vi.fn(async (id: number) => (state.deleted.has(id) ? undefined : { id, companyName: `Co ${id}` })),
  hasSequence: vi.fn(async (_userId: number, leadId: number) => state.withSequence.has(leadId)),
  logActivity: vi.fn(async (a: Record<string, unknown>) => { state.activities.push(a); }),
}));

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, ...dbMock };
});

// The heavy AI workers are replaced by fast fakes: this suite tests the queue,
// not the LLM calls.
const workerMock = vi.hoisted(() => ({
  runResearchAndScore: vi.fn(async (_userId: number, leadId: number) => {
    if (state.failing.has(leadId)) throw new Error(`lead ${leadId} exploded`);
    state.researched.push(leadId);
  }),
  runContactEnrichment: vi.fn(async () => {}),
  runFullEnrichAndExtract: vi.fn(async () => {}),
  startSequenceForLead: vi.fn(async () => {}),
}));

vi.mock("./leadgenRouter", async importOriginal => {
  const actual = await importOriginal<typeof import("./leadgenRouter")>();
  return { ...actual, ...workerMock };
});

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => {}) }));

import { bulkActionsRouter } from "./bulkActionsRouter";
import { drainBulkJob, BATCH_SIZE, BATCH_DELAY_MS, __resetBulkQueueState } from "./bulkQueue";

function caller(userId = 7) {
  return bulkActionsRouter.createCaller({
    user: { id: userId, openId: `open-${userId}`, name: "Test", email: "t@example.com", role: "user" },
    req: {} as never,
    res: {} as never,
  } as never);
}

function reset() {
  state.jobs = [];
  state.nextId = 1;
  state.activities = [];
  state.researched = [];
  state.failing = new Set();
  state.deleted = new Set();
  state.withSequence = new Set();
  vi.clearAllMocks();
  __resetBulkQueueState();
}

const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => from + i);

describe("queued bulk actions", () => {
  beforeEach(reset);

  it("runs without artificial delays under test, using the mocked workers", async () => {
    expect(BATCH_DELAY_MS).toBe(0);
    const job = await caller().create({ kind: "research", productId: 3, leadIds: [1] });
    await drainBulkJob(job.id, 7);
    expect(workerMock.runResearchAndScore).toHaveBeenCalledWith(7, 1);
  });

  it("accepts a selection far larger than one request can process", async () => {
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(68) });
    expect(job.total).toBe(68);
    expect(job.status).toBe("queued");
    expect(job.processed).toBe(0);
    expect(job.batchSize).toBe(BATCH_SIZE.research);
    expect(state.activities[0]?.type).toBe("bulk_job_queued");
  });

  it("deduplicates the selection while keeping its order", async () => {
    const job = await caller().create({ kind: "research", productId: 3, leadIds: [5, 5, 9, 5, 2] });
    expect(job.total).toBe(3);
    const row = state.jobs[0] as unknown as JobRow;
    expect(JSON.parse(row.leadIds)).toEqual([5, 9, 2]);
  });

  it("drains one batch per call and resumes exactly where it stopped", async () => {
    // Derived from BATCH_SIZE so this keeps testing "two full batches, then a
    // remainder" regardless of batch/concurrency tuning.
    const total = BATCH_SIZE.research * 2 + 5;
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(total) });

    const first = await drainBulkJob(job.id, 7);
    expect(first.processed).toBe(BATCH_SIZE.research);
    expect(first.remaining).toBe(total - BATCH_SIZE.research);
    expect(first.status).toBe("running");

    const second = await drainBulkJob(job.id, 7);
    expect(second.processed).toBe(BATCH_SIZE.research);
    expect(second.done).toBe(BATCH_SIZE.research * 2);

    // No lead is processed twice.
    expect(state.researched).toEqual(range(BATCH_SIZE.research * 2));
    expect(new Set(state.researched).size).toBe(state.researched.length);
  });

  it("finishes the job and reports completion once every lead is processed", async () => {
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(3) });
    const res = await drainBulkJob(job.id, 7);
    expect(res.remaining).toBe(0);
    expect(res.status).toBe("done");

    const status = await caller().status({ jobId: job.id });
    expect(status.status).toBe("done");
    expect(status.percent).toBe(100);
    expect(state.activities.some(a => a.type === "bulk_job_done")).toBe(true);
  });

  it("keeps going when individual leads fail, and records the error", async () => {
    state.failing = new Set([2]);
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(4) });
    const res = await drainBulkJob(job.id, 7);
    expect(res.done).toBe(3);
    expect(res.failed).toBe(1);
    expect(res.status).toBe("done");
    const status = await caller().status({ jobId: job.id });
    expect(status.lastError).toContain("lead 2 exploded");
  });

  it("counts leads deleted after queueing as skipped, not failed", async () => {
    state.deleted = new Set([3]);
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(4) });
    const res = await drainBulkJob(job.id, 7);
    expect(res.skipped).toBe(1);
    expect(res.failed).toBe(0);
    expect(res.done).toBe(3);
  });

  it("skips leads that already have a sequence", async () => {
    state.withSequence = new Set([1, 2]);
    const job = await caller().create({ kind: "sequence", productId: 3, leadIds: range(3) });
    const res = await drainBulkJob(job.id, 7);
    expect(res.skipped).toBe(2);
    expect(res.done).toBe(1);
    expect(workerMock.startSequenceForLead).toHaveBeenCalledTimes(1);
  });

  it("extract kind calls runFullEnrichAndExtract (not runVerifiedExtraction directly)", async () => {
    // This test guards the two-step pipeline contract: bulk "Extract verified info"
    // must always run Find Contact Info first, then Extract Verified Info.
    const job = await caller().create({ kind: "extract", productId: 3, leadIds: [10, 11] });
    const res = await drainBulkJob(job.id, 7);
    expect(res.done).toBe(2);
    expect(workerMock.runFullEnrichAndExtract).toHaveBeenCalledTimes(2);
    expect(workerMock.runFullEnrichAndExtract).toHaveBeenCalledWith(7, 10);
    expect(workerMock.runFullEnrichAndExtract).toHaveBeenCalledWith(7, 11);
  });

  it("stops draining a paused job and resumes from the cursor", async () => {
    // Two full batches plus a remainder, so the post-resume drain processes a
    // whole batch again rather than a short tail.
    const job = await caller().create({
      kind: "research",
      productId: 3,
      leadIds: range(BATCH_SIZE.research * 2 + 5),
    });
    await drainBulkJob(job.id, 7);
    const processed = state.researched.length;

    const paused = await caller().pause({ jobId: job.id });
    expect(paused.status).toBe("paused");

    const blocked = await drainBulkJob(job.id, 7);
    expect(blocked.processed).toBe(0);
    expect(blocked.reason).toBe("not-active");
    expect(state.researched.length).toBe(processed);

    const resumed = await caller().resume({ jobId: job.id });
    expect(resumed.status).toBe("queued");
    expect(resumed.processed).toBe(processed);

    await drainBulkJob(job.id, 7);
    expect(state.researched.length).toBe(processed * 2);
  });

  it("lists unfinished jobs so progress survives a page reload", async () => {
    const a = await caller().create({ kind: "research", productId: 3, leadIds: range(20) });
    const b = await caller().create({ kind: "enrich", productId: 4, leadIds: range(2) });
    await drainBulkJob(b.id, 7); // completes

    const active = await caller().listActive({});
    expect(active.map(j => j.id)).toEqual([a.id]);

    const scoped = await caller().listActive({ productId: 4 });
    expect(scoped).toHaveLength(0);

    const history = await caller().list({ limit: 20 });
    expect(history.map(j => j.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("refuses to read, drain or pause another user's job", async () => {
    const job = await caller(7).create({ kind: "research", productId: 3, leadIds: range(5) });
    const intruder = caller(99);
    await expect(intruder.status({ jobId: job.id })).rejects.toThrow(/not found/i);
    await expect(intruder.pause({ jobId: job.id })).rejects.toThrow(/not found/i);
    await expect(intruder.drain({ jobId: job.id })).rejects.toThrow(/not found/i);
    expect(await intruder.listActive({})).toHaveLength(0);
    expect(state.researched).toHaveLength(0);
  });

  it("cancel stops a job from being drained again", async () => {
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(20) });
    await drainBulkJob(job.id, 7);
    await caller().cancel({ jobId: job.id });
    const after = await drainBulkJob(job.id, 7);
    expect(after.processed).toBe(0);
    expect(after.reason).toBe("not-active");
    expect(await caller().listActive({})).toHaveLength(0);
  });

  /* --------------------------------------------------------------- *
   * Regression: stopping a running job used to be recorded as "done".
   * A 62-lead extraction stopped after 1 lead was reported to the user
   * as complete, which is the worst kind of bug in a progress UI.
   * --------------------------------------------------------------- */
  it("cancelling a partly-processed job records it as cancelled, never as done", async () => {
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(62) });
    await drainBulkJob(job.id, 7, 1); // one lead only

    const stopped = await caller().cancel({ jobId: job.id });

    expect(stopped.status).toBe("cancelled");
    expect(stopped.status).not.toBe("done");
    // Real counters survive: the user must still see 1 of 62.
    expect(stopped.processed).toBe(1);
    expect(stopped.total).toBe(62);
    expect(stopped.doneCount).toBe(1);
    expect(stopped.remaining).toBe(61);
    // And the shaped job must openly say it did not finish.
    expect(stopped.fullyProcessed).toBe(false);
    expect(stopped.stoppedEarly).toBe(true);
    // The percentage shown must be the honest one, not 100.
    expect(stopped.percent).toBe(2);

    const logged = state.activities.find(a => a.type === "bulk_job_cancelled");
    expect(logged).toBeTruthy();
    expect(String(logged?.detail)).toMatch(/1 of 62/);
  });

  it("cancelling a job that already processed everything reports a real completion", async () => {
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(3) });
    await drainBulkJob(job.id, 7); // drains all 3

    const closed = await caller().cancel({ jobId: job.id });
    expect(closed.status).toBe("done");
    expect(closed.fullyProcessed).toBe(true);
    expect(closed.stoppedEarly).toBe(false);
    expect(closed.percent).toBe(100);
    // No cancellation was logged, because nothing was abandoned.
    expect(state.activities.some(a => a.type === "bulk_job_cancelled")).toBe(false);
  });

  it("cancel is idempotent and never rewrites an already terminal status", async () => {
    const job = await caller().create({ kind: "research", productId: 3, leadIds: range(10) });
    await drainBulkJob(job.id, 7, 2);

    const first = await caller().cancel({ jobId: job.id });
    const second = await caller().cancel({ jobId: job.id });

    expect(first.status).toBe("cancelled");
    expect(second.status).toBe("cancelled");
    expect(second.processed).toBe(first.processed);
    expect(state.activities.filter(a => a.type === "bulk_job_cancelled")).toHaveLength(1);
  });

  it("refuses to cancel another user's job", async () => {
    const job = await caller(7).create({ kind: "research", productId: 3, leadIds: range(5) });
    await expect(caller(99).cancel({ jobId: job.id })).rejects.toThrow(/not found/i);
  });
});
