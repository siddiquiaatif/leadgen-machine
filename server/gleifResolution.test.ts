import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  countryFromGleifJurisdiction,
  nameSimilarity,
  resolveViaGleif,
} from "./registry/gleif";
import {
  NUMBER_SEARCHABLE,
  isNumberSearchable,
  normalizeRegistryNumber,
  numberRouteBlockedReason,
} from "./registry/registryNumber";
import { resolveEntity } from "./registry/resolve";
import type { RegistryEntity } from "./registry/types";

/* ------------------------------------------------------------------ *
 * These tests protect two claims that the GLEIF layer makes:
 *
 *   1. an identifier is only used when it is genuinely usable, and
 *   2. an entity is only claimed as identified when the name really matches.
 *
 * Both are the kind of thing that degrades silently. If someone later widens
 * the acceptance threshold or passes an unusable number through to a national
 * register, these fail rather than quietly returning a wrong company.
 * ------------------------------------------------------------------ */

/** Minimal GLEIF JSON:API record, shaped as the live endpoint returns it. */
function gleifItem(over: {
  lei: string;
  legalName: string;
  country?: string;
  registeredAs?: string;
  corroboration?: string;
  registrationStatus?: string;
}) {
  return {
    type: "lei-records",
    id: over.lei,
    attributes: {
      lei: over.lei,
      entity: {
        legalName: { name: over.legalName, language: "en" },
        legalAddress: {
          addressLines: ["1 Test Street"],
          city: "Testville",
          country: over.country ?? "GB",
          postalCode: "T1 1TT",
        },
        registeredAs: over.registeredAs,
        jurisdiction: over.country ?? "GB",
        status: "ACTIVE",
      },
      registration: {
        status: over.registrationStatus ?? "ISSUED",
        corroborationLevel: over.corroboration ?? "FULLY_CORROBORATED",
        lastUpdateDate: "2026-01-15T00:00:00.000Z",
      },
    },
  };
}

function gleifResponse(items: unknown[]) {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => ({ data: items }),
  } as unknown as Response;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("GLEIF jurisdiction parsing", () => {
  it("reduces an ISO 3166-2 subdivision code to its country", () => {
    // GLEIF files US and Indian entities by subdivision, e.g. "US-DE", "IN-KA".
    expect(countryFromGleifJurisdiction("US-DE")).toBe("US");
    expect(countryFromGleifJurisdiction("IN-KA")).toBe("IN");
  });

  it("passes a plain country code through", () => {
    expect(countryFromGleifJurisdiction("GB")).toBe("GB");
  });

  it("returns undefined rather than guessing when the value is absent or junk", () => {
    expect(countryFromGleifJurisdiction(undefined)).toBeUndefined();
    expect(countryFromGleifJurisdiction("")).toBeUndefined();
  });
});

describe("name similarity", () => {
  it("treats a legal-form suffix difference as the same name", () => {
    // "Infosys Limited" and "INFOSYS LIMITED" must not be a partial match.
    expect(nameSimilarity("Infosys Limited", "INFOSYS LIMITED")).toBe(100);
  });

  it("scores an unrelated company sharing one token well below an exact match", () => {
    // This is the exact failure mode that made exact matches look ambiguous:
    // GLEIF's legalName filter is a TOKEN match, so these come back together.
    const exact = nameSimilarity("Infosys Limited", "INFOSYS LIMITED");
    const noisy = nameSimilarity("Infosys Limited", "PERFECT INFOSYS PRIVATE LIMITED");
    expect(noisy).toBeLessThan(exact);
    expect(noisy).toBeLessThan(50);
  });
});

describe("resolveViaGleif", () => {
  it("resolves a single clear match and carries the local registry number", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        gleifResponse([
          gleifItem({ lei: "G5GSEF7VJP5I7OUK5573", legalName: "BARCLAYS BANK PLC", registeredAs: "01026167" }),
        ]),
      ),
    );
    const res = await resolveViaGleif("Barclays Bank PLC", { country: "GB" });
    expect(res.outcome).toBe("resolved");
    expect(res.record?.lei).toBe("G5GSEF7VJP5I7OUK5573");
    expect(res.record?.registeredAs).toBe("01026167");
    expect(res.record?.country).toBe("GB");
  });

  it("refuses to pick between two comparable entities", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        gleifResponse([
          gleifItem({ lei: "AAAAAAAAAAAAAAAAAAAA", legalName: "ACME HOLDINGS LIMITED", registeredAs: "11111111" }),
          gleifItem({ lei: "BBBBBBBBBBBBBBBBBBBB", legalName: "ACME HOLDINGS LIMITED", registeredAs: "22222222" }),
        ]),
      ),
    );
    const res = await resolveViaGleif("Acme Holdings Limited", { country: "GB" });
    expect(res.outcome).toBe("ambiguous");
    expect(res.record).toBeUndefined();
    // The user must be able to choose, so the candidates have to survive.
    expect(res.candidates.length).toBe(2);
  });

  it("reports ambiguous rather than resolving when the best match is weak", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        gleifResponse([
          gleifItem({ lei: "CCCCCCCCCCCCCCCCCCCC", legalName: "PERFECT INFOSYS PRIVATE LIMITED" }),
        ]),
      ),
    );
    const res = await resolveViaGleif("Infosys Limited", { country: "IN" });
    expect(res.outcome).toBe("ambiguous");
  });

  it("ignores an ANNULLED LEI, which is not a usable identifier", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        gleifResponse([
          gleifItem({
            lei: "DDDDDDDDDDDDDDDDDDDD",
            legalName: "DEFUNCT WIDGETS LIMITED",
            registrationStatus: "ANNULLED",
          }),
        ]),
      ),
    );
    const res = await resolveViaGleif("Defunct Widgets Limited", { country: "GB" });
    expect(res.outcome).toBe("no_lei");
  });

  it("says no_lei plainly, and does not imply the company is not real", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => gleifResponse([])));
    const res = await resolveViaGleif("Nonexistent Fictional Widgets Ltd", { country: "GB" });
    expect(res.outcome).toBe("no_lei");
    expect(res.explanation).toMatch(/most small and mid-sized companies have no lei/i);
  });

  it("returns unavailable instead of throwing when GLEIF cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("getaddrinfo ENOTFOUND api.gleif.org");
    }));
    const res = await resolveViaGleif("Barclays Bank PLC", { country: "GB" });
    // A GLEIF failure must never fail the whole lookup.
    expect(res.outcome).toBe("unavailable");
  });

  it("does not call the network at all for an empty name", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await resolveViaGleif("   ");
    expect(res.outcome).toBe("no_lei");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("percent-encodes the JSON:API bracket filters, which GLEIF rejects raw", async () => {
    const fetchMock = vi.fn(async () => gleifResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    await resolveViaGleif("Test Company", { country: "FI" });
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("filter%5Bentity.legalName%5D=");
    expect(url).toContain("filter%5Bentity.legalAddress.country%5D=FI");
    expect(url).not.toContain("filter[");
  });
});

describe("GLEIF rate-limit backoff", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries after HTTP 429 and succeeds on a later attempt", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ "retry-after": "1" }),
        json: async () => ({}),
      } as unknown as Response)
      .mockResolvedValueOnce(
        gleifResponse([
          gleifItem({ lei: "EEEEEEEEEEEEEEEEEEEE", legalName: "RETRY WORKS LIMITED", registeredAs: "01234567" }),
        ]),
      );
    vi.stubGlobal("fetch", fetchMock);

    const promise = resolveViaGleif("Retry Works Limited", { country: "GB" });
    await vi.runAllTimersAsync();
    const res = await promise;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.outcome).toBe("resolved");
  });

  it("gives up as unavailable after repeated throttling rather than looping", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 429,
      headers: new Headers(),
      json: async () => ({}),
    } as unknown as Response));
    vi.stubGlobal("fetch", fetchMock);

    const promise = resolveViaGleif("Throttled Limited", { country: "GB" });
    await vi.runAllTimersAsync();
    const res = await promise;

    expect(res.outcome).toBe("unavailable");
    // MAX_ATTEMPTS is 3; an unbounded retry loop would hammer a throttled API.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not retry a definitive 4xx that is not a rate limit", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      headers: new Headers(),
      json: async () => ({}),
    } as unknown as Response));
    vi.stubGlobal("fetch", fetchMock);

    const promise = resolveViaGleif("Bad Request Limited", { country: "GB" });
    await vi.runAllTimersAsync();
    const res = await promise;

    expect(res.outcome).toBe("unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("registry-number routing", () => {
  it("only claims number search for jurisdictions whose endpoint accepts one", () => {
    // IN and NO must stay false: their endpoints are name-only, so a number
    // would return nothing and read as "the register has no such company".
    expect(NUMBER_SEARCHABLE.IN).toBe(false);
    expect(NUMBER_SEARCHABLE.NO).toBe(false);
    expect(isNumberSearchable("GB")).toBe(true);
    expect(isNumberSearchable("FR")).toBe(true);
    expect(isNumberSearchable("FI")).toBe(true);
    expect(isNumberSearchable("CZ")).toBe(true);
  });

  it("zero-pads a UK company number to the 8 characters Companies House uses", () => {
    expect(normalizeRegistryNumber("GB", "1026167")).toBe("01026167");
    expect(normalizeRegistryNumber("GB", "01026167")).toBe("01026167");
  });

  it("keeps a prefixed UK number (Scotland, Northern Ireland, LLPs) intact", () => {
    expect(normalizeRegistryNumber("GB", "SC090312")).toBe("SC090312");
    expect(normalizeRegistryNumber("GB", "ni123456")).toBe("NI123456");
  });

  it("takes the SIREN out of a spaced value or a 14-digit SIRET", () => {
    expect(normalizeRegistryNumber("FR", "552 032 534")).toBe("552032534");
    expect(normalizeRegistryNumber("FR", "55203253400041")).toBe("552032534");
  });

  it("restores the hyphen in a Finnish Business ID", () => {
    expect(normalizeRegistryNumber("FI", "01234567")).toBe("0123456-7");
    expect(normalizeRegistryNumber("FI", "0123456-7")).toBe("0123456-7");
  });

  it("restores dropped leading zeros in a Czech IČO", () => {
    expect(normalizeRegistryNumber("CZ", "45317054")).toBe("45317054");
    expect(normalizeRegistryNumber("CZ", "177041")).toBe("00177041");
  });

  it("returns undefined for a number the register cannot be queried by", () => {
    // An unusable number must NOT be passed through, or the resulting empty
    // register response would be misread as "company not found".
    expect(normalizeRegistryNumber("IN", "L85110KA1981PLC013115")).toBeUndefined();
    expect(normalizeRegistryNumber("NO", "923609016")).toBeUndefined();
    expect(normalizeRegistryNumber("GB", "not-a-number")).toBeUndefined();
    expect(normalizeRegistryNumber("GB", undefined)).toBeUndefined();
  });

  it("explains a blocked number route specifically rather than generically", () => {
    expect(numberRouteBlockedReason("IN", "L85110KA1981PLC013115")).toMatch(/not by CIN/i);
    expect(numberRouteBlockedReason("GB", undefined)).toMatch(/holds no local registry number/i);
    expect(numberRouteBlockedReason("GB", "banana")).toMatch(/not in a format/i);
  });

  it("reports no blockage when the number is usable", () => {
    expect(numberRouteBlockedReason("GB", "01026167")).toBeUndefined();
  });
});

describe("identifier-confirmed resolution", () => {
  const entity = (over: Partial<RegistryEntity>): RegistryEntity =>
    ({
      jurisdiction: "GB",
      registryNumber: "01026167",
      legalName: "BARCLAYS BANK PLC",
      status: "active",
      officers: [],
      sourceRegister: "Companies House",
      capturedAt: new Date(),
      ...over,
    }) as RegistryEntity;

  it("matches on the number and does not report the irrelevant name score", () => {
    // The register was queried BY NUMBER, so the query string is a number and
    // name overlap is near zero. Reporting that would show the strongest
    // possible match as a weak one (observed live: Barclays at 10/100).
    const res = resolveEntity({
      query: "01026167",
      jurisdiction: "GB",
      candidates: [entity({})],
      expectedRegistryNumber: "01026167",
    });
    expect(res.outcome).toBe("matched");
    expect(res.matchBasis).toBe("registry_number");
    expect(res.best?.score).toBe(100);
    expect(res.best?.reasons[0]).toMatch(/registry number 01026167/i);
    // A name-similarity line beside a confirmed identifier match reads as a
    // contradiction, so it must be stripped.
    expect(res.best?.reasons.some(r => /^Legal name /.test(r))).toBe(false);
  });

  it("picks the candidate holding the expected number, not the first returned", () => {
    const res = resolveEntity({
      query: "01026167",
      jurisdiction: "GB",
      candidates: [
        entity({ registryNumber: "09999999", legalName: "BARCLAYS SOMETHING ELSE LIMITED" }),
        entity({ registryNumber: "01026167", legalName: "BARCLAYS BANK PLC" }),
      ],
      expectedRegistryNumber: "01026167",
    });
    expect(res.best?.entity.registryNumber).toBe("01026167");
  });

  it("falls back to name scoring when the expected number is absent from the results", () => {
    // GLEIF and the register disagreeing is a real outcome, not a match.
    const res = resolveEntity({
      query: "Barclays Bank PLC",
      jurisdiction: "GB",
      candidates: [entity({ registryNumber: "09999999", legalName: "TOTALLY UNRELATED TRADING LIMITED" })],
      expectedRegistryNumber: "01026167",
    });
    expect(res.matchBasis).toBe("name_similarity");
    expect(res.outcome).not.toBe("matched");
  });

  it("labels an ordinary name match as such, so the two bases stay distinguishable", () => {
    const res = resolveEntity({
      query: "Barclays Bank PLC",
      jurisdiction: "GB",
      candidates: [entity({})],
    });
    expect(res.outcome).toBe("matched");
    expect(res.matchBasis).toBe("name_similarity");
  });
});
