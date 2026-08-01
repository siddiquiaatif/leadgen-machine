import { describe, it, expect } from "vitest";
import { pickDecisionMaker, isEligibleOfficer, rankOfficers } from "./decisionMaker";
import type { RegistryEntity, RegistryOfficer } from "./types";

function officer(over: Partial<RegistryOfficer> = {}): RegistryOfficer {
  return { name: "Jane Doe", role: "director", isCurrent: true, isCorporate: false, ...over };
}

function entity(over: Partial<RegistryEntity> = {}): RegistryEntity {
  return {
    jurisdiction: "GB",
    registryNumber: "09446231",
    legalName: "ACME LIMITED",
    status: "active",
    sourceRegister: "Companies House (UK)",
    sourceAsOf: "2026-08-01",
    officers: [],
    officerCurrency: "resignations_published",
    ...over,
  };
}

describe("isEligibleOfficer", () => {
  it("rejects anyone with a resignation date even if flagged current", () => {
    expect(isEligibleOfficer(officer({ resignedOn: "2024-01-01", isCurrent: true }))).toBe(false);
  });

  it("rejects non-commercial roles", () => {
    expect(isEligibleOfficer(officer({ role: "secretary" }))).toBe(false);
    expect(isEligibleOfficer(officer({ role: "Statutory Auditor" }))).toBe(false);
    expect(isEligibleOfficer(officer({ role: "Commissaire aux comptes" }))).toBe(false);
    expect(isEligibleOfficer(officer({ role: "Nominee Director" }))).toBe(false);
    expect(isEligibleOfficer(officer({ role: "Liquidator" }))).toBe(false);
  });

  it("rejects corporate officers, which cannot be emailed as a person", () => {
    expect(isEligibleOfficer(officer({ isCorporate: true }))).toBe(false);
  });

  it("rejects unnamed officers", () => {
    expect(isEligibleOfficer(officer({ name: "  " }))).toBe(false);
  });

  it("accepts a normal current director", () => {
    expect(isEligibleOfficer(officer())).toBe(true);
  });
});

describe("rankOfficers", () => {
  it("puts the most senior commercial role first", () => {
    const ranked = rankOfficers([
      officer({ name: "Plain Director", role: "director" }),
      officer({ name: "The Boss", role: "Chief Executive Officer" }),
      officer({ name: "Founder Person", role: "Founder" }),
    ]);
    expect(ranked[0].name).toBe("The Boss");
  });

  it("breaks ties on the most recent appointment", () => {
    const ranked = rankOfficers([
      officer({ name: "Older", role: "director", appointedOn: "2015-01-01" }),
      officer({ name: "Newer", role: "director", appointedOn: "2023-06-01" }),
    ]);
    expect(ranked[0].name).toBe("Newer");
  });

  it("drops every ineligible officer from the ranking", () => {
    const ranked = rankOfficers([
      officer({ name: "Gone", role: "Managing Director", resignedOn: "2020-01-01" }),
      officer({ name: "Sec", role: "secretary" }),
      officer({ name: "Keep", role: "director" }),
    ]);
    expect(ranked.map(o => o.name)).toEqual(["Keep"]);
  });
});

describe("pickDecisionMaker", () => {
  it("returns nothing for India and explains that MCA publishes no directors", () => {
    const r = pickDecisionMaker(entity({ jurisdiction: "IN", officers: [], officerCurrency: "snapshot" }));
    expect(r.officer).toBeUndefined();
    expect((r as { reason: string }).reason).toMatch(/no director names/i);
  });

  it("picks the single most senior current officer and lists alternates", () => {
    const r = pickDecisionMaker(
      entity({
        officers: [
          officer({ name: "Plain Director", role: "director" }),
          officer({ name: "Chief Exec", role: "Chief Executive Officer" }),
        ],
      }),
    );
    expect(r.officer!.name).toBe("Chief Exec");
    expect((r as { alternates: RegistryOfficer[] }).alternates.map(o => o.name)).toEqual(["Plain Director"]);
  });

  it("labels UK picks as current because resignations are published", () => {
    const r = pickDecisionMaker(entity({ officers: [officer()] }));
    expect((r as { confidence: string }).confidence).toBe("registry_current");
    expect((r as { caveat: string }).caveat).toMatch(/resigned officers are excluded/i);
  });

  it("labels a present-only register honestly (France)", () => {
    const r = pickDecisionMaker(
      entity({ jurisdiction: "FR", officerCurrency: "current_only", officers: [officer({ role: "gerant" })] }),
    );
    expect((r as { confidence: string }).confidence).toBe("registry_present_only");
    expect((r as { caveat: string }).caveat).toMatch(/no resignation history/i);
  });

  it("labels a dated snapshot pick as possibly changed", () => {
    const r = pickDecisionMaker(
      entity({ officerCurrency: "snapshot", sourceAsOf: "2021-03-31", officers: [officer()] }),
    );
    expect((r as { confidence: string }).confidence).toBe("registry_snapshot");
    expect((r as { caveat: string }).caveat).toContain("2021-03-31");
  });

  it("says so when every officer has resigned rather than returning one", () => {
    const r = pickDecisionMaker(
      entity({ officers: [officer({ role: "Managing Director", resignedOn: "2019-05-05" })] }),
    );
    expect(r.officer).toBeUndefined();
    expect((r as { reason: string }).reason).toMatch(/resigned/i);
  });

  it("says so when only non-commercial roles are on file", () => {
    const r = pickDecisionMaker(entity({ officers: [officer({ role: "secretary" })] }));
    expect(r.officer).toBeUndefined();
    expect((r as { reason: string }).reason).toMatch(/non-commercial/i);
  });

  it("includes the as-of date in the caveat so the UI can always show freshness", () => {
    const r = pickDecisionMaker(entity({ sourceAsOf: "2026-08-01", officers: [officer()] }));
    expect((r as { caveat: string }).caveat).toContain("2026-08-01");
  });
});

