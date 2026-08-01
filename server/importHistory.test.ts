import { describe, it, expect, vi, beforeEach } from "vitest";

/* ------------------------------------------------------------------ *
 * Feature 29 — import history + re-run of failed research.
 *
 * The contract we protect here:
 *   - history rows carry live counters recomputed from their leads
 *   - jobLeads / rerunFailed refuse to touch another user's job
 *   - re-running only resets FAILED leads, never researched ones, and
 *     reactivates the job so the cron picks the work back up
 * ------------------------------------------------------------------ */

type LeadRow = { id: number; userId: number; importJobId: number; researchStatus: string };

const state = vi.hoisted(() => ({
  jobs: [] as Record<string, unknown>[],
  leads: [] as LeadRow[],
  updates: [] as { id: number; data: Record<string, unknown> }[],
  activities: [] as Record<string, unknown>[],
}));

const dbMock = vi.hoisted(() => ({
  listImportJobs: vi.fn(async (userId: number, productId?: number, limit = 20) =>
    state.jobs
      .filter(j => j.userId === userId && (productId === undefined || j.productId === productId))
      .slice(0, limit)),
  getImportJob: vi.fn(async (id: number, userId: number) =>
    state.jobs.find(j => j.id === id && j.userId === userId)),
  getImportJobProgress: vi.fn(async (jobId: number) => {
    const rows = state.leads.filter(l => l.importJobId === jobId);
    const count = (s: string) => rows.filter(l => l.researchStatus === s).length;
    return {
      total: rows.length,
      pending: count("pending"),
      researching: count("researching"),
      done: count("done"),
      failed: count("failed"),
    };
  }),
  listImportJobLeads: vi.fn(async (jobId: number) =>
    state.leads.filter(l => l.importJobId === jobId)),
  resetFailedImportJobLeads: vi.fn(async (jobId: number, userId: number) => {
    const target = state.leads.filter(
      l => l.importJobId === jobId && l.userId === userId && l.researchStatus === "failed",
    );
    for (const l of target) l.researchStatus = "pending";
    return target.length;
  }),
  updateImportJob: vi.fn(async (id: number, data: Record<string, unknown>) => {
    state.updates.push({ id, data });
    const job = state.jobs.find(j => j.id === id);
    if (job) Object.assign(job, data);
  }),
  logActivity: vi.fn(async (a: Record<string, unknown>) => { state.activities.push(a); }),
  getProduct: vi.fn(async (id: number) => ({ id, name: "Test product" })),
}));

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, ...dbMock };
});

import { importsRouter } from "./importRouter";

/** Call a procedure on the router the way tRPC would, with a fake session. */
function caller(userId = 7) {
  return importsRouter.createCaller({
    user: { id: userId, openId: `open-${userId}`, name: "Test", email: "t@example.com", role: "user" },
    req: {} as never,
    res: {} as never,
  } as never);
}

function seed() {
  state.jobs = [
    {
      id: 1, userId: 7, productId: 3, filename: "batch-a.csv", companyColumn: "Company",
      status: "researching", autoResearch: 1, totalRows: 5, createdCount: 5,
      duplicateCount: 2, skippedCount: 1, researchedCount: 0, failedCount: 0,
      createdAt: new Date("2026-07-30T10:00:00Z"), finishedAt: null, lastBatchAt: null,
    },
    {
      id: 2, userId: 7, productId: 4, filename: "batch-b.xlsx", companyColumn: "Name",
      status: "done", autoResearch: 0, totalRows: 2, createdCount: 2,
      duplicateCount: 0, skippedCount: 0, researchedCount: 2, failedCount: 0,
      createdAt: new Date("2026-07-29T10:00:00Z"), finishedAt: new Date("2026-07-29T10:20:00Z"),
      lastBatchAt: new Date("2026-07-29T10:20:00Z"),
    },
    {
      id: 9, userId: 99, productId: 3, filename: "someone-else.csv", companyColumn: "Company",
      status: "done", autoResearch: 0, totalRows: 1, createdCount: 1,
      duplicateCount: 0, skippedCount: 0, researchedCount: 1, failedCount: 0,
      createdAt: new Date("2026-07-28T10:00:00Z"), finishedAt: null, lastBatchAt: null,
    },
  ];
  state.leads = [
    { id: 11, userId: 7, importJobId: 1, researchStatus: "done" },
    { id: 12, userId: 7, importJobId: 1, researchStatus: "done" },
    { id: 13, userId: 7, importJobId: 1, researchStatus: "failed" },
    { id: 14, userId: 7, importJobId: 1, researchStatus: "failed" },
    { id: 15, userId: 7, importJobId: 1, researchStatus: "pending" },
    { id: 21, userId: 7, importJobId: 2, researchStatus: "done" },
    { id: 22, userId: 7, importJobId: 2, researchStatus: "done" },
    { id: 91, userId: 99, importJobId: 9, researchStatus: "done" },
  ];
  state.updates = [];
  state.activities = [];
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

describe("imports.history", () => {
  it("returns the caller's jobs with live progress counters", async () => {
    const rows = await caller().history({});
    expect(rows.map(r => r.id)).toEqual([1, 2]);

    const first = rows[0];
    expect(first.filename).toBe("batch-a.csv");
    expect(first.autoResearch).toBe(true);
    expect(first.progress).toEqual({ total: 5, pending: 1, researching: 0, done: 2, failed: 2 });
    // Import-time counts stay available alongside the live research counters.
    expect(first.createdCount).toBe(5);
    expect(first.duplicateCount).toBe(2);
    expect(first.skippedCount).toBe(1);
  });

  it("scopes history to a product when one is given", async () => {
    const rows = await caller().history({ productId: 4 });
    expect(rows).toHaveLength(1);
    expect(rows[0].filename).toBe("batch-b.xlsx");
  });

  it("never leaks another user's imports", async () => {
    const rows = await caller(7).history({});
    expect(rows.some(r => r.filename === "someone-else.csv")).toBe(false);
  });

  it("reports live counters even when the job's stored counts are stale", async () => {
    // Job 1 stores researchedCount=0 but two leads are already done.
    const rows = await caller().history({});
    expect(rows[0].progress.done).toBe(2);
  });
});

describe("imports.jobLeads", () => {
  it("lists the leads created by a job", async () => {
    const rows = await caller().jobLeads({ jobId: 1 });
    expect(rows.map(r => r.id)).toEqual([11, 12, 13, 14, 15]);
  });

  it("rejects a job owned by someone else", async () => {
    await expect(caller(7).jobLeads({ jobId: 9 })).rejects.toThrow(/not found/i);
  });
});

describe("imports.rerunFailed", () => {
  it("resets only the failed leads back to pending", async () => {
    const res = await caller().rerunFailed({ jobId: 1 });
    expect(res.requeued).toBe(2);

    const byId = new Map(state.leads.map(l => [l.id, l.researchStatus]));
    expect(byId.get(13)).toBe("pending");
    expect(byId.get(14)).toBe("pending");
    // Already-researched leads keep their results.
    expect(byId.get(11)).toBe("done");
    expect(byId.get(12)).toBe("done");
    // An untouched pending lead stays pending.
    expect(byId.get(15)).toBe("pending");
  });

  it("reactivates the job so the cron picks the work back up", async () => {
    await caller().rerunFailed({ jobId: 1 });
    const update = state.updates.find(u => u.id === 1);
    expect(update?.data).toMatchObject({ status: "queued", autoResearch: 1, failedCount: 0, finishedAt: null });
  });

  it("logs the retry so it shows up in the activity feed", async () => {
    await caller().rerunFailed({ jobId: 1 });
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]).toMatchObject({ userId: 7, type: "import_research_retried" });
    expect(String(state.activities[0].detail)).toContain("batch-a.csv");
  });

  it("is a no-op when nothing failed — job stays done and untouched", async () => {
    const res = await caller().rerunFailed({ jobId: 2 });
    expect(res.requeued).toBe(0);
    expect(state.updates).toHaveLength(0);
    expect(state.activities).toHaveLength(0);
    expect(state.jobs.find(j => j.id === 2)?.status).toBe("done");
  });

  it("is safe to press twice — the second call finds nothing left to requeue", async () => {
    expect((await caller().rerunFailed({ jobId: 1 })).requeued).toBe(2);
    expect((await caller().rerunFailed({ jobId: 1 })).requeued).toBe(0);
  });

  it("refuses to re-run another user's job", async () => {
    await expect(caller(7).rerunFailed({ jobId: 9 })).rejects.toThrow(/not found/i);
    expect(state.leads.find(l => l.id === 91)?.researchStatus).toBe("done");
  });
});
