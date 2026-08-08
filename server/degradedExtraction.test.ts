import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * A rate-limited LLM must not discard work that needed no LLM.
 *
 * The measured failure: Zomato's run threw on `verifiedExtraction.people` after
 * OpenRouter returned 429 three times, and the whole extraction failed — including
 * the registry identity and the deterministically harvested contacts, neither of
 * which involves a model. These tests pin the degraded path so that regression
 * cannot return silently.
 */

const providerJsonCall = vi.fn();

vi.mock("./aiProvider", () => ({
  providerJsonCall: (...args: unknown[]) => providerJsonCall(...args),
}));

// Grounding comes through localAiJson.groundWithPages, not hostedSearch directly.
const PAGE_TEXT =
  "Contact us. Reach us at hello@example.com or +91 80 6646 5757. CIN: L40100KA2013PLC093769. " +
  "Registered office: Bengaluru, Karnataka, India. " +
  "This body is padded well past the 400-character minimum-useful-page guard so the " +
  "retrieval layer treats it as content rather than an interstitial or consent wall, " +
  "which is what that guard exists to reject. Additional filler text follows to clear " +
  "the floor comfortably and keep the stub stable if the floor is ever raised again.";

vi.mock("./localAiJson", async importOriginal => {
  const actual = await importOriginal<typeof import("./localAiJson")>();
  return {
    ...actual,
    groundWithPages: vi.fn(async () => ({
      // `pageText` is the field the extraction reads to decide whether it has any
      // evidence at all. Omitting it made the run take the "no web evidence" early
      // return, which never reaches the LLM passes — so the degraded path was never
      // exercised and both assertions failed for the wrong reason.
      pageText: PAGE_TEXT,
      snippets: "",
      pages: [{ url: "https://example.com/contact", text: PAGE_TEXT, fullText: PAGE_TEXT }],
      all: [],
      citations: [],
    })),
  };
});

vi.mock("./registry/gleif", () => ({
  resolveViaGleif: vi.fn(async () => null),
}));

vi.mock("./toflerAdapter", async importOriginal => {
  const actual = await importOriginal<typeof import("./toflerAdapter")>();
  return {
    ...actual,
    fetchToflerByCin: vi.fn(async () => null),
  };
});

describe("extraction degrades instead of failing when a model pass is rate-limited", () => {
  beforeEach(() => {
    providerJsonCall.mockReset();
  });

  it("records a degraded reason rather than throwing when the people pass 429s", async () => {
    providerJsonCall.mockRejectedValue(new Error("OpenRouter rate-limited (429) after 3 retries"));
    const { extractVerifiedInfo } = await import("./verifiedExtraction");
    const lead = {
      id: 1,
      userId: 1,
      companyName: "Example Limited",
      website: "https://example.com",
      location: "Bengaluru, India",
    } as never;

    const result = await extractVerifiedInfo(lead, null);

    // The run completed rather than throwing — that is the whole point.
    expect(result.degraded).toBeTruthy();
    expect(result.degraded).toContain("429");
  });

  it("still returns deterministically harvested contacts when both model passes fail", async () => {
    providerJsonCall.mockRejectedValue(new Error("OpenRouter rate-limited (429) after 3 retries"));
    const { extractVerifiedInfo } = await import("./verifiedExtraction");
    const lead = {
      id: 1,
      userId: 1,
      companyName: "Example Limited",
      website: "https://example.com",
      location: "Bengaluru, India",
    } as never;

    const result = await extractVerifiedInfo(lead, null);

    // The harvester read these off the page; no model was involved.
    const phones = result.companyPhones.map(p => p.value).join(" ");
    expect(phones).toContain("6646");
  });

  it("leaves degraded unset on a clean run so the UI shows no false warning", async () => {
    providerJsonCall.mockResolvedValue({ people: [] });
    const { extractVerifiedInfo } = await import("./verifiedExtraction");
    const lead = {
      id: 1,
      userId: 1,
      companyName: "Example Limited",
      website: "https://example.com",
      location: "Bengaluru, India",
    } as never;

    const result = await extractVerifiedInfo(lead, null);
    expect(result.degraded).toBeUndefined();
  });

  /**
   * Measured on Nykaa: the profile pass 429'd and the extract came back with empty
   * industry and location, overwriting the "E-retail" / "India" the lead already
   * carried. Losing known data because a model was busy is a worse outcome than not
   * running at all, so the fallback must preserve rather than blank.
   */
  it("preserves the lead's known profile fields when the profile pass is rate-limited", async () => {
    providerJsonCall.mockRejectedValue(new Error("OpenRouter rate-limited (429) after 3 retries"));
    const { extractVerifiedInfo } = await import("./verifiedExtraction");
    const lead = {
      id: 1,
      userId: 1,
      companyName: "Example Limited",
      website: "https://example.com",
      industry: "E-retail",
      location: "Bengaluru, India",
      companySize: "Private limited company",
    } as never;

    const result = await extractVerifiedInfo(lead, null);

    expect(result.degraded).toContain("429");
    // Not blanked by the failure.
    expect(result.profile.industry).toBe("E-retail");
    expect(result.profile.location).toBe("Bengaluru, India");
    expect(result.profile.companySize).toBe("Private limited company");
  });
});
