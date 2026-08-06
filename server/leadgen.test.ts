import { beforeEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

/* ---------- Mocks ---------- */

vi.mock("./db", () => ({
  // products
  listProducts: vi.fn(),
  getProduct: vi.fn(),
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
  deleteProduct: vi.fn(),
  // leads
  listLeads: vi.fn(),
  getLead: vi.fn(),
  createLead: vi.fn(),
  createLeadsBulk: vi.fn(),
  updateLead: vi.fn(),
  deleteLead: vi.fn(),
  listUnresearchedLeads: vi.fn(),
  // outreach
  listOutreachMessages: vi.fn(),
  getOutreachMessage: vi.fn(),
  upsertOutreachMessage: vi.fn(),
  updateOutreachMessage: vi.fn(),
  // sequences
  hasSequence: vi.fn(),
  listSequenceSteps: vi.fn(),
  getSequenceStep: vi.fn(),
  createSequenceSteps: vi.fn(),
  updateSequenceStep: vi.fn(),
  skipRemainingSteps: vi.fn(),
  listDueSequenceSteps: vi.fn(),
  // activity + analytics
  logActivity: vi.fn(),
  listActivities: vi.fn(),
  getAnalytics: vi.fn(),
}));

vi.mock("./aiEngine", () => ({
  discoverLeads: vi.fn(),
  researchAndScoreLead: vi.fn(),
  generateOutreach: vi.fn(),
  generateFollowUps: vi.fn(),
  generateMeetingRequest: vi.fn(),
}));

vi.mock("./_core/notification", () => ({
  notifyOwner: vi.fn().mockResolvedValue(true),
}));
vi.mock("./emailSender", () => ({
  isEmailConfigured: vi.fn().mockReturnValue(false),
  sendEmail: vi.fn().mockResolvedValue({ ok: true, id: "mock" }),
  splitSubject: vi.fn((msg: string, fallback: string) => [fallback, msg]),
}));
import * as db from "./db";
import * as ai from "./aiEngine";
import { notifyOwner } from "./_core/notification";

const mockDb = vi.mocked(db);
const mockAi = vi.mocked(ai);

function createCaller() {
  const ctx: TrpcContext = {
    user: {
      id: 1,
      openId: "test-user",
      email: "test@example.com",
      name: "Test User",
      loginMethod: "manus",
      role: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
  return appRouter.createCaller(ctx);
}

const baseProduct = {
  id: 10,
  userId: 1,
  name: "LoadGo",
  description: "Logistics platform",
  valueProposition: "Faster freight",
  icpIndustry: "Logistics",
  icpCompanySize: "11-50",
  icpJobTitles: "Ops Manager",
  icpGeography: "India",
  createdAt: new Date(),
  updatedAt: new Date(),
};

const baseLead = {
  id: 100,
  userId: 1,
  productId: 10,
  companyName: "Acme Freight",
  contactName: "Jane Doe",
  jobTitle: "Ops Manager",
  email: "jane@acme.com",
  phone: null,
  linkedinUrl: null,
  website: null,
  industry: "Logistics",
  companySize: "11-50",
  location: "Mumbai",
  source: "manual",
  sourceDetail: null,
  researchStatus: "pending",
  companyBackground: null,
  painPoints: null,
  icpRelevance: null,
  scoreLabel: null,
  scoreValue: null,
  scoreReasoning: null,
  stage: "new",
  meetingStatus: "none",
  meetingMessage: null,
  meetingDate: null,
  hotAlertSent: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
} as any;

beforeEach(() => {
  vi.clearAllMocks();
});

/* ---------- Products ---------- */

describe("leadgen.products", () => {
  it("creates a product and logs activity", async () => {
    mockDb.createProduct.mockResolvedValue(10 as any);
    const caller = createCaller();
    const res = await caller.leadgen.products.create({ name: "LoadGo", icpIndustry: "Logistics" });
    expect(res).toEqual({ id: 10 });
    expect(mockDb.createProduct).toHaveBeenCalledWith(expect.objectContaining({ name: "LoadGo", userId: 1 }));
    expect(mockDb.logActivity).toHaveBeenCalledWith(expect.objectContaining({ type: "product_created" }));
  });

  it("lists products scoped to the user", async () => {
    mockDb.listProducts.mockResolvedValue([baseProduct] as any);
    const caller = createCaller();
    const res = await caller.leadgen.products.list();
    expect(res).toHaveLength(1);
    expect(mockDb.listProducts).toHaveBeenCalledWith(1);
  });

  it("rejects empty product names", async () => {
    const caller = createCaller();
    await expect(caller.leadgen.products.create({ name: "" })).rejects.toThrow();
  });
});

/* ---------- Leads ---------- */

describe("leadgen.leads", () => {
  it("creates a manual lead after verifying the product", async () => {
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockDb.createLead.mockResolvedValue(100 as any);
    const caller = createCaller();
    const res = await caller.leadgen.leads.create({ productId: 10, companyName: "Acme Freight" });
    // Without autoExtract the row is created but no extraction is kicked off,
    // which keeps the previous programmatic/import callers behaving the same.
    expect(res).toEqual({ id: 100, extracting: false });
    expect(mockDb.createLead).toHaveBeenCalledWith(expect.objectContaining({ source: "manual", userId: 1 }));
    expect(mockDb.updateLead).not.toHaveBeenCalled();
  });

  it("creates a name-only lead and starts verified extraction when autoExtract is set", async () => {
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockDb.createLead.mockResolvedValue(101 as any);
    // startVerifiedExtraction re-reads the lead it is about to work on.
    mockDb.getLead.mockResolvedValue({ id: 101, userId: 1, companyName: "Zephyr Logistics" } as any);
    const caller = createCaller();
    const res = await caller.leadgen.leads.create({
      productId: 10,
      companyName: "Zephyr Logistics",
      autoExtract: true,
    });
    expect(res).toEqual({ id: 101, extracting: true });
    // The company name alone must be enough — no hand-typed contact fields.
    expect(mockDb.createLead).toHaveBeenCalledWith(
      expect.objectContaining({ companyName: "Zephyr Logistics", source: "manual", userId: 1 }),
    );
    // The row must be flipped to "extracting" so the table can paint the
    // in-progress state instead of looking like an empty lead.
    // The start time must be written in the SAME update, not after the work
    // finishes: if the process dies mid-run there is no later write, and that
    // timestamp is the only thing the stale-job sweep can use to notice.
    // The two-step pipeline marks both enrichment AND extract status in the
    // same update call so the UI can show progress for both steps.
    expect(mockDb.updateLead).toHaveBeenCalledWith(101, 1, expect.objectContaining({
      verifiedExtractStatus: "extracting",
      verifiedExtractStartedAt: expect.any(Date),
    }));
  });

  it("keeps the lead when extraction cannot even be started", async () => {
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockDb.createLead.mockResolvedValue(102 as any);
    // Simulate startVerifiedExtraction throwing before it can mark the row.
    mockDb.getLead.mockRejectedValue(new Error("db unavailable"));
    const caller = createCaller();
    const res = await caller.leadgen.leads.create({
      productId: 10,
      companyName: "Broken Extract Ltd",
      autoExtract: true,
    });
    // The lead the user just typed must survive a failed extraction kickoff.
    expect(res).toEqual({ id: 102, extracting: false });
  });

  it("fails to create a lead for a missing product", async () => {
    mockDb.getProduct.mockResolvedValue(undefined as any);
    const caller = createCaller();
    await expect(caller.leadgen.leads.create({ productId: 99, companyName: "X" })).rejects.toThrow("Product not found");
  });

  it("imports CSV rows in bulk with csv_import source", async () => {
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    const caller = createCaller();
    const res = await caller.leadgen.leads.importCsv({
      productId: 10,
      rows: [{ companyName: "A" }, { companyName: "B" }],
    });
    expect(res).toEqual({ count: 2 });
    const rows = mockDb.createLeadsBulk.mock.calls[0]![0] as any[];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ source: "csv_import", userId: 1, productId: 10 });
  });

  it("discovers leads via AI and stores them with web_search source", async () => {
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockAi.discoverLeads.mockResolvedValue([
      { companyName: "FreightCo", contactName: "Sam", jobTitle: "COO", email: "sam@freight.co", phone: "", linkedinUrl: "", website: "", industry: "Logistics", companySize: "51-200", location: "Delhi", sourceDetail: "Web search" },
    ] as any);
    const caller = createCaller();
    const res = await caller.leadgen.leads.discover({ productId: 10, query: "logistics companies in India", count: 5 });
    expect(res).toEqual({ count: 1 });
    const rows = mockDb.createLeadsBulk.mock.calls[0]![0] as any[];
    expect(rows[0]).toMatchObject({ source: "web_search", companyName: "FreightCo" });
  });

  it("moves a lead across pipeline stages", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    const caller = createCaller();
    await caller.leadgen.leads.setStage({ id: 100, stage: "meeting_booked" });
    expect(mockDb.updateLead).toHaveBeenCalledWith(100, 1, { stage: "meeting_booked" });
  });

  it("rejects invalid pipeline stages", async () => {
    const caller = createCaller();
    await expect(caller.leadgen.leads.setStage({ id: 100, stage: "bogus" as any })).rejects.toThrow();
  });
});

/* ---------- Research & scoring ---------- */

describe("leadgen.research", () => {
  it("researches, scores, advances stage, and alerts on hot leads", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockAi.researchAndScoreLead.mockResolvedValue({
      companyBackground: "bg",
      painPoints: "pp",
      icpRelevance: "high",
      scoreLabel: "hot",
      scoreValue: 92,
      scoreReasoning: "Strong ICP fit",
    } as any);
    const caller = createCaller();
    const res = await caller.leadgen.research.run({ leadId: 100 });
    expect(res).toMatchObject({ ok: true, score: "hot", value: 92 });
    // stage advanced from new -> researched
    expect(mockDb.updateLead).toHaveBeenCalledWith(100, 1, expect.objectContaining({ stage: "researched", scoreLabel: "hot" }));
    // hot alert fired once
    expect(notifyOwner).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("Hot lead") }));
  });

  it("marks research failed when the AI call throws", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockAi.researchAndScoreLead.mockRejectedValue(new Error("LLM down"));
    const caller = createCaller();
    await expect(caller.leadgen.research.run({ leadId: 100 })).rejects.toThrow("LLM down");
    expect(mockDb.updateLead).toHaveBeenCalledWith(100, 1, { researchStatus: "failed" });
  });
});

/* ---------- Outreach ---------- */

describe("leadgen.outreach", () => {
  it("generates messages for all three channels", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockAi.generateOutreach.mockResolvedValue({
      email: { subject: "Hi", body: "Email body" },
      linkedin: { body: "LI body" },
      sms: { body: "SMS body" },
    } as any);
    const caller = createCaller();
    await caller.leadgen.outreach.generate({ leadId: 100 });
    expect(mockDb.upsertOutreachMessage).toHaveBeenCalledTimes(3);
    const channels = mockDb.upsertOutreachMessage.mock.calls.map(c => (c[0] as any).channel);
    expect(channels).toEqual(["email", "linkedin", "sms"]);
  });

  it("marks a message sent and advances the lead stage", async () => {
    mockDb.getOutreachMessage.mockResolvedValue({ id: 5, leadId: 100, channel: "email", status: "draft", subject: "s", body: "b" } as any);
    mockDb.getLead.mockResolvedValue({ ...baseLead, stage: "researched" });
    const caller = createCaller();
    await caller.leadgen.outreach.markSent({ id: 5 });
    expect(mockDb.updateOutreachMessage).toHaveBeenCalledWith(5, 1, expect.objectContaining({ status: "sent" }));
    expect(mockDb.updateLead).toHaveBeenCalledWith(100, 1, { stage: "outreach_sent" });
  });

  it("stops remaining follow-ups and notifies owner on reply", async () => {
    mockDb.getOutreachMessage.mockResolvedValue({ id: 5, leadId: 100, channel: "email", status: "sent", subject: "s", body: "b" } as any);
    mockDb.getLead.mockResolvedValue(baseLead);
    const caller = createCaller();
    await caller.leadgen.outreach.markReplied({ id: 5 });
    expect(mockDb.skipRemainingSteps).toHaveBeenCalledWith(1, 100);
    expect(notifyOwner).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("Lead replied") }));
  });
});

/* ---------- Sequences ---------- */

describe("leadgen.sequences", () => {
  it("starts a Day 1/3/7 sequence with Day 1 sent immediately", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockDb.hasSequence.mockResolvedValue(false as any);
    mockDb.listOutreachMessages.mockResolvedValue([
      { id: 5, leadId: 100, channel: "email", status: "draft", subject: "Intro", body: "First touch" },
    ] as any);
    mockAi.generateFollowUps.mockResolvedValue({
      steps: [
        { dayLabel: "Day 3", subject: "Bump", body: "Following up" },
        { dayLabel: "Day 7", subject: "Last try", body: "Final note" },
      ],
    } as any);
    const caller = createCaller();
    await caller.leadgen.sequences.start({ leadId: 100 });

    const steps = mockDb.createSequenceSteps.mock.calls[0]![0] as any[];
    expect(steps).toHaveLength(3);
    expect(steps.map(s => s.dayLabel)).toEqual(["Day 1", "Day 3", "Day 7"]);
    expect(steps[0]).toMatchObject({ status: "sent", subject: "Intro" });
    expect(steps[1]).toMatchObject({ status: "pending", subject: "Bump" });
    expect(steps[2]).toMatchObject({ status: "pending", subject: "Last try" });
    // Day 3 scheduled ~2 days out, Day 7 ~6 days out
    const dayMs = 24 * 60 * 60 * 1000;
    const gap3 = steps[1].scheduledFor.getTime() - steps[0].scheduledFor.getTime();
    const gap7 = steps[2].scheduledFor.getTime() - steps[0].scheduledFor.getTime();
    expect(Math.round(gap3 / dayMs)).toBe(2);
    expect(Math.round(gap7 / dayMs)).toBe(6);
    // lead moved to follow_up stage
    expect(mockDb.updateLead).toHaveBeenCalledWith(100, 1, { stage: "follow_up" });
  });

  it("refuses to start a second sequence for the same lead", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockDb.hasSequence.mockResolvedValue(true as any);
    const caller = createCaller();
    await expect(caller.leadgen.sequences.start({ leadId: 100 })).rejects.toThrow("Sequence already started");
  });

  it("stops remaining steps when a follow-up gets a reply", async () => {
    mockDb.getSequenceStep.mockResolvedValue({ id: 7, leadId: 100, dayLabel: "Day 3", status: "sent" } as any);
    mockDb.getLead.mockResolvedValue(baseLead);
    const caller = createCaller();
    await caller.leadgen.sequences.markStepReplied({ id: 7 });
    expect(mockDb.updateSequenceStep).toHaveBeenCalledWith(7, 1, { status: "replied" });
    expect(mockDb.skipRemainingSteps).toHaveBeenCalledWith(1, 100);
  });
});

/* ---------- Meetings ---------- */

describe("leadgen.meetings", () => {
  it("generates a meeting request message", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    mockDb.getProduct.mockResolvedValue(baseProduct as any);
    mockAi.generateMeetingRequest.mockResolvedValue("Let's meet Tuesday" as any);
    const caller = createCaller();
    const res = await caller.leadgen.meetings.generateRequest({ leadId: 100 });
    expect(res).toEqual({ message: "Let's meet Tuesday" });
    expect(mockDb.updateLead).toHaveBeenCalledWith(100, 1, expect.objectContaining({ meetingStatus: "requested" }));
  });

  it("moves the lead to meeting_booked and alerts owner on confirmation", async () => {
    mockDb.getLead.mockResolvedValue(baseLead);
    const caller = createCaller();
    await caller.leadgen.meetings.setStatus({ leadId: 100, status: "confirmed" });
    expect(mockDb.updateLead).toHaveBeenCalledWith(100, 1, expect.objectContaining({ meetingStatus: "confirmed", stage: "meeting_booked" }));
    expect(notifyOwner).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("Meeting confirmed") }));
  });
});

/* ---------- Analytics ---------- */

describe("leadgen.analytics", () => {
  it("computes funnel metrics from raw rows", async () => {
    mockDb.getAnalytics.mockResolvedValue({
      allLeads: [
        { scoreLabel: "hot", stage: "meeting_booked", meetingStatus: "confirmed" },
        { scoreLabel: "warm", stage: "outreach_sent", meetingStatus: "none" },
        { scoreLabel: null, stage: "new", meetingStatus: "none" },
      ],
      msgCounts: [
        { status: "sent", count: 4 },
        { status: "replied", count: 2 },
        { status: "draft", count: 3 },
      ],
    } as any);
    const caller = createCaller();
    const res = await caller.leadgen.analytics.overview({});
    expect(res).toEqual({
      totalLeads: 3,
      scoreDist: { hot: 1, warm: 1, cold: 0, unscored: 1 },
      stageDist: { meeting_booked: 1, outreach_sent: 1, new: 1 },
      outreachSent: 6,
      replies: 2,
      meetingsBooked: 1,
    });
  });
});
