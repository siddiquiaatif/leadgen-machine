import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `resolveRegistryIdentity` is the seam that finally connects the registry adapters
 * to extraction. They existed and worked for months, but nothing on the extraction
 * path imported them, so identifiers depended entirely on a model noticing a CIN in
 * scraped text.
 *
 * The GLEIF adapter is mocked here so these assertions test the wiring and the
 * failure policy, not GLEIF's live availability.
 */
const resolveViaGleif = vi.hoisted(() => vi.fn());
vi.mock("./registry/gleif", () => ({ resolveViaGleif }));

/**
 * The officer pass chains off the CIN that GLEIF returns, so a resolved record now
 * reaches out to the Indian filing mirror. Left unmocked that is a real network
 * call, and it stalls the assertions below — which are about what we ask GLEIF,
 * not about whether a register answers today.
 */
const fetchToflerByCin = vi.hoisted(() => vi.fn());
vi.mock("./toflerAdapter", async () => {
  const actual = await vi.importActual<typeof import("./toflerAdapter")>("./toflerAdapter");
  return { ...actual, fetchToflerByCin };
});

const { resolveRegistryIdentity, isoCountryHint } = await import("./verifiedExtraction");

/** A realistic resolved record, shaped after the live Imagine Marketing response. */
function resolvedRecord() {
  return {
    outcome: "resolved" as const,
    explanation: "One clear match.",
    candidates: [],
    attribution: "Source: GLEIF (CC0).",
    coverageCaveat: "LEI coverage is skewed toward entities with financial obligations.",
    record: {
      lei: "254900MSGKZJLRYIE608",
      legalName: "IMAGINE MARKETING LIMITED",
      country: "IN",
      registeredAs: "U52300MH2013PLC249758",
      legalAddress: "Bandra Kurla Complex, Mumbai, 400051, IN",
      entityStatus: "ACTIVE",
      registrationStatus: "ISSUED",
      legalForm: "Public Limited Company",
      corroborationLevel: "FULLY_CORROBORATED",
      lastUpdated: "2026-05-05",
    },
  };
}

beforeEach(() => {
  // Default: the filing mirror adds nothing, so identity is decided by GLEIF alone.
  fetchToflerByCin.mockResolvedValue({ outcome: "not_found" });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("resolveRegistryIdentity", () => {
  it("maps a resolved GLEIF record onto the registry identity block", async () => {
    resolveViaGleif.mockResolvedValue(resolvedRecord());
    const out = await resolveRegistryIdentity("Imagine Marketing Limited", "Mumbai, India");
    expect(out?.lei).toBe("254900MSGKZJLRYIE608");
    // The point of calling GLEIF rather than a national register: one lookup yields
    // the global LEI *and* the local CIN.
    expect(out?.registeredAs).toBe("U52300MH2013PLC249758");
    expect(out?.entityStatus).toBe("ACTIVE");
    expect(out?.legalForm).toBe("Public Limited Company");
    expect(out?.source).toBe("GLEIF");
  });

  it("carries the attribution text the register requires us to display", async () => {
    resolveViaGleif.mockResolvedValue(resolvedRecord());
    const out = await resolveRegistryIdentity("Imagine Marketing Limited");
    expect(out?.attribution).toContain("GLEIF");
  });

  it("normalises a free-text location to an ISO code before filtering", async () => {
    // GLEIF's country filter matches ISO codes only, and answers an unmatched name
    // with an empty 200 rather than an error — so passing "Mumbai, India" verbatim
    // would silently hide the correct record instead of narrowing the search.
    resolveViaGleif.mockResolvedValue(resolvedRecord());
    await resolveRegistryIdentity("Imagine Marketing Limited", "Mumbai, India");
    expect(resolveViaGleif).toHaveBeenCalledWith("Imagine Marketing Limited", { country: "IN" });
  });

  it("searches unfiltered rather than guessing when the location is unrecognisable", async () => {
    // An unfiltered search still finds the entity; a wrong filter guarantees a miss.
    resolveViaGleif.mockResolvedValue(resolvedRecord());
    await resolveRegistryIdentity("Acme", "Sector 5, Industrial Estate");
    expect(resolveViaGleif).toHaveBeenCalledWith("Acme", {});
  });

  it("omits the country option entirely when no hint is available", async () => {
    resolveViaGleif.mockResolvedValue(resolvedRecord());
    await resolveRegistryIdentity("Imagine Marketing Limited", "   ");
    expect(resolveViaGleif).toHaveBeenCalledWith("Imagine Marketing Limited", {});
  });

  it("returns undefined on an ambiguous outcome rather than guessing an entity", async () => {
    // Picking a "best" candidate between two real legal entities is the precise
    // error this block exists to prevent.
    resolveViaGleif.mockResolvedValue({
      outcome: "ambiguous",
      explanation: "Two plausible records.",
      candidates: [resolvedRecord().record],
      attribution: "Source: GLEIF (CC0).",
      coverageCaveat: "",
    });
    expect(await resolveRegistryIdentity("Acme")).toBeUndefined();
  });

  it("returns undefined when the register holds nothing", async () => {
    resolveViaGleif.mockResolvedValue({
      outcome: "no_lei",
      explanation: "Nothing under this name.",
      candidates: [],
      attribution: "Source: GLEIF (CC0).",
      coverageCaveat: "",
    });
    expect(await resolveRegistryIdentity("Tiny Local Shop")).toBeUndefined();
  });

  it("swallows a registry outage so extraction is never blocked by it", async () => {
    resolveViaGleif.mockRejectedValue(new Error("ETIMEDOUT"));
    await expect(resolveRegistryIdentity("Acme")).resolves.toBeUndefined();
  });

  it("returns undefined for a blank company name without calling the register", async () => {
    expect(await resolveRegistryIdentity("   ")).toBeUndefined();
    expect(resolveViaGleif).not.toHaveBeenCalled();
  });
});

describe("isoCountryHint", () => {
  it("maps common country names to ISO codes", () => {
    expect(isoCountryHint("India")).toBe("IN");
    expect(isoCountryHint("united states")).toBe("US");
    expect(isoCountryHint("UK")).toBe("GB");
  });

  it("takes the country from the last segment of a city-country string", () => {
    expect(isoCountryHint("Mumbai, India")).toBe("IN");
    expect(isoCountryHint("Austin, Texas, United States")).toBe("US");
  });

  it("passes an existing ISO code through, upper-cased", () => {
    expect(isoCountryHint("in")).toBe("IN");
    expect(isoCountryHint("DE")).toBe("DE");
  });

  it("reduces an ISO subdivision to its country", () => {
    expect(isoCountryHint("US-DE")).toBe("US");
  });

  it("returns undefined for anything it cannot map, so no filter is applied", () => {
    expect(isoCountryHint("Sector 5, Industrial Estate")).toBeUndefined();
    expect(isoCountryHint("")).toBeUndefined();
    expect(isoCountryHint(undefined)).toBeUndefined();
  });
});
