import { describe, expect, it, vi, beforeEach } from "vitest";

/* ---------- Mocks ---------- */
const mockDb = vi.hoisted(() => ({
  getProduct: vi.fn(),
  getLead: vi.fn(),
  updateLead: vi.fn(),
  listLeads: vi.fn(),
  logActivity: vi.fn(),
  getDb: vi.fn(),
  hasSequence: vi.fn(),
  listSequenceSteps: vi.fn(),
  createSequenceSteps: vi.fn(),
  listOutreachMessages: vi.fn(),
}));
vi.mock("./db", () => mockDb);

const mockAi = vi.hoisted(() => ({
  researchAndScoreLead: vi.fn(),
  generateReplySuggestion: vi.fn(),
}));
vi.mock("./aiEngine", () => mockAi);

vi.mock("./placesDiscovery", () => ({ searchVerifiedBusinesses: vi.fn() }));
vi.mock("./emailSender", () => ({
  isEmailConfigured: vi.fn().mockReturnValue(false),
  sendEmail: vi.fn(),
  splitSubject: vi.fn((msg: string, fallback: string) => [fallback, msg] as [string, string]),
}));
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn().mockResolvedValue(true) }));

import { leadgenRouter } from "./leadgenRouter";

type Ctx = { user: { id: number; role: "user" | "admin"; name: string } };
const ctx: Ctx = { user: { id: 1, role: "user", name: "Tester" } };
const caller = leadgenRouter.createCaller(ctx as never);

const product = { id: 10, userId: 1, name: "LoadGo", valueProposition: "cheaper logistics" };
const baseLead = {
  id: 5, userId: 1, productId: 10, companyName: "Acme Movers", contactName: "Ravi", jobTitle: null,
  email: "info@acme.example", phone: null, linkedinUrl: null, website: null, industry: null,
  companySize: null, location: "Mumbai", source: "manual", sourceDetail: null,
  researchStatus: "pending", scoreLabel: null, scoreValue: null, scoreReasoning: null,
  companyBackground: null, painPoints: null, icpRelevance: null, stage: "new", hotAlertSent: 0,
  createdAt: new Date(), updatedAt: new Date(),
};

/** Minimal chainable drizzle mock */
function makeDrizzleMock(selectResults: unknown[][]) {
  let selectCall = 0;
  const chain = (result: unknown) => {
    const obj: Record<string, unknown> = {};
    const self = () => obj;
    for (const m of ["from", "where", "innerJoin", "orderBy", "set", "values"]) obj[m] = vi.fn(self);
    obj.limit = vi.fn(() => Promise.resolve(result));
    // make the chain awaitable at any point
    obj.then = (res: (v: unknown) => void) => res(result);
    return obj;
  };
  const insertedIds: number[] = [];
  return {
    select: vi.fn(() => chain(selectResults[Math.min(selectCall++, selectResults.length - 1)] ?? [])),
    insert: vi.fn(() => ({
      values: vi.fn(() => Promise.resolve([{ insertId: 99 }])),
    })),
    update: vi.fn(() => chain([])),
    delete: vi.fn(() => chain([])),
    insertedIds,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockDb.getProduct.mockResolvedValue(product);
  mockDb.logActivity.mockResolvedValue(undefined);
  mockDb.updateLead.mockResolvedValue(undefined);
});

/* ---------- Feature 18: bulk actions ---------- */
describe("research.runBulk", () => {
  it("researches each selected lead and reports done/failed", async () => {
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockAi.researchAndScoreLead.mockResolvedValue({
      companyBackground: "bg", painPoints: "pp", icpRelevance: "fit",
      scoreLabel: "warm", scoreValue: 60, scoreReasoning: "ok", inferredJobTitle: null,
    });
    const res = await caller.research.runBulk({ leadIds: [5, 6] });
    expect(res.done).toBe(2);
    expect(res.failed).toEqual([]);
    expect(mockAi.researchAndScoreLead).toHaveBeenCalledTimes(2);
  });

  it("collects failures without aborting the batch", async () => {
    mockDb.getLead
      .mockResolvedValueOnce({ ...baseLead })
      .mockResolvedValueOnce(null);
    mockAi.researchAndScoreLead.mockResolvedValue({
      companyBackground: "bg", painPoints: "pp", icpRelevance: "fit",
      scoreLabel: "cold", scoreValue: 20, scoreReasoning: "meh", inferredJobTitle: null,
    });
    const res = await caller.research.runBulk({ leadIds: [5, 999] });
    expect(res.done).toBe(1);
    expect(res.failed.length).toBe(1);
  });

  it("rejects more than 15 leads", async () => {
    const ids = Array.from({ length: 16 }, (_, i) => i + 1);
    await expect(caller.research.runBulk({ leadIds: ids })).rejects.toThrow();
  });
});

describe("sequences.startBulk", () => {
  it("skips leads that already have sequence steps", async () => {
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockDb.hasSequence.mockResolvedValue(true);
    const res = await caller.sequences.startBulk({ leadIds: [5] });
    expect(res.done).toBe(0);
    expect(res.skipped).toContain(5);
  });

  it("rejects more than 10 leads", async () => {
    const ids = Array.from({ length: 11 }, (_, i) => i + 1);
    await expect(caller.sequences.startBulk({ leadIds: ids })).rejects.toThrow();
  });
});

describe("bulk.moveStage / bulk.remove", () => {
  it("moves selected leads to the target stage", async () => {
    const d = makeDrizzleMock([[]]);
    mockDb.getDb.mockResolvedValue(d);
    const res = await caller.bulk.moveStage({ leadIds: [5, 6], stage: "closed" });
    expect(res.done).toBe(2);
    expect(d.update).toHaveBeenCalled();
    expect(mockDb.logActivity).toHaveBeenCalledWith(expect.objectContaining({ type: "bulk_stage_moved" }));
  });

  it("deletes selected leads", async () => {
    const d = makeDrizzleMock([[]]);
    mockDb.getDb.mockResolvedValue(d);
    const res = await caller.bulk.remove({ leadIds: [5] });
    expect(res.done).toBe(1);
    expect(d.delete).toHaveBeenCalled();
    expect(mockDb.logActivity).toHaveBeenCalledWith(expect.objectContaining({ type: "bulk_deleted" }));
  });
});

/* ---------- Feature 19: reply inbox ---------- */
describe("inbox.capture", () => {
  it("stores the reply, generates an AI suggestion, and logs activity", async () => {
    const d = makeDrizzleMock([[product]]);
    mockDb.getDb.mockResolvedValue(d);
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockAi.generateReplySuggestion.mockResolvedValue({ sentiment: "positive", suggestedResponse: "Great — how about Tuesday at 3pm?" });

    const res = await caller.inbox.capture({ leadId: 5, channel: "email", body: "Sounds interesting, tell me more" });
    expect(res.replyId).toBe(99);
    expect(res.suggestion?.sentiment).toBe("positive");
    expect(mockAi.generateReplySuggestion).toHaveBeenCalledTimes(1);
    expect(mockDb.logActivity).toHaveBeenCalledWith(expect.objectContaining({ type: "reply_received" }));
  });

  it("marks suggestion failed but still captures the reply when AI fails", async () => {
    const d = makeDrizzleMock([[product]]);
    mockDb.getDb.mockResolvedValue(d);
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockAi.generateReplySuggestion.mockRejectedValue(new Error("LLM down"));

    const res = await caller.inbox.capture({ leadId: 5, channel: "email", body: "hello" });
    expect(res.replyId).toBe(99);
    expect(res.suggestion).toBeNull();
  });

  it("rejects capture for leads that do not belong to the user", async () => {
    const d = makeDrizzleMock([[]]);
    mockDb.getDb.mockResolvedValue(d);
    mockDb.getLead.mockResolvedValue(null);
    await expect(caller.inbox.capture({ leadId: 42, channel: "email", body: "hi" })).rejects.toThrow(/not found/i);
  });
});

describe("inbox.setStatus", () => {
  it("rejects unknown reply ids", async () => {
    const d = makeDrizzleMock([[]]);
    mockDb.getDb.mockResolvedValue(d);
    await expect(caller.inbox.setStatus({ replyId: 1234, status: "handled" })).rejects.toThrow(/not found/i);
  });
});
