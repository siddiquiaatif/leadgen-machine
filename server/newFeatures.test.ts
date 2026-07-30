import { describe, expect, it, vi, beforeEach } from "vitest";
import type { inferProcedureInput } from "@trpc/server";

/* ---------- Mocks ---------- */
const mockDb = vi.hoisted(() => ({
  getProduct: vi.fn(),
  getLead: vi.fn(),
  updateLead: vi.fn(),
  listLeads: vi.fn(),
  createLeadsBulk: vi.fn(),
  logActivity: vi.fn(),
  getOutreachMessage: vi.fn(),
  updateOutreachMessage: vi.fn(),
  listDueSequenceSteps: vi.fn(),
  updateSequenceStep: vi.fn(),
}));
vi.mock("./db", () => mockDb);

const mockAi = vi.hoisted(() => ({
  researchAndScoreLead: vi.fn(),
}));
vi.mock("./aiEngine", () => mockAi);

const mockPlaces = vi.hoisted(() => ({
  searchVerifiedBusinesses: vi.fn(),
  searchVerifiedBusinessesMulti: vi.fn(),
}));
vi.mock("./placesDiscovery", () => mockPlaces);

const mockEmail = vi.hoisted(() => ({
  isEmailConfigured: vi.fn(),
  sendEmail: vi.fn(),
  splitSubject: vi.fn((msg: string, fallback: string) => [fallback, msg] as [string, string]),
}));
vi.mock("./emailSender", () => mockEmail);

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn().mockResolvedValue(true) }));

import { leadgenRouter } from "./leadgenRouter";

type Ctx = { user: { id: number; role: "user" | "admin" } };
const ctx: Ctx = { user: { id: 1, role: "user" } };
const caller = leadgenRouter.createCaller(ctx as never);

const product = { id: 10, userId: 1, name: "LoadGo" };
const baseLead = {
  id: 5, userId: 1, productId: 10, companyName: "Acme Movers", contactName: null, jobTitle: null,
  email: "info@acme.example", phone: "+91 9999", linkedinUrl: null, website: null, industry: null,
  companySize: null, location: "Mumbai", source: "places", sourceDetail: "Google Places (verified) — rating 4.6 (100 reviews) — Mumbai",
  researchStatus: "pending", scoreLabel: null, scoreValue: null, scoreReasoning: null,
  companyBackground: null, painPoints: null, icpRelevance: null, stage: "new", hotAlertSent: 0,
  createdAt: new Date(), updatedAt: new Date(),
};

beforeEach(() => {
  vi.clearAllMocks();
  mockDb.getProduct.mockResolvedValue(product);
  mockDb.logActivity.mockResolvedValue(undefined);
  mockDb.updateLead.mockResolvedValue(undefined);
});

/* ---------- Feature 14: verified enrichment ---------- */
describe("discoverVerified auto-enrichment", () => {
  it("auto-researches newly added verified leads and reports enriched count", async () => {
    mockPlaces.searchVerifiedBusinessesMulti.mockResolvedValue([
      { companyName: "Acme Movers", phone: "+91 9999", website: null, location: "Mumbai", address: "Mumbai", rating: 4.6, ratingsTotal: 100 },
    ]);
    // first listLeads call: dedupe (no existing); second: after insert (new lead pending)
    mockDb.listLeads
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...baseLead }]);
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockAi.researchAndScoreLead.mockResolvedValue({
      companyBackground: "bg", painPoints: "pp", icpRelevance: "fit",
      scoreLabel: "hot", scoreValue: 82, scoreReasoning: "good", inferredJobTitle: "Operations Manager",
    });

    const res = await caller.leads.discoverVerified({ productId: 10, query: "movers", location: "Mumbai", count: 5 });
    expect(res.count).toBe(1);
    expect(res.enriched).toBe(1);
    expect(mockAi.researchAndScoreLead).toHaveBeenCalledTimes(1);
    // inferred title saved because lead had no jobTitle
    const updateCalls = mockDb.updateLead.mock.calls.map(c => c[2]);
    expect(updateCalls.some(u => u && u.jobTitle === "Operations Manager")).toBe(true);
  });

  it("keeps existing job title instead of overwriting with inferred one", async () => {
    mockDb.getLead.mockResolvedValue({ ...baseLead, jobTitle: "Founder" });
    mockAi.researchAndScoreLead.mockResolvedValue({
      companyBackground: "bg", painPoints: "pp", icpRelevance: "fit",
      scoreLabel: "warm", scoreValue: 55, scoreReasoning: "ok", inferredJobTitle: "Operations Manager",
    });
    await caller.research.run({ leadId: 5 });
    const updateCalls = mockDb.updateLead.mock.calls.map(c => c[2]);
    expect(updateCalls.some(u => u && u.jobTitle === "Founder")).toBe(true);
  });
});

/* ---------- Feature 15: real email sending ---------- */
describe("markSent real email delivery", () => {
  const emailMsg = { id: 7, userId: 1, leadId: 5, channel: "email", subject: "Hello", body: "Hi there", status: "draft" };

  it("delivers via Resend when configured and lead has email", async () => {
    mockDb.getOutreachMessage.mockResolvedValue(emailMsg);
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockEmail.isEmailConfigured.mockReturnValue(true);
    mockEmail.sendEmail.mockResolvedValue({ ok: true, id: "re_123" });

    const res = await caller.outreach.markSent({ id: 7 });
    expect(res.delivery).toBe("resend");
    expect(mockEmail.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "info@acme.example", subject: "Hello" }));
    expect(mockDb.updateOutreachMessage).toHaveBeenCalledWith(7, 1, expect.objectContaining({ status: "sent" }));
  });

  it("falls back to manual mark when email is not configured", async () => {
    mockDb.getOutreachMessage.mockResolvedValue(emailMsg);
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockEmail.isEmailConfigured.mockReturnValue(false);

    const res = await caller.outreach.markSent({ id: 7 });
    expect(res.delivery).toBe("manual");
    expect(mockEmail.sendEmail).not.toHaveBeenCalled();
  });

  it("throws and does not mark sent when delivery fails", async () => {
    mockDb.getOutreachMessage.mockResolvedValue(emailMsg);
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockEmail.isEmailConfigured.mockReturnValue(true);
    mockEmail.sendEmail.mockResolvedValue({ ok: false, reason: "Resend error: domain not verified" });

    await expect(caller.outreach.markSent({ id: 7 })).rejects.toThrow(/delivery failed/i);
    expect(mockDb.updateOutreachMessage).not.toHaveBeenCalled();
  });

  it("skips real delivery for non-email channels", async () => {
    mockDb.getOutreachMessage.mockResolvedValue({ ...emailMsg, channel: "sms" });
    mockDb.getLead.mockResolvedValue({ ...baseLead });
    mockEmail.isEmailConfigured.mockReturnValue(true);

    const res = await caller.outreach.markSent({ id: 7 });
    expect(res.delivery).toBe("manual");
    expect(mockEmail.sendEmail).not.toHaveBeenCalled();
  });
});

/* ---------- Feature 16: CSV export ---------- */
describe("exportCsv", () => {
  it("produces a CSV with header and properly escaped values", async () => {
    mockDb.listLeads.mockResolvedValue([
      { ...baseLead, companyName: 'Quote "Co", Ltd', scoreLabel: "hot", scoreValue: 90, scoreReasoning: "Line1\nLine2" },
    ]);
    const res = await caller.leads.exportCsv({ productId: 10 });
    expect(res.count).toBe(1);
    const lines = res.csv.split("\r\n");
    expect(lines[0]).toContain("Company,Contact,Job Title,Email");
    expect(res.csv).toContain('"Quote ""Co"", Ltd"');
    expect(res.csv).toContain('"Line1\nLine2"');
  });

  it("exports empty list as header only", async () => {
    mockDb.listLeads.mockResolvedValue([]);
    const res = await caller.leads.exportCsv({});
    expect(res.count).toBe(0);
    expect(res.csv.split("\r\n").length).toBe(1);
  });
});
