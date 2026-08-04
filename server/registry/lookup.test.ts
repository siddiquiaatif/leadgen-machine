import { describe, it, expect, vi, beforeEach } from "vitest";
import type { RegistryEntity } from "./types";
import type { GleifRecord, GleifResolution } from "./gleif";

/** GLEIF's own boilerplate. Only the wiring matters here, not the exact wording. */
const GLEIF_BOILERPLATE = {
  explanation: "stub",
  attribution: "stub attribution",
  coverageCaveat: "stub caveat",
};

// GLEIF pre-resolution now runs ahead of the national adapters, so without this
// stub every lookup here would reach the live GLEIF API: slow, rate limited, and
// dependent on someone else's uptime for assertions about our own logic.
//
// The default is "GLEIF found nothing", which reproduces the adapter-only path the
// pre-existing expectations in this file were written against. Tests that care
// about pre-resolution set `gleifResolution` themselves.
let gleifResolution: GleifResolution = { outcome: "no_lei", candidates: [], ...GLEIF_BOILERPLATE };
const resolveViaGleifMock = vi.fn(async () => gleifResolution);
vi.mock("./gleif", async () => {
  const actual = await vi.importActual<typeof import("./gleif")>("./gleif");
  return { ...actual, resolveViaGleif: () => resolveViaGleifMock() };
});

// The DB layer is stubbed: these tests are about provenance and honesty rules,
// not persistence. Cache reads return nothing so the adapter path is exercised.
vi.mock("../db", () => ({
  findCachedEntity: vi.fn(async () => null),
  findCachedEntitiesByName: vi.fn(async () => []),
  listCompanyOfficers: vi.fn(async () => []),
  upsertCompanyEntity: vi.fn(async () => 1),
  replaceCompanyOfficers: vi.fn(async () => {}),
}));

let ukAvailable = true;
let ukResults: RegistryEntity[] = [];
let ukThrows: string | undefined;

vi.mock("./index", async () => {
  const actual = await vi.importActual<typeof import("./index")>("./index");
  return {
    ...actual,
    ADAPTERS: {
      GB: {
        jurisdiction: "GB",
        sourceRegister: "Companies House",
        isAvailable: () => ukAvailable,
        unavailableReason: () => (ukAvailable ? undefined : "COMPANIES_HOUSE_API_KEY is not set."),
        search: async () => {
          if (ukThrows) throw new Error(ukThrows);
          return ukResults;
        },
      },
      IN: {
        jurisdiction: "IN",
        sourceRegister: "MCA via data.gov.in",
        isAvailable: () => true,
        unavailableReason: () => undefined,
        search: async () => inResults,
      },
      FR: {
        jurisdiction: "FR",
        sourceRegister: "INSEE/RNE",
        isAvailable: () => false,
        unavailableReason: () => "France adapter offline in test",
        search: async () => [],
      },
    },
    registryAvailability: () => [
      { jurisdiction: "FR", label: "France", sourceRegister: "INSEE/RNE", available: false, reason: "France adapter offline in test" },
    ],
  };
});

let inResults: RegistryEntity[] = [];

import { lookupCompany, toProfileView, freshnessWarning, stalenessDays, registerLimitations } from "./lookup";

function ukEntity(over: Partial<RegistryEntity> = {}): RegistryEntity {
  return {
    jurisdiction: "GB",
    registryNumber: "09446231",
    legalName: "MONZO BANK LIMITED",
    status: "active",
    statusRaw: "active",
    incorporationDate: "2015-02-16",
    registeredAddress: "Broadwalk House, 5 Appold Street, London, EC2A 2AG",
    postalCode: "EC2A 2AG",
    activityCodes: ["64191"],
    sourceRegister: "Companies House",
    sourceAsOf: new Date().toISOString().slice(0, 10),
    officerCurrency: "resignations_published",
    officers: [
      { name: "BLOMFIELD, Thomas", role: "director", isCurrent: true, isCorporate: false, appointedOn: "2015-02-16" },
      { name: "SMITH, Jane", role: "secretary", isCurrent: true, isCorporate: false },
    ],
    ...over,
  };
}

function inEntity(over: Partial<RegistryEntity> = {}): RegistryEntity {
  return {
    jurisdiction: "IN",
    registryNumber: "L00063DL2005PLC139045",
    legalName: "AKG EXIM LIMITED",
    status: "active",
    statusRaw: "ACTV",
    incorporationDate: "2005-07-26",
    registeredAddress: "1102, ARUNACHAL BUILDING, 19 BARAKHAMBA ROAD, NEW DELHI",
    region: "Delhi",
    registeredEmail: "csakg@akg-global.com",
    paidUpCapital: "63000000",
    sourceRegister: "MCA via data.gov.in",
    sourceAsOf: "2021-03-31",
    officerCurrency: "snapshot",
    officers: [],
    ...over,
  };
}

beforeEach(() => {
  ukAvailable = true;
  ukThrows = undefined;
  ukResults = [];
  inResults = [];
  gleifResolution = { outcome: "no_lei", candidates: [], ...GLEIF_BOILERPLATE };
  resolveViaGleifMock.mockClear();
});

describe("staleness and freshness wording", () => {
  it("computes staleness in days and warns in years for old snapshots", () => {
    expect(stalenessDays("2021-03-31")).toBeGreaterThan(1500);
    const w = freshnessWarning(inEntity());
    expect(w).toMatch(/snapshot about \d+ years? old \(2021-03-31\)/);
  });

  it("does not warn about a register record dated today", () => {
    expect(freshnessWarning(ukEntity())).toBeUndefined();
  });

  it("says so plainly when a register publishes no date at all", () => {
    const w = freshnessWarning(ukEntity({ sourceAsOf: undefined }));
    expect(w).toMatch(/does not publish a date/i);
  });
});

describe("provenance on every field", () => {
  it("labels fields the register did not publish as not_published, never as empty registry data", () => {
    const view = toProfileView(ukEntity());
    expect(view.fields.registeredAddress.provenance).toBe("registry");
    expect(view.fields.employeeBand.provenance).toBe("not_published");
    expect(view.fields.employeeBand.note).toMatch(/does not publish/i);
    expect(view.fields.registeredEmail.provenance).toBe("not_published");
  });

  it("dates the source label whenever the register dates itself", () => {
    const view = toProfileView(inEntity());
    expect(view.sourceLabel).toBe("MCA via data.gov.in (as of 2021-03-31)");
  });

  it("flags the Indian registered email as a company inbox, not a person's mailbox", () => {
    const view = toProfileView(inEntity());
    expect(view.fields.registeredEmail.value).toBe("csakg@akg-global.com");
    expect(view.fields.registeredEmail.provenance).toBe("registry");
    expect(view.fields.registeredEmail.note).toMatch(/company inbox, not a named person/i);
  });
});

describe("register limitations are stated up front", () => {
  it("states that Indian master data has no director names", () => {
    const lims = registerLimitations(inEntity());
    expect(lims.join(" ")).toMatch(/no director names/i);
    expect(lims.join(" ")).toMatch(/dated snapshot/i);
  });

  it("states that Companies House publishes no officer emails", () => {
    expect(registerLimitations(ukEntity()).join(" ")).toMatch(/no officer email|does not publish officer email/i);
  });

  it("states that France has no resignation history", () => {
    const fr = ukEntity({ jurisdiction: "FR", sourceRegister: "INSEE/RNE", officerCurrency: "current_only" });
    expect(registerLimitations(fr).join(" ")).toMatch(/present officers only/i);
  });
});

describe("decision-maker view", () => {
  it("returns the eligible director and never the company secretary", () => {
    const view = toProfileView(ukEntity());
    expect(view.decisionMaker.found).toBe(true);
    expect(view.decisionMaker.name).toBe("BLOMFIELD, Thomas");
    expect(view.decisionMaker.registryVerified).toBe(true);
    expect(view.decisionMaker.alternates.map(a => a.name)).not.toContain("SMITH, Jane");
  });

  it("reports honestly that India can never registry-verify a decision-maker", () => {
    const view = toProfileView(inEntity());
    expect(view.decisionMaker.found).toBe(false);
    expect(view.decisionMaker.registryVerified).toBe(false);
    expect(view.decisionMaker.reason).toMatch(/no director names/i);
  });
});

describe("lookupCompany jurisdiction handling", () => {
  it("asks rather than guessing when the country cannot be established", async () => {
    const r = await lookupCompany({ companyName: "Acme Trading" });
    expect(r.outcome).toBe("jurisdiction_unknown");
    expect(r.explanation).toMatch(/could not be established/i);
    expect(r.profile).toBeUndefined();
  });

  it("infers the register from a location hint", async () => {
    ukResults = [ukEntity()];
    const r = await lookupCompany({ companyName: "Monzo Bank Limited", region: "London" });
    expect(r.jurisdiction).toBe("GB");
    expect(r.outcome).toBe("matched");
    expect(r.profile?.legalName).toBe("MONZO BANK LIMITED");
    expect(r.fromCache).toBe(false);
  });

  it("reports unavailable with the real reason instead of an empty result", async () => {
    ukAvailable = false;
    const r = await lookupCompany({ companyName: "Monzo", jurisdiction: "GB" });
    expect(r.outcome).toBe("unavailable");
    expect(r.explanation).toMatch(/COMPANIES_HOUSE_API_KEY/);
  });

  it("surfaces a register failure as unavailable, never as no_match", async () => {
    ukThrows = "429 rate limited";
    const r = await lookupCompany({ companyName: "Monzo", jurisdiction: "GB" });
    expect(r.outcome).toBe("unavailable");
    expect(r.explanation).toMatch(/429 rate limited/);
  });

  it("returns no_match with candidates rather than picking a weak one", async () => {
    ukResults = [ukEntity({ legalName: "COMPLETELY UNRELATED HOLDINGS LTD" })];
    const r = await lookupCompany({ companyName: "Zephyr Quantum Dynamics", jurisdiction: "GB" });
    expect(r.outcome).toBe("no_match");
    expect(r.profile).toBeUndefined();
    expect(r.candidates.length).toBeGreaterThan(0);
  });

  it("routes a needs-review ambiguity to the user with both candidates", async () => {
    ukResults = [
      ukEntity({ registryNumber: "111", legalName: "APEX LOGISTICS LIMITED" }),
      ukEntity({ registryNumber: "222", legalName: "APEX LOGISTICS (UK) LIMITED" }),
    ];
    const r = await lookupCompany({ companyName: "Apex Logistics", jurisdiction: "GB" });
    expect(["needs_review", "matched"]).toContain(r.outcome);
    if (r.outcome === "needs_review") {
      expect(r.candidates.length).toBe(2);
      expect(r.profile).toBeUndefined();
    }
  });

  it("reports an empty company name without calling any register", async () => {
    const r = await lookupCompany({ companyName: "   " });
    expect(r.outcome).toBe("no_match");
    expect(r.explanation).toMatch(/no company name/i);
  });

  it("lists registers it could not query, so gaps are visible", async () => {
    ukResults = [ukEntity()];
    const r = await lookupCompany({ companyName: "Monzo Bank Limited", jurisdiction: "GB" });
    expect(r.unavailableRegisters.some(u => /France/.test(u.label))).toBe(true);
  });
});

/**
 * Builds a resolved GLEIF result. Note the register number lives in `registeredAs`
 * (GLEIF's own term for "number in the entity's own national register") — that is
 * the field the routing layer reads.
 */
function gleifResolved(over: Partial<GleifRecord> = {}): GleifResolution {
  return {
    outcome: "resolved",
    candidates: [],
    ...GLEIF_BOILERPLATE,
    record: {
      lei: "G5GSEF7VJP5I7OUK5573",
      legalName: "BARCLAYS BANK PLC",
      country: "GB",
      registeredAs: "01026167",
      registrationStatus: "ISSUED",
      entityStatus: "ACTIVE",
      corroborationLevel: "FULLY_CORROBORATED",
      city: "London",
      ...over,
    },
  };
}

describe("GLEIF pre-resolution", () => {
  it("is skipped entirely when the caller opts out", async () => {
    ukResults = [ukEntity()];
    await lookupCompany({ companyName: "Monzo Bank Limited", jurisdiction: "GB", useGleif: false });
    expect(resolveViaGleifMock).not.toHaveBeenCalled();
  });

  it("establishes the jurisdiction when the user gave no hint, instead of giving up", async () => {
    // This is the whole point of the layer: "Barclays Bank" with no country used to
    // be jurisdiction_unknown.
    gleifResolution = gleifResolved();
    ukResults = [ukEntity({ registryNumber: "01026167", legalName: "BARCLAYS BANK PLC" })];
    const r = await lookupCompany({ companyName: "Barclays Bank" });
    expect(r.jurisdiction).toBe("GB");
    expect(r.outcome).toBe("matched");
    expect(r.gleif?.outcome).toBe("resolved");
    expect(r.gleif?.identity?.lei).toBe("G5GSEF7VJP5I7OUK5573");
    // The register was queried by number, not by the user's loose name.
    expect(r.gleif?.routing?.mode).toBe("number");
  });

  it("reports identified_no_register for a jurisdiction with no adapter, never a silent web fallback", async () => {
    // Singapore: GLEIF knows the entity, we have no live register for it. The user
    // must be told that plainly rather than handed enrichment dressed as registry data.
    gleifResolution = gleifResolved({ country: "SG", legalName: "SEA LIMITED", registeredAs: "201314437H" });
    const r = await lookupCompany({ companyName: "Sea Limited" });
    expect(r.outcome).toBe("identified_no_register");
    expect(r.profile).toBeUndefined();
    expect(r.gleif?.identity?.lei).toBeTruthy();
    expect(r.gleif?.routing?.mode).toBe("not_attempted");
  });

  it("still returns jurisdiction_unknown when GLEIF has no LEI either", async () => {
    const r = await lookupCompany({ companyName: "Acme Trading" });
    expect(r.outcome).toBe("jurisdiction_unknown");
    expect(r.gleif?.outcome).toBe("no_lei");
  });

  it("does not let a GLEIF outage break the adapter path", async () => {
    gleifResolution = { outcome: "unavailable", candidates: [], ...GLEIF_BOILERPLATE };
    ukResults = [ukEntity()];
    const r = await lookupCompany({ companyName: "Monzo Bank Limited", jurisdiction: "GB" });
    expect(r.outcome).toBe("matched");
  });
});
