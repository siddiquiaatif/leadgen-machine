import { describe, it, expect, vi, afterEach } from "vitest";
import {
  parseJsonp,
  isCredentialRejection,
  mapAbnStatus,
  mapAbrDetails,
  australiaAdapter,
} from "./australiaAdapter";

/**
 * The two behaviours worth guarding here are the ones that were only discovered
 * by calling the live service: the JSONP envelope, and the fact that the ABR
 * answers HTTP 200 when it REJECTS a credential. If either regresses, a rejected
 * key looks exactly like "this company does not exist" — the single worst lie
 * this tool could tell a user about a real prospect.
 */

const ORIGINAL_GUID = process.env.ABR_GUID;

afterEach(() => {
  vi.unstubAllGlobals();
  if (ORIGINAL_GUID === undefined) delete process.env.ABR_GUID;
  else process.env.ABR_GUID = ORIGINAL_GUID;
});

/** Wrap a payload the way the live endpoint does. */
function jsonp(payload: unknown, callback = "callback"): string {
  return `${callback}(${JSON.stringify(payload)})`;
}

function stubFetch(body: string, status = 200) {
  const fn = vi.fn(async () =>
    new Response(body, { status, headers: { "content-type": "text/javascript" } }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("parseJsonp", () => {
  it("unwraps the callback envelope the ABR actually returns", () => {
    expect(parseJsonp<{ Abn: string }>(jsonp({ Abn: "51824753556" }))?.Abn).toBe(
      "51824753556",
    );
  });

  it("tolerates a different callback name and surrounding whitespace", () => {
    expect(parseJsonp<{ ok: boolean }>(`  \n abrCallback({"ok":true}) \n `)?.ok).toBe(true);
  });

  it("still parses a bare JSON body, in case the wrapper ever disappears", () => {
    expect(parseJsonp<{ ok: boolean }>('{"ok":true}')?.ok).toBe(true);
  });

  it("returns undefined rather than throwing on unparseable input", () => {
    // A thrown SyntaxError here would surface to the user as a raw parse error.
    expect(parseJsonp("<html>maintenance</html>")).toBeUndefined();
    expect(parseJsonp("")).toBeUndefined();
    expect(parseJsonp("callback(not json)")).toBeUndefined();
  });
});

describe("isCredentialRejection", () => {
  it("recognises the verbatim message a bad GUID produced live", () => {
    expect(
      isCredentialRejection("The GUID entered is not recognised as a Registered Party"),
    ).toBe(true);
  });

  it("recognises authorisation wording variants", () => {
    expect(isCredentialRejection("Not authorised")).toBe(true);
    expect(isCredentialRejection("unauthorized request")).toBe(true);
  });

  it("does not treat an absent or data-related message as a credential problem", () => {
    expect(isCredentialRejection(undefined)).toBe(false);
    expect(isCredentialRejection("")).toBe(false);
    expect(isCredentialRejection("   ")).toBe(false);
    expect(isCredentialRejection("No matching names were found")).toBe(false);
  });
});

describe("mapAbnStatus", () => {
  it("maps an active ABN", () => {
    expect(mapAbnStatus("Active").status).toBe("active");
  });

  it("does NOT claim a cancelled ABN means the company is dissolved", () => {
    // Losing an ABN and ceasing to exist are different facts. Reporting
    // "dissolved" would be our inference, not the register's statement.
    const cancelled = mapAbnStatus("Cancelled");
    expect(cancelled.status).toBe("unknown");
    expect(cancelled.label).toMatch(/may still exist/i);
  });

  it("never invents a status for missing or unrecognised input", () => {
    expect(mapAbnStatus(undefined).status).toBe("unknown");
    expect(mapAbnStatus("").status).toBe("unknown");
    const odd = mapAbnStatus("SomeNewCode");
    expect(odd.status).toBe("unknown");
    // The register's verbatim wording is preserved so the user can judge it.
    expect(odd.label).toContain("SomeNewCode");
  });
});

describe("mapAbrDetails", () => {
  const details = {
    Abn: "51 824 753 556",
    AbnStatus: "Active",
    AbnStatusEffectiveFrom: "1999-11-01",
    Acn: "000000000",
    AddressDate: "2024-06-01",
    AddressPostcode: "2601",
    AddressState: "ACT",
    BusinessName: ["CSIRO", "Commonwealth Scientific", ""],
    EntityName: "COMMONWEALTH SCIENTIFIC AND INDUSTRIAL RESEARCH ORGANISATION",
    EntityTypeCode: "CGE",
    EntityTypeName: "Commonwealth Government Entity",
    Gst: "2000-07-01",
  };

  it("maps the core identity fields and strips ABN spacing", () => {
    const e = mapAbrDetails(details)!;
    expect(e.jurisdiction).toBe("AU");
    expect(e.registryNumber).toBe("51824753556");
    expect(e.status).toBe("active");
    expect(e.statusRaw).toContain("1999-11-01");
    expect(e.region).toBe("ACT");
    expect(e.postalCode).toBe("2601");
  });

  it("reports only the postcode and state the ABR publishes, never a street line", () => {
    // The ABR does not publish street addresses. Fabricating one would make an
    // unverifiable address look registry-sourced.
    expect(mapAbrDetails(details)!.registeredAddress).toBe("ACT 2601");
  });

  it("carries registered business names as alternates, excluding the legal name", () => {
    const names = mapAbrDetails(details)!.formerNames!.map(n => n.name);
    expect(names).toContain("CSIRO");
    expect(names).not.toContain(details.EntityName);
    expect(names).not.toContain("");
  });

  it("records GST registration as a filed trading signal", () => {
    expect(mapAbrDetails(details)!.vatNumber).toContain("2000-07-01");
  });

  it("returns no officers, because the ABR publishes none", () => {
    // ASIC sells director data; the ABR has none. An empty array is the honest
    // answer, and it must not later be filled from an unverified source.
    expect(mapAbrDetails(details)!.officers).toEqual([]);
  });

  it("refuses to build an entity without both an ABN and a legal name", () => {
    expect(mapAbrDetails({ ...details, Abn: "" })).toBeUndefined();
    expect(mapAbrDetails({ ...details, EntityName: "  " })).toBeUndefined();
  });
});

describe("australiaAdapter availability gate", () => {
  it("is unavailable with an explanation when no GUID is configured", () => {
    delete process.env.ABR_GUID;
    expect(australiaAdapter.isAvailable()).toBe(false);
    const reason = australiaAdapter.unavailableReason?.();
    expect(reason).toMatch(/ABR_GUID/);
    // The reason must tell the user how to fix it, not merely that it is broken.
    expect(reason).toMatch(/abr\.business\.gov\.au/);
  });

  it("treats a whitespace-only GUID as absent", () => {
    process.env.ABR_GUID = "   ";
    expect(australiaAdapter.isAvailable()).toBe(false);
  });

  it("becomes available once a GUID is present", () => {
    process.env.ABR_GUID = "test-guid";
    expect(australiaAdapter.isAvailable()).toBe(true);
    expect(australiaAdapter.unavailableReason?.()).toBeUndefined();
  });

  it("makes no network call at all when ungated", async () => {
    delete process.env.ABR_GUID;
    const fetchMock = stubFetch(jsonp({}));
    await expect(australiaAdapter.search("Telstra", { limit: 5 })).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("australiaAdapter.search", () => {
  it("routes an 11-digit ABN straight to the detail endpoint", async () => {
    process.env.ABR_GUID = "test-guid";
    const fetchMock = stubFetch(
      jsonp({ Abn: "51824753556", AbnStatus: "Active", EntityName: "CSIRO" }),
    );

    const out = await australiaAdapter.search("51 824 753 556", { limit: 5 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("AbnDetails.aspx");
    expect(out).toHaveLength(1);
    expect(out[0].registryNumber).toBe("51824753556");
  });

  it("surfaces a rejected GUID as a credential error even though HTTP is 200", async () => {
    process.env.ABR_GUID = "bad-guid";
    // This is the exact live failure: status 200, empty-looking payload, and a
    // Message explaining the credential was refused.
    stubFetch(
      jsonp({ Message: "The GUID entered is not recognised as a Registered Party" }),
      200,
    );

    await expect(australiaAdapter.search("Telstra", { limit: 5 })).rejects.toThrow(
      /rejected the registered GUID/i,
    );
  });

  it("reports an unparseable body instead of leaking a JSON parse error", async () => {
    process.env.ABR_GUID = "test-guid";
    stubFetch("<html>Service unavailable</html>", 200);
    await expect(australiaAdapter.search("Telstra", { limit: 5 })).rejects.toThrow(
      /could not be parsed as JSON/i,
    );
  });

  it("still raises genuine HTTP failures", async () => {
    process.env.ABR_GUID = "test-guid";
    stubFetch("", 503);
    await expect(australiaAdapter.search("Telstra", { limit: 5 })).rejects.toThrow(
      /HTTP 503/,
    );
  });

  it("prefers current, active, higher-scoring matches and de-duplicates ABNs", async () => {
    process.env.ABR_GUID = "test-guid";
    // One ABN appears twice (once per name type) and must be resolved once.
    const names = {
      Names: [
        { Abn: "11111111111", IsCurrent: false, AbnStatus: "Cancelled", Score: 95 },
        { Abn: "22222222222", IsCurrent: true, AbnStatus: "Active", Score: 60 },
        { Abn: "22222222222", IsCurrent: true, AbnStatus: "Active", Score: 55 },
      ],
    };

    let call = 0;
    const fetchMock = vi.fn(async (url: string) => {
      call += 1;
      if (call === 1) return new Response(jsonp(names), { status: 200 });
      const abn = new URL(String(url)).searchParams.get("abn")!;
      return new Response(
        jsonp({ Abn: abn, AbnStatus: "Active", EntityName: `Company ${abn}` }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await australiaAdapter.search("Acme", { limit: 10 });

    // 1 name search + 2 unique detail lookups.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(out.map(e => e.registryNumber)).toEqual(["22222222222", "11111111111"]);
  });

  it("caps detail resolutions so a 100-row name search cannot fan out", async () => {
    process.env.ABR_GUID = "test-guid";
    const many = {
      Names: Array.from({ length: 40 }, (_, i) => ({
        Abn: String(10000000000 + i),
        IsCurrent: true,
        AbnStatus: "Active",
        Score: 50,
      })),
    };

    let call = 0;
    const fetchMock = vi.fn(async (url: string) => {
      call += 1;
      if (call === 1) return new Response(jsonp(many), { status: 200 });
      const abn = new URL(String(url)).searchParams.get("abn")!;
      return new Response(
        jsonp({ Abn: abn, AbnStatus: "Active", EntityName: `Company ${abn}` }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await australiaAdapter.search("Acme", { limit: 25 });

    // Hard cap of 5 detail calls regardless of the requested limit.
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(out).toHaveLength(5);
  });

  it("returns nothing for an empty query without calling the service", async () => {
    process.env.ABR_GUID = "test-guid";
    const fetchMock = stubFetch(jsonp({}));
    await expect(australiaAdapter.search("   ", { limit: 5 })).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
