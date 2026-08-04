import { describe, it, expect, vi, afterEach } from "vitest";
import { mapNzEntity, mapNzRoles, newZealandAdapter } from "./newZealandAdapter";
import { requireProvenance } from "./provenance";

/**
 * New Zealand carries the strictest licence in the programme: the NZBN Bulk Data
 * Access Agreement forbids using this data for marketing or building mailing
 * lists. So the tests here are as much about the compliance gate as the parsing —
 * a regression that let NZ records into a prospect list would be a licence
 * breach, not merely a bug.
 */

const ORIGINAL_KEY = process.env.NZBN_API_KEY;

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_KEY === undefined) delete process.env.NZBN_API_KEY;
  else process.env.NZBN_API_KEY = ORIGINAL_KEY;
});

function stubJson(payload: unknown, status = 200) {
  const fn = vi.fn(async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

const NOW = new Date("2026-08-04T00:00:00Z");

const entity = {
  nzbn: "9429030000000",
  entityName: "XERO LIMITED",
  entityStatusCode: "REGISTERED",
  entityStatusDescription: "Registered",
  entityTypeDescription: "NZ Limited Company",
  registrationDate: "2006-02-15",
  lastUpdatedDate: "2026-07-01T09:30:00.000Z",
  gstNumbers: [
    { gstNumber: "OLD123", startDate: "2006-03-01", endDate: "2010-01-01" },
    { gstNumber: "104000000", startDate: "2010-01-02", endDate: null },
  ],
  addresses: {
    addressList: [
      {
        addressType: "POSTALADDRESS",
        address1: "PO Box 1234",
        address3: "Wellington",
        postCode: "6011",
      },
      {
        addressType: "PHYSICALADDRESS",
        address1: "Level 2",
        address2: "19 Victoria Street",
        address3: "Wellington",
        address4: "Wellington Region",
        postCode: "6011",
      },
      {
        addressType: "PHYSICALADDRESS",
        address1: "Old Premises",
        address3: "Auckland",
        endDate: "2015-01-01",
      },
    ],
  },
  tradingNames: [
    { name: "Xero", startDate: "2006-02-15", endDate: null },
    { name: "XERO LIMITED", startDate: "2006-02-15", endDate: null },
  ],
  industryClassifications: [
    {
      classificationCode: "M700010",
      classificationDescription: "Computer software development",
      classificationSystemCode: "ANZSIC",
    },
  ],
  roles: [
    {
      roleType: "Director",
      roleStatus: "ACTIVE",
      startDate: "2010-01-01",
      endDate: null,
      rolePerson: { firstName: "Jane", lastName: "Smith" },
    },
    {
      roleType: "Director",
      roleStatus: "CEASED",
      startDate: "2008-01-01",
      endDate: "2012-06-30",
      rolePerson: { fullName: "John Doe" },
    },
  ],
};

describe("NZ compliance posture", () => {
  it("is recorded as prohibited for marketing in provenance", () => {
    // If this ever flips, NZ leads could legally enter an outreach list.
    expect(requireProvenance("NZ").marketingStatus).toBe("prohibited");
  });
});

describe("mapNzEntity", () => {
  it("maps the core identity fields", () => {
    const e = mapNzEntity(entity, NOW)!;
    expect(e.jurisdiction).toBe("NZ");
    expect(e.registryNumber).toBe("9429030000000");
    expect(e.legalName).toBe("XERO LIMITED");
    expect(e.status).toBe("active");
    expect(e.statusRaw).toBe("Registered");
    expect(e.incorporationDate).toBe("2006-02-15");
    expect(e.sizeCategory).toBe("NZ Limited Company");
    expect(e.sourceAsOf).toBe("2026-07-01");
  });

  it("prefers the current physical address over the postal one", () => {
    // Where a business actually operates is a better trading signal than a PO box.
    const e = mapNzEntity(entity, NOW)!;
    expect(e.registeredAddress).toContain("19 Victoria Street");
    expect(e.registeredAddress).not.toContain("PO Box");
    expect(e.region).toBe("Wellington");
  });

  it("ignores an address whose end date has passed", () => {
    expect(mapNzEntity(entity, NOW)!.registeredAddress).not.toContain("Old Premises");
  });

  it("uses only the live GST registration", () => {
    const e = mapNzEntity(entity, NOW)!;
    expect(e.vatNumber).toBe("104000000");
  });

  it("keeps trading names as alternates but never duplicates the legal name", () => {
    const names = mapNzEntity(entity, NOW)!.formerNames!.map(n => n.name);
    expect(names).toContain("Xero");
    expect(names).not.toContain("XERO LIMITED");
  });

  it("carries the ANZSIC classification with its description", () => {
    expect(mapNzEntity(entity, NOW)!.activityCodes).toEqual([
      "ANZSIC M700010 — Computer software development",
    ]);
  });

  it("maps insolvency states to liquidation rather than dissolved", () => {
    // "In liquidation" means the company still exists but is being wound up.
    for (const code of [
      "IN LIQUIDATION",
      "IN RECEIVERSHIP",
      "IN STATUTORY MANAGEMENT",
      "IN VOLUNTARY ADMINISTRATION",
    ]) {
      expect(mapNzEntity({ ...entity, entityStatusCode: code }, NOW)!.status).toBe(
        "liquidation",
      );
    }
    expect(mapNzEntity({ ...entity, entityStatusCode: "REMOVED" }, NOW)!.status).toBe(
      "dissolved",
    );
  });

  it("never invents a status for an unrecognised code, and keeps the wording", () => {
    const e = mapNzEntity(
      { ...entity, entityStatusCode: "SOMETHING_NEW", entityStatusDescription: "Brand new" },
      NOW,
    )!;
    expect(e.status).toBe("unknown");
    expect(e.statusRaw).toBe("Brand new");
  });

  it("falls back to matching on the status description when the code is unknown", () => {
    const e = mapNzEntity(
      { ...entity, entityStatusCode: "ZZZ", entityStatusDescription: "Dissolved" },
      NOW,
    )!;
    expect(e.status).toBe("dissolved");
  });

  it("marks a privacy-protected record as suppressed with a reason", () => {
    // Suppression must be explicit so a protected record cannot silently become
    // a prospect even if the jurisdiction gate were loosened.
    const e = mapNzEntity({ ...entity, privacyProtected: true }, NOW)!;
    expect(e.suppressed).toBe(true);
    expect(e.suppressionReason).toMatch(/must not be used for marketing/i);

    const f = mapNzEntity({ ...entity, suppressedFlag: true }, NOW)!;
    expect(f.suppressed).toBe(true);
  });

  it("leaves suppression unset for an ordinary record", () => {
    const e = mapNzEntity(entity, NOW)!;
    expect(e.suppressed).toBeUndefined();
    expect(e.suppressionReason).toBeUndefined();
  });

  it("declares that resignations are published, so absence means still serving", () => {
    expect(mapNzEntity(entity, NOW)!.officerCurrency).toBe("resignations_published");
  });

  it("refuses to build an entity without both an NZBN and a name", () => {
    expect(mapNzEntity({ ...entity, nzbn: "" }, NOW)).toBeUndefined();
    expect(mapNzEntity({ ...entity, entityName: "  " }, NOW)).toBeUndefined();
  });
});

describe("mapNzRoles", () => {
  it("builds names from parts or the supplied full name", () => {
    const roles = mapNzRoles(entity.roles, NOW);
    expect(roles.map(r => r.name)).toEqual(["Jane Smith", "John Doe"]);
  });

  it("marks a ceased or lapsed role as not current", () => {
    const roles = mapNzRoles(entity.roles, NOW);
    expect(roles[0].isCurrent).toBe(true);
    expect(roles[1].isCurrent).toBe(false);
    expect(roles[1].resignedOn).toBe("2012-06-30");
  });

  it("treats a future end date as still current", () => {
    const roles = mapNzRoles(
      [
        {
          roleType: "Director",
          roleStatus: "ACTIVE",
          endDate: "2030-01-01",
          rolePerson: { fullName: "Future Person" },
        },
      ],
      NOW,
    );
    expect(roles[0].isCurrent).toBe(true);
  });

  it("drops a role with no usable person name instead of emitting a blank", () => {
    expect(mapNzRoles([{ roleType: "Director", rolePerson: {} }], NOW)).toEqual([]);
    expect(mapNzRoles([], NOW)).toEqual([]);
  });
});

describe("newZealandAdapter availability gate", () => {
  it("is unavailable with a pointer to the portal when no key is set", () => {
    delete process.env.NZBN_API_KEY;
    expect(newZealandAdapter.isAvailable()).toBe(false);
    const reason = newZealandAdapter.unavailableReason?.();
    expect(reason).toMatch(/NZBN_API_KEY/);
    expect(reason).toMatch(/portal\.api\.business\.govt\.nz/);
  });

  it("treats a whitespace-only key as absent and makes no call", async () => {
    process.env.NZBN_API_KEY = "   ";
    expect(newZealandAdapter.isAvailable()).toBe(false);
    const fetchMock = stubJson({});
    await expect(newZealandAdapter.search("Xero", { limit: 5 })).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("newZealandAdapter.search", () => {
  it("sends the subscription key as the gateway header", async () => {
    process.env.NZBN_API_KEY = "test-key";
    const fetchMock = stubJson(entity);

    await newZealandAdapter.search("9429030000000", { limit: 5 });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["Ocp-Apim-Subscription-Key"]).toBe(
      "test-key",
    );
  });

  it("routes a 13-digit NZBN straight to the detail endpoint", async () => {
    process.env.NZBN_API_KEY = "test-key";
    const fetchMock = stubJson(entity);

    const out = await newZealandAdapter.search("9429 030 000 000".replace(/\s/g, ""), {
      limit: 5,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/entities/9429030000000");
    expect(out).toHaveLength(1);
  });

  it("resolves a name search through the summary list then per-entity details", async () => {
    process.env.NZBN_API_KEY = "test-key";
    let call = 0;
    const fetchMock = vi.fn(async (url: string) => {
      call += 1;
      if (call === 1) {
        return new Response(
          JSON.stringify({ items: [{ nzbn: "9429030000000" }, { nzbn: "9429030000001" }] }),
          { status: 200 },
        );
      }
      const nzbn = String(url).split("/").pop()!;
      return new Response(JSON.stringify({ ...entity, nzbn }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await newZealandAdapter.search("Xero", { limit: 10 });

    expect(String(fetchMock.mock.calls[0][0])).toContain("search-term=Xero");
    expect(out.map(e => e.registryNumber)).toEqual(["9429030000000", "9429030000001"]);
  });

  it("caps detail calls so the gateway is not burst into a 429", async () => {
    process.env.NZBN_API_KEY = "test-key";
    let call = 0;
    const fetchMock = vi.fn(async (url: string) => {
      call += 1;
      if (call === 1) {
        return new Response(
          JSON.stringify({
            items: Array.from({ length: 20 }, (_, i) => ({
              nzbn: String(9429030000000 + i),
            })),
          }),
          { status: 200 },
        );
      }
      const nzbn = String(url).split("/").pop()!;
      return new Response(JSON.stringify({ ...entity, nzbn }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await newZealandAdapter.search("Limited", { limit: 25 });

    // 1 search + at most 5 detail calls.
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(out).toHaveLength(5);
  });

  it("reports a rejected key rather than an empty result", async () => {
    process.env.NZBN_API_KEY = "bad-key";
    stubJson(
      { statusCode: 401, message: "Access denied due to missing subscription key" },
      401,
    );
    await expect(newZealandAdapter.search("Xero", { limit: 5 })).rejects.toThrow(
      /NZBN_API_KEY/,
    );
  });

  it("treats a 404 on an exact NZBN as a genuine absence", async () => {
    // Unlike the NTA, this gateway fails honestly, so 404 really means not found.
    process.env.NZBN_API_KEY = "test-key";
    stubJson({}, 404);
    await expect(newZealandAdapter.search("9429030000000", { limit: 5 })).resolves.toEqual(
      [],
    );
  });

  it("surfaces rate limiting distinctly", async () => {
    process.env.NZBN_API_KEY = "test-key";
    stubJson({}, 429);
    await expect(newZealandAdapter.search("Xero", { limit: 5 })).rejects.toThrow(
      /rate limit/i,
    );
  });

  it("returns nothing for an empty query without calling the gateway", async () => {
    process.env.NZBN_API_KEY = "test-key";
    const fetchMock = stubJson(entity);
    await expect(newZealandAdapter.search("  ", { limit: 5 })).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
