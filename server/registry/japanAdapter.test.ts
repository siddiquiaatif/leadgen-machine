import { describe, it, expect, vi, afterEach } from "vitest";
import { mapNtaCorporation, japanAdapter } from "./japanAdapter";

/**
 * The NTA's dangerous behaviour is answering HTTP 404 with an HTML body when the
 * application ID is missing. A naive adapter reads that as "company not found".
 * These tests pin the distinction, plus the two other silent-corruption risks:
 * the CSV response when `type=12` is omitted, and the fact that the API returns
 * one row per historical revision (so an old trade name can win).
 */

const ORIGINAL_ID = process.env.NTA_APP_ID;

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_ID === undefined) delete process.env.NTA_APP_ID;
  else process.env.NTA_APP_ID = ORIGINAL_ID;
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

function stubRaw(body: string, status = 200) {
  const fn = vi.fn(async () => new Response(body, { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

const toyota = {
  corporateNumber: "1180301018771",
  name: "トヨタ自動車株式会社",
  enName: "TOYOTA MOTOR CORPORATION",
  furigana: "トヨタジドウシャ",
  kind: "301",
  prefectureName: "愛知県",
  cityName: "豊田市",
  streetNumber: "トヨタ町1番地",
  enPrefectureName: "Aichi",
  enCityName: "Toyota-shi",
  postCode: "4718571",
  assignmentDate: "2015-10-05",
  updateDate: "2024-04-01",
  process: "11",
  latest: "1",
};

describe("mapNtaCorporation", () => {
  it("prefers the filed English name but keeps the Japanese one discoverable", () => {
    const e = mapNtaCorporation(toyota)!;
    expect(e.legalName).toBe("TOYOTA MOTOR CORPORATION");
    // A CSV from a Japanese source will carry the Japanese name, so dropping it
    // would break matching for exactly the users who need this register.
    const alts = e.formerNames!.map(n => n.name);
    expect(alts).toContain("トヨタ自動車株式会社");
    expect(alts).toContain("トヨタジドウシャ");
  });

  it("falls back to the Japanese name rather than romanising it ourselves", () => {
    const e = mapNtaCorporation({ ...toyota, enName: "" })!;
    expect(e.legalName).toBe("トヨタ自動車株式会社");
    // No English name was filed, so no alternate should be invented.
    expect(e.formerNames?.map(n => n.name)).not.toContain("TOYOTA MOTOR CORPORATION");
  });

  it("maps identity, type and address fields", () => {
    const e = mapNtaCorporation(toyota)!;
    expect(e.jurisdiction).toBe("JP");
    expect(e.registryNumber).toBe("1180301018771");
    expect(e.status).toBe("active");
    expect(e.sizeCategory).toMatch(/Kabushiki-kaisha/);
    expect(e.registeredAddress).toBe("Toyota-shi, Aichi");
    expect(e.postalCode).toBe("4718571");
    expect(e.incorporationDate).toBe("2015-10-05");
    expect(e.sourceAsOf).toBe("2024-04-01");
  });

  it("describes the latest change in the status line when the record is live", () => {
    expect(mapNtaCorporation(toyota)!.statusRaw).toMatch(/Trade name or address changed/);
  });

  it("distinguishes a merger from a liquidation, and names the successor", () => {
    // "Merged into another company" and "liquidated" are both closures, but only
    // one means the business is gone. Collapsing them would mislead the user.
    const merged = mapNtaCorporation({
      ...toyota,
      closeDate: "2020-04-01",
      closeCause: "11",
      successorCorporateNumber: "9999999999999",
    })!;
    expect(merged.status).toBe("dissolved");
    expect(merged.statusRaw).toMatch(/merged into another company/i);
    expect(merged.statusRaw).toContain("9999999999999");
    expect(merged.dissolutionDate).toBe("2020-04-01");

    const liquidated = mapNtaCorporation({
      ...toyota,
      closeDate: "2020-04-01",
      closeCause: "01",
    })!;
    expect(liquidated.statusRaw).toMatch(/liquidation completed/i);
  });

  it("still reports a closure when the cause code is unrecognised", () => {
    const e = mapNtaCorporation({ ...toyota, closeDate: "2021-01-01", closeCause: "77" })!;
    expect(e.status).toBe("dissolved");
    expect(e.statusRaw).toMatch(/closed/i);
  });

  it("returns no officers, because the NTA publishes none", () => {
    // Director data lives with the Legal Affairs Bureau, not the NTA.
    expect(mapNtaCorporation(toyota)!.officers).toEqual([]);
  });

  it("refuses to build an entity without both a number and a name", () => {
    expect(mapNtaCorporation({ ...toyota, corporateNumber: "" })).toBeUndefined();
    expect(mapNtaCorporation({ ...toyota, name: "", enName: "" })).toBeUndefined();
  });
});

describe("japanAdapter availability gate", () => {
  it("is unavailable with an honest explanation and the real lead time", () => {
    delete process.env.NTA_APP_ID;
    expect(japanAdapter.isAvailable()).toBe(false);
    const reason = japanAdapter.unavailableReason?.();
    expect(reason).toMatch(/NTA_APP_ID/);
    // The weeks-long issuance delay is the single most useful fact here.
    expect(reason).toMatch(/2 weeks/i);
  });

  it("treats a whitespace-only application ID as absent", () => {
    process.env.NTA_APP_ID = "  ";
    expect(japanAdapter.isAvailable()).toBe(false);
  });

  it("makes no network call when ungated", async () => {
    delete process.env.NTA_APP_ID;
    const fetchMock = stubJson({});
    await expect(japanAdapter.search("Toyota", { limit: 5 })).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("japanAdapter.search", () => {
  it("routes a 13-digit corporate number to /num with type=12", async () => {
    process.env.NTA_APP_ID = "app-id";
    const fetchMock = stubJson({ corporations: [toyota] });

    const out = await japanAdapter.search("1180301018771", { limit: 5 });

    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/num?");
    // Without type=12 the service returns CSV, which is a silent breakage.
    expect(url).toContain("type=12");
    expect(out).toHaveLength(1);
  });

  it("routes a name to /name and tolerates hyphenated numbers", async () => {
    process.env.NTA_APP_ID = "app-id";
    const fetchMock = stubJson({ corporations: [toyota] });
    await japanAdapter.search("Toyota Motor", { limit: 5 });
    expect(String(fetchMock.mock.calls[0][0])).toContain("/name?");

    vi.unstubAllGlobals();
    const fetchMock2 = stubJson({ corporations: [toyota] });
    await japanAdapter.search("1180-3010-18771", { limit: 5 });
    expect(String(fetchMock2.mock.calls[0][0])).toContain("/num?");
  });

  it("reports a 404 as a credential problem, NEVER as an absent company", async () => {
    process.env.NTA_APP_ID = "app-id";
    // Exactly the live behaviour: 404 with an HTML body.
    stubRaw("<html><body>Not Found</body></html>", 404);

    const err = await japanAdapter.search("Toyota", { limit: 5 }).catch(e => e as Error);

    expect(err).toBeInstanceOf(Error);
    expect(err.message).toMatch(/NTA_APP_ID/);
    expect(err.message).toMatch(/not that the company is absent/i);
  });

  it("rejects a CSV body instead of treating it as an empty result", async () => {
    process.env.NTA_APP_ID = "app-id";
    stubRaw("1,1180301018771,トヨタ自動車株式会社\n", 200);
    await expect(japanAdapter.search("Toyota", { limit: 5 })).rejects.toThrow(/type=12/);
  });

  it("surfaces 403 and 429 with distinguishable messages", async () => {
    process.env.NTA_APP_ID = "app-id";
    stubRaw("", 403);
    await expect(japanAdapter.search("Toyota", { limit: 5 })).rejects.toThrow(
      /rejected the application ID/i,
    );

    vi.unstubAllGlobals();
    stubRaw("", 429);
    await expect(japanAdapter.search("Toyota", { limit: 5 })).rejects.toThrow(
      /rate limit/i,
    );
  });

  it("keeps only the latest revision, so a superseded name cannot win", async () => {
    process.env.NTA_APP_ID = "app-id";
    stubJson({
      corporations: [
        { ...toyota, enName: "OLD TRADING NAME", latest: "0", updateDate: "2016-01-01" },
        { ...toyota, latest: "1" },
      ],
    });

    const out = await japanAdapter.search("Toyota", { limit: 5 });

    expect(out).toHaveLength(1);
    expect(out[0].legalName).toBe("TOYOTA MOTOR CORPORATION");
  });

  it("falls back to all rows when no revision carries the latest flag", async () => {
    process.env.NTA_APP_ID = "app-id";
    stubJson({ corporations: [{ ...toyota, latest: undefined }] });
    // Returning nothing here would hide a real company over a missing flag.
    await expect(japanAdapter.search("Toyota", { limit: 5 })).resolves.toHaveLength(1);
  });

  it("accepts a single object as well as an array of corporations", async () => {
    process.env.NTA_APP_ID = "app-id";
    stubJson({ corporations: toyota });
    await expect(japanAdapter.search("Toyota", { limit: 5 })).resolves.toHaveLength(1);
  });

  it("returns an empty list when the register genuinely has no match", async () => {
    process.env.NTA_APP_ID = "app-id";
    stubJson({ count: "0" });
    await expect(japanAdapter.search("Nonexistent", { limit: 5 })).resolves.toEqual([]);
  });

  it("de-duplicates repeated corporate numbers and honours the limit", async () => {
    process.env.NTA_APP_ID = "app-id";
    stubJson({
      corporations: [
        { ...toyota, latest: "1" },
        { ...toyota, latest: "1" },
        { ...toyota, corporateNumber: "2222222222222", latest: "1" },
      ],
    });

    const out = await japanAdapter.search("Toyota", { limit: 1 });
    expect(out).toHaveLength(1);
  });
});
