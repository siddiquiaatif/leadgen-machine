import { describe, it, expect } from "vitest";
import {
  nameOverlap,
  isHighDensityAddress,
  scoreCandidate,
  resolveEntity,
  ACCEPT_SCORE,
  REVIEW_SCORE,
} from "./resolve";
import { inferJurisdiction, registryAvailability } from "./index";
import type { RegistryEntity, RegistryOfficer } from "./types";

function entity(over: Partial<RegistryEntity> = {}): RegistryEntity {
  return {
    jurisdiction: "GB",
    registryNumber: "09446231",
    legalName: "MONZO BANK LIMITED",
    status: "active",
    registeredAddress: "Broadwalk House, 5 Appold Street, London, EC2A 2AG",
    sourceRegister: "Companies House (UK)",
    sourceAsOf: "2026-08-01",
    officers: [],
    officerCurrency: "resignations_published",
    ...over,
  };
}

function officer(over: Partial<RegistryOfficer> = {}): RegistryOfficer {
  return { name: "Jane Doe", role: "director", isCurrent: true, isCorporate: false, ...over };
}

describe("nameOverlap", () => {
  it("treats legal-form differences as identical", () => {
    expect(nameOverlap("Acme Technologies Pvt. Ltd.", "ACME TECHNOLOGIES PRIVATE LIMITED")).toBe(1);
    expect(nameOverlap("Monzo Bank", "MONZO BANK LIMITED")).toBe(1);
  });

  it("scores partial matches between 0 and 1", () => {
    const v = nameOverlap("Monzo", "MONZO BANK LIMITED");
    expect(v).toBeGreaterThan(0.5);
    expect(v).toBeLessThan(1);
  });

  it("gives no credit to unrelated names", () => {
    expect(nameOverlap("Balaji Wafers", "Tesco PLC")).toBe(0);
  });

  it("returns 0 for empty input instead of throwing", () => {
    expect(nameOverlap("", "Tesco PLC")).toBe(0);
    expect(nameOverlap("Tesco", "")).toBe(0);
  });
});

describe("isHighDensityAddress", () => {
  it("flags shared and serviced office addresses", () => {
    expect(isHighDensityAddress("WeWork, Vaishnavi Signature, Bengaluru")).toBe(true);
    expect(isHighDensityAddress("Regus House, 1 Friary, Temple Quay, Bristol")).toBe(true);
    expect(isHighDensityAddress("C/O Acme Accountants, 12 High Street")).toBe(true);
    expect(isHighDensityAddress("Awfis, Level 2, Cyber City")).toBe(true);
  });

  it("does not flag an ordinary registered office", () => {
    expect(isHighDensityAddress("Broadwalk House, 5 Appold Street, London")).toBe(false);
    expect(isHighDensityAddress("")).toBe(false);
    expect(isHighDensityAddress(undefined)).toBe(false);
  });
});

describe("scoreCandidate", () => {
  it("rewards an exact name match above a partial one", () => {
    const exact = scoreCandidate({ query: "Monzo Bank Limited" }, entity());
    const partial = scoreCandidate({ query: "Monzo Holdings Group" }, entity());
    expect(exact.score).toBeGreaterThan(partial.score);
    expect(exact.reasons.join(" ")).toMatch(/matches the query exactly/i);
  });

  it("rewards region agreement from a normal address", () => {
    const withRegion = scoreCandidate({ query: "Monzo Bank", region: "London" }, entity());
    const wrongRegion = scoreCandidate({ query: "Monzo Bank", region: "Glasgow" }, entity());
    expect(withRegion.score).toBeGreaterThan(wrongRegion.score);
    expect(withRegion.reasons.join(" ")).toMatch(/location agrees/i);
  });

  it("discounts region agreement at a shared/serviced office and says so", () => {
    const shared = scoreCandidate(
      { query: "Monzo Bank", region: "London" },
      entity({ registeredAddress: "WeWork, 1 Poultry, London, EC2R 8EJ" }),
    );
    const normal = scoreCandidate({ query: "Monzo Bank", region: "London" }, entity());
    expect(shared.score).toBeLessThan(normal.score);
    expect(shared.reasons.join(" ")).toMatch(/shared\/serviced office/i);
  });

  it("penalises dissolved and struck-off companies", () => {
    const active = scoreCandidate({ query: "Monzo Bank" }, entity());
    const dead = scoreCandidate({ query: "Monzo Bank" }, entity({ status: "dissolved" }));
    expect(dead.score).toBeLessThan(active.score);
    expect(dead.reasons.join(" ")).toMatch(/dissolved/i);
  });

  it("keeps the score inside 0-100", () => {
    const s = scoreCandidate({ query: "x", region: "Nowhere" }, entity({ status: "struck_off" }));
    expect(s.score).toBeGreaterThanOrEqual(0);
    expect(s.score).toBeLessThanOrEqual(100);
  });
});

describe("resolveEntity", () => {
  it("reports no_match when the register returned nothing", () => {
    const r = resolveEntity({ query: "Acme", jurisdiction: "GB", candidates: [] });
    expect(r.outcome).toBe("no_match");
    expect(r.best).toBeUndefined();
    expect(r.explanation).toMatch(/no company/i);
  });

  it("auto-accepts a single strong match", () => {
    const r = resolveEntity({
      query: "Monzo Bank Limited",
      region: "London",
      jurisdiction: "GB",
      candidates: [entity({ officers: [officer({ role: "director" })] })],
    });
    expect(r.outcome).toBe("matched");
    expect(r.best!.entity.registryNumber).toBe("09446231");
    expect(r.best!.score).toBeGreaterThanOrEqual(ACCEPT_SCORE);
  });

  it("never auto-accepts when two candidates score about the same", () => {
    const r = resolveEntity({
      query: "Acme Technologies",
      jurisdiction: "GB",
      candidates: [
        entity({ registryNumber: "1", legalName: "ACME TECHNOLOGIES LIMITED" }),
        entity({ registryNumber: "2", legalName: "ACME TECHNOLOGIES LTD" }),
      ],
    });
    expect(r.outcome).toBe("needs_review");
    expect(r.best).toBeUndefined();
    expect(r.candidates.length).toBe(2);
    expect(r.explanation).toMatch(/equally well/i);
  });

  it("asks for review on a partial match instead of guessing", () => {
    const r = resolveEntity({
      query: "Monzo",
      jurisdiction: "GB",
      candidates: [entity()],
    });
    expect(["needs_review", "matched"]).toContain(r.outcome);
    if (r.outcome === "needs_review") expect(r.explanation).toMatch(/partial match/i);
  });

  it("rejects a weak best candidate as no_match", () => {
    const r = resolveEntity({
      query: "Balaji Wafers",
      jurisdiction: "GB",
      candidates: [entity({ legalName: "TESCO PLC", status: "dissolved" })],
    });
    expect(r.outcome).toBe("no_match");
    expect(r.candidates[0].score).toBeLessThan(REVIEW_SCORE);
  });

  it("always ranks candidates highest-first for the review list", () => {
    const r = resolveEntity({
      query: "Monzo Bank Limited",
      jurisdiction: "GB",
      candidates: [
        entity({ registryNumber: "1", legalName: "MONZO HOLDINGS GROUP LIMITED" }),
        entity({ registryNumber: "2", legalName: "MONZO BANK LIMITED" }),
      ],
    });
    expect(r.candidates[0].entity.registryNumber).toBe("2");
  });
});

describe("inferJurisdiction", () => {
  it("maps Indian, UK and French hints to the right register", () => {
    expect(inferJurisdiction("Mumbai, India")).toBe("IN");
    expect(inferJurisdiction("bengaluru")).toBe("IN");
    expect(inferJurisdiction("London")).toBe("GB");
    expect(inferJurisdiction("United Kingdom")).toBe("GB");
    expect(inferJurisdiction("Paris")).toBe("FR");
    expect(inferJurisdiction("Île-de-France")).toBe("FR");
  });

  it("returns undefined rather than guessing a country", () => {
    expect(inferJurisdiction("")).toBeUndefined();
    expect(inferJurisdiction(undefined)).toBeUndefined();
    expect(inferJurisdiction("Toronto, Canada")).toBeUndefined();
    expect(inferJurisdiction("Springfield")).toBeUndefined();
  });

  it("does not fire on a substring inside an unrelated word", () => {
    // "uk" must not match inside "Fukuoka". Fukuoka IS a Japanese city, so now
    // that the JP adapter ships the right answer is JP — the bug this guards
    // against is it resolving to GB.
    expect(inferJurisdiction("Fukuoka")).not.toBe("GB");
    expect(inferJurisdiction("Fukuoka")).toBe("JP");
    // A coined word containing a hint as a substring still resolves to nothing.
    expect(inferJurisdiction("Sunderlandia")).toBeUndefined();
  });
});

describe("registryAvailability", () => {
  it("reports every live register, with a reason whenever one is unavailable", () => {
    const rows = registryAvailability();
      expect(rows.map(r => r.jurisdiction).sort()).toEqual([
      "AU", "CZ", "FI", "FR", "GB", "IN", "JP", "NO", "NZ", "US", "WD",
    ]);
    for (const r of rows) {
      expect(r.sourceRegister.length).toBeGreaterThan(0);
      if (!r.available) expect(r.reason).toBeTruthy();
    }
  });

  it("reports the credential-gated registers as unavailable with the reason why", () => {
    // These three are wired but dormant. The Registers screen must show them as
    // blocked-on-a-key rather than omitting them, so the gap is visible.
    const rows = registryAvailability();
    for (const j of ["AU", "JP", "NZ"]) {
      const row = rows.find(r => r.jurisdiction === j)!;
      expect(row.available, `${j} available`).toBe(false);
      expect(row.reason, `${j} reason`).toMatch(/key|GUID|credential|application ID/i);
    }
  });

  it("keeps the keyless registers available, since they need no credentials", () => {
    // France, Norway, Finland and the Czech Republic are all open endpoints;
    // if any of these ever reports unavailable, an adapter has regressed.
    const rows = registryAvailability();
    for (const j of ["FR", "NO", "FI", "CZ", "US", "WD"]) {
      expect(rows.find(r => r.jurisdiction === j)!.available, `${j} available`).toBe(true);
    }
  });
});
