import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * These tests exist to stop a quota optimisation from silently becoming a quality
 * regression. Both assertions are two-sided on purpose: it is not enough that the
 * call is skipped, the data it would have produced must still be present.
 */

const providerJsonCall = vi.fn();
const groundWithSearch = vi.fn();

vi.mock("./aiProvider", () => ({ providerJsonCall: (...a: unknown[]) => providerJsonCall(...a) }));
vi.mock("./localAiJson", async () => {
  const actual = await vi.importActual<typeof import("./localAiJson")>("./localAiJson");
  return { ...actual, groundWithSearch: (...a: unknown[]) => groundWithSearch(...a) };
});

const CONTACT_PAGE = `
Contact Imagine Marketing Limited
Email us at support@boat-lifestyle.com or corporate@boat-lifestyle.com
Telephone: +91 22 4890 4444
Registered office: Mumbai, Maharashtra, India
CIN: U74999MH2013PTC248280
`.padEnd(600, " ");

beforeEach(() => {
  providerJsonCall.mockReset();
  groundWithSearch.mockReset();
  groundWithSearch.mockResolvedValue({
    foundOnWeb: true,
    snippets: CONTACT_PAGE,
    all: [{ url: "https://www.boat-lifestyle.com/pages/contact-us", content: CONTACT_PAGE }],
  });
});

describe("enrichLeadContacts deterministicOnly", () => {
  const lead = {
    id: 1, userId: 1, companyName: "Imagine Marketing Limited",
    website: "https://www.boat-lifestyle.com", location: "Mumbai, India",
    industry: "", companySize: "", contactName: "", phone: "", email: "",
  } as unknown as import("../drizzle/schema").Lead;

  it("makes no LLM call when deterministicOnly is set", async () => {
    const { enrichLeadContacts } = await import("./contactEnrichment");
    await enrichLeadContacts(lead, { deterministicOnly: true });
    expect(providerJsonCall).not.toHaveBeenCalled();
  });

  it("still returns harvested contacts, so skipping the model costs no data", async () => {
    const { enrichLeadContacts } = await import("./contactEnrichment");
    const res = await enrichLeadContacts(lead, { deterministicOnly: true });
    const emails = res.emails.map(e => e.value.toLowerCase());
    expect(emails).toContain("support@boat-lifestyle.com");
    expect(res.phones.length).toBeGreaterThan(0);
  });

  it("explains the empty summary rather than leaving it blank", async () => {
    // A blank summary already means "search found nothing" elsewhere in the UI.
    // Reusing it for "classification was skipped" would make a working run look failed.
    const { enrichLeadContacts } = await import("./contactEnrichment");
    const res = await enrichLeadContacts(lead, { deterministicOnly: true });
    expect(res.summary).not.toBe("");
    expect(res.summary.toLowerCase()).toContain("harvested");
  });

  it("still calls the model when the flag is absent", async () => {
    providerJsonCall.mockResolvedValue({ emails: [], phones: [], management: [], summary: "ok" });
    const { enrichLeadContacts } = await import("./contactEnrichment");
    await enrichLeadContacts(lead);
    expect(providerJsonCall).toHaveBeenCalledTimes(1);
  });
});

/**
 * The profile gate. Asserted through the call COUNT rather than a boolean, because
 * an earlier revision computed the flag correctly and still awaited the provider —
 * the tokens were spent and the answer thrown away. Counting calls is the only
 * assertion that would have caught that.
 */
describe("verifiedExtraction profile-pass gate", () => {
  const baseLead = {
    id: 2, userId: 1, companyName: "Imagine Marketing Limited",
    website: "https://www.boat-lifestyle.com", location: "Mumbai, India",
    companySize: "", contactName: "", phone: "", email: "",
  };

  const FULL_REGISTRY = {
    lei: "3358001TQ2K1QO1SVI46",
    legalName: "IMAGINE MARKETING LIMITED",
    country: "IN",
    registeredAs: "U74999MH2013PTC248280",
    legalAddress: "Mumbai, Maharashtra, India",
    legalForm: "Private limited company",
    entityStatus: "ACTIVE",
    corroborationLevel: "FULLY_CORROBORATED",
    source: "GLEIF" as const,
  };

  async function runWith(registry: unknown, industry: string) {
    vi.resetModules();
    const groundWithPages = vi.fn().mockResolvedValue({
      foundOnWeb: true,
      snippets: CONTACT_PAGE,
      pageText: CONTACT_PAGE,
      pages: [{ url: "https://www.boat-lifestyle.com/pages/contact-us", text: CONTACT_PAGE, fullText: CONTACT_PAGE }],
      all: [{ url: "https://www.boat-lifestyle.com/pages/contact-us", content: CONTACT_PAGE }],
    });
    const calls: string[] = [];
    vi.doMock("./localAiJson", async () => {
      const actual = await vi.importActual<typeof import("./localAiJson")>("./localAiJson");
      return { ...actual, groundWithPages };
    });
    vi.doMock("./aiProvider", () => ({
      providerJsonCall: vi.fn(async (opts: { label: string }) => {
        calls.push(opts.label);
        if (opts.label.endsWith("people")) return { people: [] };
        return {
          companyDomain: "", legalName: "", industry: "", location: "", companySize: "",
          companyEmails: [], companyPhones: [], summary: "model summary",
        };
      }),
    }));
    vi.doMock("./registry/gleif", () => ({ resolveViaGleif: vi.fn(async () => ({ outcome: "resolved", record: registry, attribution: "GLEIF" })) }));
    vi.doMock("./toflerAdapter", async () => {
      const actual = await vi.importActual<typeof import("./toflerAdapter")>("./toflerAdapter");
      return { ...actual, fetchToflerByCin: vi.fn(async () => ({ status: "error" as const, reason: "stubbed in test" })) };
    });
    const { extractVerifiedInfo } = await import("./verifiedExtraction");
    const res = await extractVerifiedInfo({ ...baseLead, industry } as never, null);
    return { res, calls };
  }

  // 20s: extraction runs real email verification (DNS/MX) on the harvested addresses,
  // which is ~4.5s of the run. The other three cases pass under the default 5s only
  // by luck of ordering, so all four are given the same explicit budget.
  it("skips the profile call when the register and harvest cover every field", async () => {
    const { calls } = await runWith(FULL_REGISTRY, "Consumer electronics");
    expect(calls).toContain("verifiedExtraction.people");
    expect(calls).not.toContain("verifiedExtraction.profile");
  }, 20000);

  it("preserves the registry-derived profile fields when it skips", async () => {
    const { res } = await runWith(FULL_REGISTRY, "Consumer electronics");
    expect(res.legalName).toBe("IMAGINE MARKETING LIMITED");
    expect(res.profile.industry).toBe("Consumer electronics");
    expect(res.profile.location).toContain("Mumbai");
    // The summary must state why no model ran, not pretend one did.
    expect(res.summary.toLowerCase()).toContain("skipped");
  }, 20000);

  it("renders the legal form as a label, never a raw ELF code", async () => {
    // Regression: the gate substituted GLEIF's `legalForm` verbatim, putting the
    // ISO 20275 code "DDKQ" into the company-size field of a live lead.
    const { res } = await runWith({ ...FULL_REGISTRY, legalForm: "DDKQ" }, "Consumer electronics");
    expect(res.profile.companySize).toBe("Public Limited Company");
    expect(res.profile.companySize).not.toBe("DDKQ");
    expect(res.registry?.legalForm).toBe("Public Limited Company");
  }, 20000);

  it("keeps the harvested contacts that authorised the skip", async () => {
    // Regression: the gate accepted a harvested phone as coverage and then
    // substituted empty arrays, discarding the contact that satisfied it.
    const { res } = await runWith(FULL_REGISTRY, "Consumer electronics");
    const emails = res.companyEmails.map(e => e.value.toLowerCase());
    expect(emails).toContain("support@boat-lifestyle.com");
    expect(res.companyPhones.length).toBeGreaterThan(0);
  }, 20000);

  it("still makes the profile call when industry is unknown", async () => {
    // industry has no deterministic source, so an empty one means the call still pays.
    const { calls } = await runWith(FULL_REGISTRY, "");
    expect(calls).toContain("verifiedExtraction.profile");
  }, 20000);

  it("still makes the profile call when the register lacks a legal form", async () => {
    const { calls } = await runWith({ ...FULL_REGISTRY, legalForm: "" }, "Consumer electronics");
    expect(calls).toContain("verifiedExtraction.profile");
  }, 20000);
});
