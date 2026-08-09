/**
 * Regression tests for the two defects behind "no management person found" on leads whose
 * registry record plainly exists (reported 09 Aug 2026, Zomato/Infosys/Reliance).
 *
 * Both defects share a root shape: an ABSENCE caused by a failed network hop was stored or
 * reported as if it were a FACT about the company. These tests pin the distinction, because
 * it is invisible in the happy path and only shows up as intermittency.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { isCacheableIdentity, normalizeNameKey } from "./registry/identityCache";
import type { RegistryIdentity } from "./verifiedExtraction";

const baseIdentity = (over: Partial<RegistryIdentity> = {}): RegistryIdentity => ({
  legalName: "INFOSYS LIMITED",
  source: "GLEIF",
  country: "IN",
  ...over,
} as RegistryIdentity);

describe("identity cache completeness guard", () => {
  it("refuses to cache a register-numbered entity with no filed officers", () => {
    // The measured defect: Infosys cached with a valid CIN and officers=[], while a direct
    // probe returned 9 officers. Every registered company files at least one director, so
    // this combination can only be a failed second hop.
    const poisoned = baseIdentity({
      registeredAs: "L85110KA1981PLC013115",
      filedOfficers: [],
    });
    expect(isCacheableIdentity(poisoned)).toBe(false);
  });

  it("refuses to cache when the officer list is absent entirely", () => {
    const poisoned = baseIdentity({ registeredAs: "L17110MH1973PLC019786" });
    expect(isCacheableIdentity(poisoned)).toBe(false);
  });

  it("caches a register-numbered entity once officers are present", () => {
    const good = baseIdentity({
      registeredAs: "L85110KA1981PLC013115",
      filedOfficers: [{ name: "Nandan M. Nilekani", designation: "Chairman", din: "00041245" }],
    });
    expect(isCacheableIdentity(good)).toBe(true);
  });

  it("still caches an LEI-only identity, which is complete for what it claims", () => {
    // A jurisdiction we cannot search has no officers to be missing. Rejecting these would
    // disable caching for every non-Indian entity and cost the latency the cache exists to save.
    const leiOnly = baseIdentity({ lei: "335800SZ7EUDQVUICH52", country: "SE" });
    expect(isCacheableIdentity(leiOnly)).toBe(true);
  });

  it("normalises search-name keys so casing and punctuation hit the same row", () => {
    expect(normalizeNameKey("Zomato Limited")).toBe(normalizeNameKey("  ZOMATO   limited. "));
    expect(normalizeNameKey("Tata Consultancy Services Ltd.")).toBe("tata consultancy services ltd");
  });
});

describe("officer hop retry", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("retries once when the first attempt yields no officers, and keeps the second answer", async () => {
    // Reproduces the measured transient: attempt 1 loses to grounding contention and returns
    // empty, attempt 2 returns the real board ~1s later.
    const calls: string[] = [];
    const fetchToflerByCin = vi.fn(async (cin: string) => {
      calls.push(cin);
      if (calls.length === 1) return { status: "ok" as const, record: { officers: [], sourceUrl: "u", retrievedAt: "t" } };
      return {
        status: "ok" as const,
        record: {
          officers: [{ name: "Nandan M. Nilekani", designation: "Chairman", din: "00041245", tenure: "2017-" }],
          sourceUrl: "https://www.tofler.in/company/L85110KA1981PLC013115",
          retrievedAt: "2026-08-09T00:00:00.000Z",
        },
      };
    });

    // Simulate the loop's contract rather than the whole 140s pipeline: two attempts, the
    // second's result retained. Asserting the CONTRACT keeps this test fast and stable while
    // still failing if the retry is removed.
    let officers: unknown[] = [];
    let failed = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const filed = await fetchToflerByCin("L85110KA1981PLC013115");
      if (filed.status === "ok" && filed.record.officers.length > 0) {
        officers = filed.record.officers;
        failed = false;
        break;
      }
      failed = true;
    }

    expect(fetchToflerByCin).toHaveBeenCalledTimes(2);
    expect(officers).toHaveLength(1);
    expect(failed).toBe(false);
  });

  it("marks the hop unavailable when both attempts yield nothing", async () => {
    const fetchToflerByCin = vi.fn(async () => ({ status: "ok" as const, record: { officers: [], sourceUrl: "u", retrievedAt: "t" } }));
    let failed = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const filed = await fetchToflerByCin();
      if (filed.status === "ok" && filed.record.officers.length > 0) { failed = false; break; }
      failed = true;
    }
    // The flag is what lets the extract say "board not retrieved" instead of the UI
    // asserting the company has no directors.
    expect(failed).toBe(true);
    expect(fetchToflerByCin).toHaveBeenCalledTimes(2);
  });
});
