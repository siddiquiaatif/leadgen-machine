import { describe, expect, it, vi, beforeEach } from "vitest";
import { enrichLeadContacts, isValidEmail, isValidPhone, isValidName, sanitizeEnrichment, sanitizeDiscoveredLead, type EnrichedContact } from "./contactEnrichment";

describe("isValidEmail", () => {
  it("accepts complete real-looking emails", () => {
    expect(isValidEmail("info@rydload.com")).toBe(true);
    expect(isValidEmail("sales.team@growmax-india.co.in")).toBe(true);
    expect(isValidEmail("  owner@company-name.io ")).toBe(true);
  });

  it("rejects masked or hidden emails", () => {
    expect(isValidEmail("inf***@rydload.com")).toBe(false);
    expect(isValidEmail("xxxx@gmail.com")).toBe(false);
    expect(isValidEmail("hidden@justdial.com (hidden)")).toBe(false);
    expect(isValidEmail("not available")).toBe(false);
  });

  it("rejects malformed and placeholder emails", () => {
    expect(isValidEmail("")).toBe(false);
    expect(isValidEmail("no-at-sign.com")).toBe(false);
    expect(isValidEmail("someone@")).toBe(false);
    expect(isValidEmail("email@example.com")).toBe(false);
    expect(isValidEmail("contact@yourdomain.com")).toBe(false);
  });
});

describe("isValidPhone", () => {
  it("accepts complete phone numbers", () => {
    expect(isValidPhone("+91 91720 45678")).toBe(true);
    expect(isValidPhone("022-2673-4455")).toBe(true);
    expect(isValidPhone("+1 (415) 555-2671")).toBe(true);
  });

  it("rejects masked numbers like +91 9172-XXXXXX", () => {
    expect(isValidPhone("+91 9172-XXXXXX")).toBe(false);
    expect(isValidPhone("98XXXXXX21")).toBe(false);
    expect(isValidPhone("+91 91720 ****56")).toBe(false);
    expect(isValidPhone("hidden")).toBe(false);
  });

  it("rejects incomplete or placeholder numbers", () => {
    expect(isValidPhone("12345")).toBe(false); // too few digits
    expect(isValidPhone("+91 12345678901234567")).toBe(false); // too many digits
    expect(isValidPhone("0000000000")).toBe(false); // repeated digit
    expect(isValidPhone("9999999999")).toBe(false);
    expect(isValidPhone("1234567890")).toBe(false);
    expect(isValidPhone("call us")).toBe(false);
  });
});

describe("isValidName", () => {
  it("accepts real person names", () => {
    expect(isValidName("Ravi Sharma")).toBe(true);
    expect(isValidName("Anita D'Souza")).toBe(true);
  });

  it("rejects masked, placeholder, or bare-title names", () => {
    expect(isValidName("XXXX")).toBe(false);
    expect(isValidName("Mr.")).toBe(false);
    expect(isValidName("unknown")).toBe(false);
    expect(isValidName("N/A")).toBe(false);
    expect(isValidName("")).toBe(false);
  });
});

describe("sanitizeEnrichment", () => {
  it("drops masked entries and deduplicates", () => {
    const out = sanitizeEnrichment(
      {
        emails: [
          { value: "info@rydload.com", source: "official site" },
          { value: "INFO@rydload.com", source: "duplicate" },
          { value: "sa***@rydload.com", source: "justdial (masked)" },
        ],
        phones: [
          { value: "+91 91720 45678", source: "IndiaMART" },
          { value: "+91-91720-45678", source: "same digits duplicate" },
          { value: "+91 9172-XXXXXX", source: "masked listing" },
        ],
        management: [
          { name: "Ravi Sharma", title: "Founder", source: "LinkedIn" },
          { name: "ravi sharma", title: "Founder", source: "dup" },
          { name: "XXXX", title: "Director", source: "masked" },
        ],
        summary: "Found via official site and IndiaMART.",
      },
      true,
    );
    expect(out.emails).toHaveLength(1);
    expect(out.emails[0].value).toBe("info@rydload.com");
    expect(out.phones).toHaveLength(1);
    expect(out.phones[0].value).toBe("+91 91720 45678");
    expect(out.management).toHaveLength(1);
    expect(out.management[0].name).toBe("Ravi Sharma");
    expect(out.foundOnWeb).toBe(true);
    expect(out.enrichedAt).toBeGreaterThan(0);
  });

  it("caps list sizes and handles missing arrays", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ value: `person${i}@realco${i}.com`, source: "site" }));
    const out = sanitizeEnrichment({ emails: many, phones: undefined as never, management: undefined as never, summary: "" }, false);
    expect(out.emails.length).toBe(20); // raised cap: keep everything genuine found (max 20)
    expect(out.phones).toEqual([]);
    expect(out.management).toEqual([]);
    expect(out.foundOnWeb).toBe(false);
  });

  it("drops malformed nested Gemini fields without failing the full run", () => {
    const out = sanitizeEnrichment({
      emails: [{ value: undefined, source: "site" }, { value: "info@realco.in", source: undefined }],
      phones: [{ value: undefined, source: "site" }, { value: "+91 91720 45678", source: undefined }],
      management: [{ name: undefined, title: "Director", source: "registry" }, { name: "Ravi Sharma", title: undefined, source: undefined }],
      summary: undefined,
    } as never, true);
    expect(out.emails).toEqual([{ value: "info@realco.in", source: "web research" }]);
    expect(out.phones).toEqual([{ value: "+91 91720 45678", source: "web research" }]);
    expect(out.management).toEqual([{ name: "Ravi Sharma", title: "", source: "web research" }]);
    expect(out.summary).toBe("");
  });

  it("keeps all distinct genuine emails/phones up to the caps (nothing found gets dropped)", () => {
    const emails = Array.from({ length: 6 }, (_, i) => ({ value: `dept${i}@growmaxindia.co.in`, source: `site page ${i}` }));
    const phones = Array.from({ length: 5 }, (_, i) => ({ value: `+91 11410 199${30 + i}`, source: `listing ${i}` }));
    const management = Array.from({ length: 4 }, (_, i) => ({ name: `Director Person${i}`, title: "Director", source: "MCA" }));
    const out = sanitizeEnrichment({ emails, phones, management, summary: "all found" }, true);
    expect(out.emails).toHaveLength(6);
    expect(out.phones).toHaveLength(5);
    expect(out.management).toHaveLength(4);
  });
});

describe("sanitizeDiscoveredLead (AI-suggested leads)", () => {
  it("blanks all AI-guessed contact fields regardless of format validity", () => {
    const out = sanitizeDiscoveredLead({
      companyName: "Grow Max India Pvt Ltd",
      contactName: "Rajesh Kumar",
      jobTitle: "Logistics Manager",
      email: "rajesh.kumar@growmaxindia.com",
      phone: "+91-836-XXXXXXX",
      linkedinUrl: "https://www.linkedin.com/in/rajeshkumar_growmax",
      website: "https://www.growmaxindia.com",
    });
    expect(out.email).toBe("");
    expect(out.phone).toBe("");
    expect(out.linkedinUrl).toBe("");
    expect(out.website).toBe("");
    expect(out.companyName).toBe("Grow Max India Pvt Ltd");
    expect(out.jobTitle).toBe("Logistics Manager");
  });

  it("drops masked/placeholder contact names but keeps real-looking ones", () => {
    expect(sanitizeDiscoveredLead({ companyName: "A", contactName: "XXXX" }).contactName).toBe("");
    expect(sanitizeDiscoveredLead({ companyName: "A", contactName: "unknown" }).contactName).toBe("");
    expect(sanitizeDiscoveredLead({ companyName: "A", contactName: "Priya Sharma" }).contactName).toBe("Priya Sharma");
  });
});

/* ---------- enrichment.run: no-overwrite behavior ---------- */

const enriched: EnrichedContact = {
  emails: [{ value: "found@company.com", source: "official site" }],
  phones: [{ value: "+91 98765 43210", source: "IndiaMART" }],
  management: [{ name: "Ravi Sharma", title: "Director", source: "Zauba Corp" }],
  summary: "Found contact details.",
  foundOnWeb: true,
  enrichedAt: Date.now(),
};

vi.mock("./contactEnrichment", async importOriginal => {
  const actual = await importOriginal<typeof import("./contactEnrichment")>();
  return { ...actual, enrichLeadContacts: vi.fn(async () => enriched) };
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

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: 1, userId: 7, companyName: "Acme Traders", contactName: null, jobTitle: null,
    email: null, phone: null, linkedinUrl: null, website: null, industry: null,
    companySize: null, location: null, source: "manual", sourceDetail: null,
    researchStatus: "pending", enrichmentStatus: "none", contactEnrichment: null,
    ...overrides,
  };
}

describe("enrichment.run no-overwrite behavior", () => {
  beforeEach(() => {
    updateLead.mockClear();
    logActivity.mockClear();
    getLead.mockReset();
    vi.mocked(enrichLeadContacts).mockResolvedValue(enriched);
  });

  async function runFor(lead: ReturnType<typeof makeLead>) {
    getLead.mockResolvedValue(lead);
    const { appRouter } = await import("./routers");
    const caller = appRouter.createCaller({
      user: { id: lead.userId, openId: "u", role: "user" },
      req: {} as never,
      res: {} as never,
    } as never);
    const r = await caller.leadgen.enrichment.run({ leadId: lead.id });
    // run() now fast-returns while research continues in the background —
    // wait until the background task performs its final updateLead (status done/failed)
    await vi.waitFor(() => {
      const last = updateLead.mock.calls.at(-1) as unknown[] | undefined;
      const updates = (last?.[2] ?? {}) as Record<string, unknown>;
      if (updates.enrichmentStatus !== "done" && updates.enrichmentStatus !== "failed") {
        throw new Error("background enrichment not finished yet");
      }
    }, { timeout: 3000 });
    return r;
  }

  it("fills empty contact fields from enrichment results", async () => {
    const r = await runFor(makeLead());
    expect(r.started).toBe(true);
    const finalUpdate = updateLead.mock.calls.at(-1) as unknown[];
    const updates = finalUpdate[2] as Record<string, unknown>;
    expect(updates.email).toBe("found@company.com");
    expect(updates.phone).toBe("+91 98765 43210");
    expect(updates.contactName).toBe("Ravi Sharma");
    expect(updates.jobTitle).toBe("Director");
    expect(updates.enrichmentStatus).toBe("done");
    expect(typeof updates.contactEnrichment).toBe("string");
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ type: "contact_enriched" }));
  });

  it("never overwrites existing contact data", async () => {
    await runFor(makeLead({ email: "existing@user-entered.com", phone: "+91 11111 22222", contactName: "Existing Person", jobTitle: "Owner" }));
    const finalUpdate = updateLead.mock.calls.at(-1) as unknown[];
    const updates = finalUpdate[2] as Record<string, unknown>;
    expect(updates.email).toBeUndefined();
    expect(updates.phone).toBeUndefined();
    expect(updates.contactName).toBeUndefined();
    expect(updates.jobTitle).toBeUndefined();
    expect(updates.enrichmentStatus).toBe("done");
    expect(typeof updates.contactEnrichment).toBe("string");
  });

  it("persists a safe, actionable reason when background contact research fails", async () => {
    vi.mocked(enrichLeadContacts).mockRejectedValueOnce(new Error("429 RESOURCE_EXHAUSTED"));
    const r = await runFor(makeLead());
    expect(r.started).toBe(true);
    const finalUpdate = updateLead.mock.calls.at(-1) as unknown[];
    const updates = finalUpdate[2] as Record<string, unknown>;
    expect(updates.enrichmentStatus).toBe("failed");
    const stored = JSON.parse(String(updates.contactEnrichment));
    expect(stored.failureReason).toContain("temporarily rate-limited");
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ type: "contact_enrichment_failed" }));
  });
});
