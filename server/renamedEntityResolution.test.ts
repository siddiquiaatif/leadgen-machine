import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { findCorporateHostMove } from "./corporateHostRedirect";
import {
  candidateNamesFromDomain,
  domainAgreesWithName,
  identityLabel,
} from "./registry/nameFromDomain";

/**
 * These pin the two defects that made the Zomato lead return zero named management
 * while the register held 9 filed officers. Both were silent: the extraction reported
 * success, so nothing but a measurement would have caught them.
 */

/** Build a fetch stub that answers a redirect map, so hop-following is testable offline. */
function redirectingFetch(map: Record<string, { status: number; location?: string }>) {
  return vi.fn(async (url: string | URL) => {
    const key = url.toString();
    const hit = map[key] ?? { status: 404 };
    return {
      status: hit.status,
      headers: { get: (h: string) => (h.toLowerCase() === "location" ? hit.location ?? null : null) },
    } as unknown as Response;
  });
}

describe("multi-hop corporate host move detection", () => {
  it("finds a cross-host move hidden behind a same-domain www canonicalisation", async () => {
    // The exact shape measured on this lead: the stored URL has no `www`, so the first
    // hop is same-domain and, judged alone, is correctly 'not a move'. The real move is
    // one step further on. Before the fix this returned null.
    const fetchImpl = redirectingFetch({
      "https://zomato.com/investor-relations": {
        status: 301,
        location: "https://www.zomato.com/investor-relations",
      },
      "https://www.zomato.com/investor-relations": {
        status: 301,
        location: "https://www.eternal.com/investor-relations",
      },
    });

    const move = await findCorporateHostMove("https://zomato.com", { fetchImpl: fetchImpl as never });
    expect(move).not.toBeNull();
    expect(move!.domain).toBe("eternal.com");
    // `from` must name the URL we set out to fetch, not the intermediate hop, so the
    // provenance shown to a user matches the page they would look at.
    expect(move!.from).toBe("https://zomato.com/investor-relations");
  });

  it("does not follow a cross-host hop any further than the first destination", async () => {
    // If the first cross-host destination could redirect us onward, a company's host
    // could hand us any domain at all. The first cross-host hop is the claim.
    const fetchImpl = redirectingFetch({
      "https://example.com/investor-relations": {
        status: 301,
        location: "https://realparent.com/ir",
      },
      "https://realparent.com/ir": { status: 301, location: "https://somewhere-else.com/x" },
    });

    const move = await findCorporateHostMove("https://example.com", { fetchImpl: fetchImpl as never });
    expect(move!.domain).toBe("realparent.com");
  });

  it("stops at a temporary hop, because a 302 makes no claim about permanent location", async () => {
    // Locale routing emits exactly this, and treating it as a move would import a
    // translated marketing page as the company's corporate identity.
    const fetchImpl = redirectingFetch({
      "https://example.com/investor-relations": {
        status: 302,
        location: "https://www.example.com/pl/investors",
      },
    });

    const move = await findCorporateHostMove("https://example.com", { fetchImpl: fetchImpl as never });
    expect(move).toBeNull();
  });

  it("gives up rather than looping when a host redirects to itself", async () => {
    const fetchImpl = redirectingFetch({
      "https://example.com/investor-relations": {
        status: 301,
        location: "https://example.com/investor-relations",
      },
    });

    const move = await findCorporateHostMove("https://example.com", { fetchImpl: fetchImpl as never });
    expect(move).toBeNull();
  });

  it("bounds the walk instead of following same-domain hops indefinitely", async () => {
    // A misconfigured host can emit an endless same-domain chain. Unbounded following
    // would turn one probe into a crawl.
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const u = new URL(url.toString());
      const n = Number(u.searchParams.get("n") ?? "0");
      return {
        status: 301,
        headers: {
          get: (h: string) =>
            h.toLowerCase() === "location" ? `https://example.com/x?n=${n + 1}` : null,
        },
      } as unknown as Response;
    });

    const move = await findCorporateHostMove("https://example.com", { fetchImpl: fetchImpl as never });
    expect(move).toBeNull();
    // 5 probe paths, at most 4 requests each (initial + 3 hops).
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(20);
  });
});

describe("candidate legal names from a corporate domain", () => {
  it("extracts the identity label, ignoring noise labels and public suffixes", () => {
    expect(identityLabel("eternal.com")).toBe("eternal");
    expect(identityLabel("www.eternal.com")).toBe("eternal");
    expect(identityLabel("investors.eternal.co.uk")).toBe("eternal");
    expect(identityLabel("https://www.eternal.com/investor-relations")).toBe("eternal");
  });

  it("declines labels that cannot inform a legal name", () => {
    // Spending a register request to learn that "1" matches nothing is pure waste.
    expect(identityLabel("1.com")).toBeUndefined();
    expect(identityLabel("")).toBeUndefined();
  });

  it("proposes the bare label before suffixed forms", () => {
    // Measured: GLEIF resolved the bare "Eternal" to ETERNAL LIMITED unaided, so the
    // cheapest candidate is often sufficient.
    const names = candidateNamesFromDomain("eternal.com");
    expect(names[0]).toBe("Eternal");
    expect(names).toContain("Eternal Limited");
    expect(names.length).toBeLessThanOrEqual(3);
  });

  it("suppresses the extra lookup when the domain already agrees with the stored name", () => {
    // The common case. Without this, every lead would spend extra register requests
    // re-asking a question already answered.
    expect(domainAgreesWithName("nykaa.com", "Nykaa E-Retail Limited")).toBe(true);
    expect(domainAgreesWithName("atherenergy.com", "Ather Energy Private Limited")).toBe(true);
    // The rename case, which is the only one worth a second lookup.
    expect(domainAgreesWithName("eternal.com", "Zomato Limited")).toBe(false);
  });

  it("treats an unusable domain as agreeing, so no request is spent on it", () => {
    expect(domainAgreesWithName("", "Zomato Limited")).toBe(true);
  });
});

describe("renaming-aware registry resolution", () => {
  beforeEach(() => {
    vi.resetModules();
    /**
     * The identity cache must be stubbed here, or these specs stop testing what they claim.
     * Both of them failed the moment caching landed, and neither failure was a regression in
     * resolution: the "ambiguous set" spec received a RESOLVED identity because an earlier
     * live run had cached Zomato -> ETERNAL LIMITED, and the officer-count spec saw the 9
     * real cached officers instead of the 2 it had mocked. They were reading the database.
     *
     * A forced cache MISS is the right default for a resolution test, since the live path is
     * the code under test. Cache behaviour is pinned separately in
     * registryCacheCompleteness.test.ts.
     */
    vi.doMock("./registry/identityCache", async importOriginal => {
      const actual = await importOriginal<typeof import("./registry/identityCache")>();
      return {
        ...actual,
        getCachedIdentity: vi.fn(async () => null),
        putCachedIdentity: vi.fn(async () => undefined),
      };
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("recovers a renamed parent via the corporate domain after an ambiguous name search", async () => {
    // Reproduces the measured live behaviour: the stored name returns four SUBSIDIARIES
    // and no parent, and the parent resolves only under the name its domain implies.
    const resolveViaGleif = vi.fn(async (name: string) => {
      if (/zomato/i.test(name)) {
        return {
          outcome: "ambiguous" as const,
          candidates: [
            { lei: "335800SCQ55XRO43GR86", legalName: "ZOMATO ENTERTAINMENT PRIVATE LIMITED" },
            { lei: "335800R1YR281KJK7I09", legalName: "ZOMATO PAYMENTS PRIVATE LIMITED" },
            { lei: "335800SVD3M137XKYA20", legalName: "ZOMATO HYPERPURE PRIVATE LIMITED" },
            { lei: "335800ENSVJFTY9N9U10", legalName: "ZOMATO FOODS PRIVATE LIMITED" },
          ],
          record: undefined,
          attribution: "GLEIF",
        };
      }
      return {
        outcome: "resolved" as const,
        candidates: [],
        record: {
          lei: "335800T4VOF9ETHF8W59",
          legalName: "ETERNAL LIMITED",
          country: "IN",
          registeredAs: "L93030DL2010PLC198141",
          legalForm: "DDKQ",
        },
        attribution: "GLEIF",
      };
    });

    const fetchToflerByCin = vi.fn(async () => ({
      status: "ok" as const,
      record: {
        officers: [
          { name: "Deepinder Goyal", designation: "Managing Director", din: "02613583" },
          { name: "Akshant Goyal", designation: "CFO" },
        ],
        sourceUrl: "https://www.tofler.in/x",
        retrievedAt: new Date().toISOString(),
      },
    }));

    vi.doMock("./registry/gleif", () => ({ resolveViaGleif }));
    vi.doMock("./toflerAdapter", async importOriginal => {
      const actual = await importOriginal<typeof import("./toflerAdapter")>();
      return { ...actual, fetchToflerByCin };
    });

    const { resolveRegistryIdentity } = await import("./verifiedExtraction");
    const id = await resolveRegistryIdentity("Zomato Limited", "India", undefined, "eternal.com");

    expect(id).toBeDefined();
    expect(id!.legalName).toBe("ETERNAL LIMITED");
    expect(id!.registeredAs).toBe("L93030DL2010PLC198141");
    expect(id!.filedOfficers?.length).toBe(2);
    // The domain-derived candidate must have been searched, not the ambiguous set mined.
    expect(resolveViaGleif.mock.calls.some(c => /eternal/i.test(String(c[0])))).toBe(true);
  });

  it("never picks a candidate out of an ambiguous set when no domain evidence exists", async () => {
    // The whole point of `ambiguous`. Choosing one of four subsidiaries would attach the
    // wrong CIN to the parent and present it as a registry fact — worse than no answer.
    const resolveViaGleif = vi.fn(async () => ({
      outcome: "ambiguous" as const,
      candidates: [
        { lei: "335800SCQ55XRO43GR86", legalName: "ZOMATO ENTERTAINMENT PRIVATE LIMITED" },
        { lei: "335800R1YR281KJK7I09", legalName: "ZOMATO PAYMENTS PRIVATE LIMITED" },
      ],
      record: undefined,
      attribution: "GLEIF",
    }));
    vi.doMock("./registry/gleif", () => ({ resolveViaGleif }));

    const { resolveRegistryIdentity } = await import("./verifiedExtraction");
    const id = await resolveRegistryIdentity("Zomato Limited", "India");
    expect(id).toBeUndefined();
  });

  it("spends no extra register request when the domain agrees with the stored name", async () => {
    const resolveViaGleif = vi.fn(async () => ({
      outcome: "no_lei" as const,
      candidates: [],
      record: undefined,
      attribution: "GLEIF",
    }));
    vi.doMock("./registry/gleif", () => ({ resolveViaGleif }));

    const { resolveRegistryIdentity } = await import("./verifiedExtraction");
    await resolveRegistryIdentity("Nykaa E-Retail Limited", "India", undefined, "nykaa.com");
    // Exactly one call: the original name search. No domain-derived retries.
    expect(resolveViaGleif).toHaveBeenCalledTimes(1);
  });
});
