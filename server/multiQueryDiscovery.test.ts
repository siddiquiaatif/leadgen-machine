import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("./_core/map", () => ({
  makeRequest: vi.fn(),
}));

import { makeRequest } from "./_core/map";
import { splitTerms, searchVerifiedBusinessesMulti } from "./placesDiscovery";

const mockRequest = vi.mocked(makeRequest);

function placesResult(names: string[]) {
  return {
    status: "OK",
    results: names.map(n => ({
      place_id: `pid-${n}`,
      name: n,
      formatted_address: `${n} street, Hubli, Karnataka 580020, India`,
      business_status: "OPERATIONAL",
      rating: 4.2,
      user_ratings_total: 10,
      types: ["establishment"],
    })),
  };
}

describe("splitTerms", () => {
  it("splits comma-separated terms and trims", () => {
    expect(splitTerms("logistics companies, transport services , packers", 5))
      .toEqual(["logistics companies", "transport services", "packers"]);
  });

  it("dedupes case-insensitively and caps at maxTerms", () => {
    expect(splitTerms("A, a, B, C, D, E, F", 5)).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("returns single term when no separators", () => {
    expect(splitTerms("building material suppliers", 5)).toEqual(["building material suppliers"]);
  });

  it("truncates overlong individual terms to 140 chars", () => {
    const long = "x".repeat(500);
    const [term] = splitTerms(long, 5);
    expect(term.length).toBeLessThanOrEqual(140);
  });
});

describe("searchVerifiedBusinessesMulti", () => {
  beforeEach(() => {
    mockRequest.mockReset();
  });

  it("runs one search per type x location combination and merges deduped results", async () => {
    // `makeRequest` accepts `Record<string, unknown>`; typing the stub's params as
    // `Record<string, string>` made it incompatible with the signature it replaces.
    mockRequest.mockImplementation(async (path: string, params?: Record<string, unknown>) => {
      if (path.includes("textsearch")) {
        const q = String(params?.query ?? "");
        // Each combo must be an individual short query, never the full long input
        expect(q.length).toBeLessThanOrEqual(300);
        if (q.startsWith("logistics") && q.includes("Hubli")) return placesResult(["L-Hubli-1", "Shared"]) as never;
        if (q.startsWith("logistics") && q.includes("Dharwad")) return placesResult(["L-Dharwad-1"]) as never;
        if (q.startsWith("transport") && q.includes("Hubli")) return placesResult(["T-Hubli-1", "Shared"]) as never;
        if (q.startsWith("transport") && q.includes("Dharwad")) return placesResult(["T-Dharwad-1"]) as never;
        return placesResult([]) as never;
      }
      return { status: "OK", result: { website: null } } as never;
    });

    const results = await searchVerifiedBusinessesMulti(
      "logistics companies, transport services",
      "Hubli Karnataka, Dharwad Karnataka",
      10
    );

    const names = results.map(r => r.companyName);
    // "Shared" appears in two searches but must be deduped by placeId
    expect(names.filter(n => n === "Shared")).toHaveLength(1);
    expect(names).toEqual(expect.arrayContaining(["L-Hubli-1", "L-Dharwad-1", "T-Hubli-1", "T-Dharwad-1", "Shared"]));
    // 2 types x 2 locations = 4 text searches
    const searchCalls = mockRequest.mock.calls.filter(c => (c[0] as string).includes("textsearch"));
    expect(searchCalls).toHaveLength(4);
  });

  it("respects the requested count cap", async () => {
    mockRequest.mockImplementation(async (path: string) => {
      if (path.includes("textsearch")) return placesResult(["A", "B", "C", "D", "E", "F"]) as never;
      return { status: "OK", result: {} } as never;
    });
    const results = await searchVerifiedBusinessesMulti("shops", "Hubli", 3);
    expect(results.length).toBeLessThanOrEqual(3);
  });

  it("succeeds if some combination searches fail", async () => {
    let call = 0;
    mockRequest.mockImplementation(async (path: string) => {
      if (path.includes("textsearch")) {
        call++;
        if (call === 1) throw new Error("quota");
        return placesResult([`OK-${call}`]) as never;
      }
      return { status: "OK", result: {} } as never;
    });
    const results = await searchVerifiedBusinessesMulti("a, b", "Hubli", 5);
    expect(results.length).toBeGreaterThan(0);
  });

  it("throws when every search fails", async () => {
    mockRequest.mockRejectedValue(new Error("Places search failed: OVER_QUERY_LIMIT"));
    await expect(searchVerifiedBusinessesMulti("a", "b", 5)).rejects.toThrow(/Places search failed/);
  });

  it("never sends a Places query over 300 chars even with overlong single terms", async () => {
    const queries: string[] = [];
    mockRequest.mockImplementation(async (path: string, params?: Record<string, unknown>) => {
      if (path.includes("textsearch")) {
        queries.push(String(params?.query ?? ""));
        return placesResult(["A"]) as never;
      }
      return { status: "OK", result: {} } as never;
    });
    const longType = "logistics companies ".repeat(30); // ~600 chars, no separators
    const longLoc = "Hubli Karnataka and surrounding industrial areas ".repeat(10); // ~490 chars
    await searchVerifiedBusinessesMulti(longType, longLoc, 5);
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) {
      expect(q.length).toBeLessThanOrEqual(300);
    }
  });
});
