import { describe, it, expect, vi, beforeEach } from "vitest";
import type { VerifiedExtract } from "./verifiedExtraction";

/* ------------------------------------------------------------------ *
 * Verified extraction is additive: it stores its own block and only
 * fills lead fields that are still empty. Existing enrichment findings
 * and user-entered contact data must never be touched.
 * ------------------------------------------------------------------ */

const extract: VerifiedExtract = {
  companyDomain: "acmetraders.co.in",
  legalName: "Acme Traders Private Limited",
  profile: {
    industry: "Road freight & logistics",
    location: "Nagpur, Maharashtra, India",
    companySize: "11-50 employees",
  },
  people: [
    {
      name: "Ravi Sharma",
      title: "Founder & Managing Director",
      role: "both",
      since: "2004",
      emails: [{ value: "ravi@acmetraders.co.in", status: "verified", reason: "Deliverable", method: "syntax+mx", confidence: "mailbox_confirmed", onCompanyDomain: true, isRoleAddress: false, source: "MCA" }],
      phones: [{ value: "+91 98765 43210", normalized: "+919876543210", status: "verified", reason: "Valid mobile", kind: "mobile", source: "MCA" }],
      linkedinUrl: "",
      source: "MCA registry",
    },
  ],
  companyEmails: [{ value: "info@acmetraders.co.in", status: "verified", reason: "Deliverable", method: "syntax+mx", confidence: "domain_only", onCompanyDomain: true, isRoleAddress: true, source: "official site" }],
  companyPhones: [{ value: "011-41019939", normalized: "+911141019939", status: "verified", reason: "Valid landline", kind: "landline", source: "official site" }],
  summary: "Ravi Sharma founded the company in 2004 and still runs it.",
  // `confirmedMailboxes` vs `domainOnlyEmails` is the distinction the UI leans on:
  // only the former means a specific mailbox was proven to exist. The two emails
  // above are deliberately one of each.
  stats: { verifiedEmails: 2, riskyEmails: 0, confirmedMailboxes: 1, domainOnlyEmails: 1, verifiedPhones: 2, people: 1 },
  extractedAt: Date.now(),
};

vi.mock("./verifiedExtraction", async importOriginal => {
  const actual = await importOriginal<typeof import("./verifiedExtraction")>();
  return { ...actual, extractVerifiedInfo: vi.fn(async () => extract) };
});

const { updateLead, logActivity, getLead } = vi.hoisted(() => ({
  updateLead: vi.fn(async () => ({})),
  logActivity: vi.fn(async () => ({})),
  getLead: vi.fn(),
}));

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, updateLead, logActivity, getLead };
});

const existingEnrichment = JSON.stringify({
  emails: [{ value: "legal@acmetraders.co.in", source: "site footer" }],
  phones: [{ value: "+91 22 2673 4455", source: "IndiaMART" }],
  management: [{ name: "Ravi Sharma", title: "Director", source: "Zauba Corp" }],
  summary: "Earlier findings",
  foundOnWeb: true,
  enrichedAt: Date.now(),
});

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: 1, userId: 7, companyName: "Acme Traders", contactName: null, jobTitle: null,
    email: null, phone: null, linkedinUrl: null, website: null, industry: null,
    companySize: null, location: null, source: "manual", sourceDetail: null,
    researchStatus: "pending", enrichmentStatus: "done", contactEnrichment: existingEnrichment,
    verifiedExtract: null, verifiedExtractStatus: "none", verifiedExtractAt: null,
    ...overrides,
  };
}

async function runExtract(lead: ReturnType<typeof makeLead>) {
  getLead.mockResolvedValue(lead);
  const { appRouter } = await import("./routers");
  const caller = appRouter.createCaller({
    user: { id: lead.userId, openId: "u", role: "user" },
    req: {} as never,
    res: {} as never,
  } as never);
  const r = await caller.leadgen.enrichment.extractVerified({ leadId: lead.id });
  await vi.waitFor(() => {
    const last = updateLead.mock.calls.at(-1) as unknown[] | undefined;
    const updates = (last?.[2] ?? {}) as Record<string, unknown>;
    if (updates.verifiedExtractStatus !== "done" && updates.verifiedExtractStatus !== "failed") {
      throw new Error("background extraction not finished yet");
    }
  }, { timeout: 3000 });
  const finalUpdate = updateLead.mock.calls.at(-1) as unknown[];
  return { response: r, updates: finalUpdate[2] as Record<string, unknown> };
}

describe("enrichment.extractVerified", () => {
  beforeEach(() => {
    updateLead.mockClear();
    logActivity.mockClear();
    getLead.mockReset();
  });

  it("returns immediately and marks the lead as extracting (no gateway timeout)", async () => {
    getLead.mockResolvedValue(makeLead());
    const { appRouter } = await import("./routers");
    const caller = appRouter.createCaller({ user: { id: 7, openId: "u", role: "user" }, req: {} as never, res: {} as never } as never);
    const r = await caller.leadgen.enrichment.extractVerified({ leadId: 1 });
    expect(r.started).toBe(true);
    const firstUpdate = updateLead.mock.calls[0] as unknown[];
    expect((firstUpdate[2] as Record<string, unknown>).verifiedExtractStatus).toBe("extracting");
  });

  it("stores the verified block and never rewrites existing enrichment findings", async () => {
    const { updates } = await runExtract(makeLead());
    expect(updates.verifiedExtractStatus).toBe("done");
    expect(typeof updates.verifiedExtract).toBe("string");
    // additive only — the earlier enrichment JSON is left untouched
    expect(updates).not.toHaveProperty("contactEnrichment");
    const stored = JSON.parse(updates.verifiedExtract as string) as VerifiedExtract;
    expect(stored.people[0].role).toBe("both");
    expect(stored.stats.people).toBe(1);
  });

  it("fills only empty lead fields from the verified results", async () => {
    const { updates } = await runExtract(makeLead());
    expect(updates.email).toBe("ravi@acmetraders.co.in");
    expect(updates.phone).toBe("+91 98765 43210");
    expect(updates.contactName).toBe("Ravi Sharma");
    expect(updates.jobTitle).toBe("Founder & Managing Director");
    expect(updates.website).toBe("https://acmetraders.co.in");
  });

  it("fills the Industry / Location / size columns that the leads table renders", async () => {
    const { updates } = await runExtract(makeLead());
    expect(updates.industry).toBe("Road freight & logistics");
    expect(updates.location).toBe("Nagpur, Maharashtra, India");
    expect(updates.companySize).toBe("11-50 employees");
  });

  it("never overwrites an industry or location the lead already had", async () => {
    const { updates } = await runExtract(makeLead({
      industry: "My own label",
      location: "Pune",
      companySize: "200+",
    }));
    expect(updates).not.toHaveProperty("industry");
    expect(updates).not.toHaveProperty("location");
    expect(updates).not.toHaveProperty("companySize");
  });

  // The live DB holds both NULL and '' for these columns (84 NULL / 15 empty on
  // industry), so an empty string must count as blank and still get filled.
  it("treats an empty-string column as blank and fills it", async () => {
    const { updates } = await runExtract(makeLead({
      industry: "",
      location: "",
      companySize: "",
    }));
    expect(updates.industry).toBe("Road freight & logistics");
    expect(updates.location).toBe("Nagpur, Maharashtra, India");
    expect(updates.companySize).toBe("11-50 employees");
  });

  it("never overwrites contact data the user already has on the lead", async () => {
    const { updates } = await runExtract(makeLead({
      email: "mine@acme.com",
      phone: "+91 22 1111 2222",
      contactName: "My Contact",
      jobTitle: "Owner",
      website: "https://my-site.com",
    }));
    expect(updates).not.toHaveProperty("email");
    expect(updates).not.toHaveProperty("phone");
    expect(updates).not.toHaveProperty("contactName");
    expect(updates).not.toHaveProperty("jobTitle");
    expect(updates).not.toHaveProperty("website");
    expect(updates.verifiedExtractStatus).toBe("done");
  });

  it("logs a verified_extracted activity with the counts", async () => {
    await runExtract(makeLead());
    const call = logActivity.mock.calls.at(-1) as unknown[];
    const entry = call[0] as Record<string, unknown>;
    expect(entry.type).toBe("verified_extracted");
    expect(String(entry.detail)).toContain("Acme Traders");
  });

  it("marks the lead failed when extraction throws, leaving findings intact", async () => {
    const mod = await import("./verifiedExtraction");
    vi.mocked(mod.extractVerifiedInfo).mockRejectedValueOnce(new Error("no research data"));
    const { updates } = await runExtract(makeLead());
    expect(updates.verifiedExtractStatus).toBe("failed");
    expect(updates).not.toHaveProperty("verifiedExtract");
    expect(updates).not.toHaveProperty("contactEnrichment");
  });

  it("bulk extraction starts every requested lead", async () => {
    getLead.mockResolvedValue(makeLead());
    const { appRouter } = await import("./routers");
    const caller = appRouter.createCaller({ user: { id: 7, openId: "u", role: "user" }, req: {} as never, res: {} as never } as never);
    const r = await caller.leadgen.enrichment.extractVerifiedBulk({ leadIds: [1, 2, 3] });
    expect(r.started).toBe(3);
    expect(r.failed).toEqual([]);
  });
});
