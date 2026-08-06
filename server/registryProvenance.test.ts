import { describe, it, expect } from "vitest";
import {
  REGISTRY_PROVENANCE,
  isMarketable,
  isRecordMarketable,
  marketableEntityCount,
  marketableJurisdictions,
  matchWording,
  nonMarketableJurisdictions,
  requireProvenance,
  totalEntityCount,
  type ProvJurisdiction,
} from "./registry/provenance";
import { ADAPTERS } from "./registry";
import { mapCzechStatus } from "./registry/czechAdapter";

/* ------------------------------------------------------------------ *
 * These tests exist to protect one claim: no record can be presented as
 * marketable unless a named licence says so. They are written to fail if
 * someone later widens the gate by accident.
 * ------------------------------------------------------------------ */

const ALL = Object.keys(REGISTRY_PROVENANCE) as ProvJurisdiction[];

describe("provenance completeness", () => {
  it("declares all 19 registries in the programme", () => {
    // 19 original + US (SEC EDGAR) + WD (Wikidata) = 21; OC removed → 21
    expect(ALL).toHaveLength(21);
  });

  it("gives every registry a licence, a URL and an attribution string", () => {
    for (const j of ALL) {
      const p = REGISTRY_PROVENANCE[j];
      expect(p.licence, `${j} licence`).toBeTruthy();
      expect(p.licenceUrl, `${j} licenceUrl`).toMatch(/^https?:\/\//);
      expect(p.attribution, `${j} attribution`).toMatch(/Source:/);
    }
  });

  it("states a marketing basis for every registry, not just a status", () => {
    for (const j of ALL) {
      // A bare status with no reasoning is how unfounded claims get shipped.
      expect(REGISTRY_PROVENANCE[j].marketingBasis.length, `${j} basis`).toBeGreaterThan(30);
    }
  });

  it("explains itself whenever a registry is not live-searchable", () => {
    for (const j of ALL) {
      const p = REGISTRY_PROVENANCE[j];
      if (p.accessMode !== "live_name_search") {
        expect(p.accessNote, `${j} must explain why it is ${p.accessMode}`).toBeTruthy();
      }
    }
  });

  it("throws rather than silently defaulting for an undeclared jurisdiction", () => {
    expect(() => requireProvenance("XX" as ProvJurisdiction)).toThrow();
  });
});

describe("marketable() gate", () => {
  it("permits only registries whose licence status is ok", () => {
    for (const j of ALL) {
      expect(isMarketable(j)).toBe(REGISTRY_PROVENANCE[j].marketingStatus === "ok");
    }
  });

  it("refuses the registries that explicitly forbid marketing", () => {
    // Each of these has a written prohibition, not merely ambiguity.
    for (const j of ["FR", "BE", "NZ", "FI", "EE"] as ProvJurisdiction[]) {
      expect(REGISTRY_PROVENANCE[j].marketingStatus).toBe("prohibited");
      expect(isMarketable(j)).toBe(false);
    }
  });

  it("treats unclear licences as not marketable", () => {
    // Ambiguity must fail closed: GB, IN, AU and ES are all unresolved.
    for (const j of ["GB", "IN", "AU", "ES"] as ProvJurisdiction[]) {
      expect(REGISTRY_PROVENANCE[j].marketingStatus).toBe("unclear");
      expect(isMarketable(j)).toBe(false);
    }
  });

  it("treats partial licences as not marketable at registry level", () => {
    for (const j of ["DK", "NO"] as ProvJurisdiction[]) {
      expect(REGISTRY_PROVENANCE[j].marketingStatus).toBe("partial");
      expect(isMarketable(j)).toBe(false);
    }
  });

  it("blocks a suppressed record even in an otherwise marketable registry", () => {
    expect(isRecordMarketable("CZ", false)).toBe(true);
    expect(isRecordMarketable("CZ", true)).toBe(false);
  });

  it("never lets a suppression flag rescue a prohibited registry", () => {
    expect(isRecordMarketable("FI", false)).toBe(false);
    expect(isRecordMarketable("FI", true)).toBe(false);
  });
});

describe("count honesty", () => {
  it("reports a marketable subset that is strictly smaller than the total", () => {
    const total = totalEntityCount();
    const usable = marketableEntityCount();
    expect(total).toBeGreaterThan(0);
    expect(usable).toBeLessThan(total);
  });

  it("partitions the registries with no overlap and no gaps", () => {
    const ok = marketableJurisdictions().map(p => p.jurisdiction);
    const no = nonMarketableJurisdictions().map(p => p.jurisdiction);
    expect(ok.length + no.length).toBe(ALL.length);
    expect(ok.filter(j => no.includes(j))).toHaveLength(0);
  });

  it("keeps the documented totals in step with the code", () => {
    // docs/REGISTRY_MANIFEST.md quotes these figures; if the data changes,
    // the docs are wrong and this test should force them to be updated.
    // Updated: OC (200M partial) replaced by WD (100K ok) + US (800K ok) added.
    // New total ≈ 104.4M; new marketable ≈ 52.9M (adds US + WD to the ok set).
    expect(Math.round(totalEntityCount() / 1e5) / 10).toBeCloseTo(104.4, 1);
    expect(Math.round(marketableEntityCount() / 1e5) / 10).toBeCloseTo(52.9, 1);
  });

  it("counts partial registers in the gated subset but not at registry level", () => {
    // Denmark and Norway are the whole reason the manifest carries a caveat:
    // they contribute to the 52.9M figure yet fail isMarketable().
    const gated = marketableJurisdictions().map(p => p.jurisdiction);
    expect(gated).toContain("DK");
    expect(gated).toContain("NO");
    expect(isMarketable("DK")).toBe(false);
    expect(isMarketable("NO")).toBe(false);
    // Unflagged individual records from them are admissible.
    expect(isRecordMarketable("DK", false)).toBe(true);
    expect(isRecordMarketable("DK", true)).toBe(false);
  });

  it("marks cumulative registers so their counts are not read as live companies", () => {
    // A cumulative count includes dissolved entities; conflating the two
    // inflates apparent coverage.
    expect(REGISTRY_PROVENANCE.GB.countBasis).toBe("cumulative");
    expect(REGISTRY_PROVENANCE.IN.countBasis).toBe("cumulative");
    expect(REGISTRY_PROVENANCE.SE.countBasis).toBe("active");
  });

  it("flags the Dutch set as low utility despite a clean licence", () => {
    expect(REGISTRY_PROVENANCE.NL.marketingStatus).toBe("ok");
    expect(REGISTRY_PROVENANCE.NL.dataUtility).toBe("low_utility");
  });
});

describe("match wording", () => {
  it("never claims a record is 'verified'", () => {
    for (const j of ALL) {
      expect(matchWording(j).toLowerCase()).not.toContain("verified");
    }
  });

  it("dates the claim when the source is a snapshot", () => {
    expect(matchWording("IN", "2021-03-31")).toContain("2021-03-31");
  });
});

describe("adapter/provenance alignment", () => {
  const adapters = Object.values(ADAPTERS);

  it("declares provenance for every jurisdiction that has a live adapter", () => {
    for (const a of adapters) {
      expect(() => requireProvenance(a.jurisdiction as ProvJurisdiction)).not.toThrow();
    }
  });

  it("only ships adapters for registers that are live-searchable or credential-gated", () => {
    // AU, JP and NZ adapters are built but dormant: their registers require a
    // free key we do not hold, so accessMode stays `credentials_required` and the
    // adapter reports itself unavailable until one is supplied. Any other mode
    // (bulk_only, blocked, live_number_only) must NOT have an adapter, because
    // shipping one would imply a lookup path that does not exist.
    for (const a of adapters) {
      const p = requireProvenance(a.jurisdiction as ProvJurisdiction);
      expect(
        ["live_name_search", "credentials_required"],
        `${a.jurisdiction} adapter exists but its register is ${p.accessMode}`,
      ).toContain(p.accessMode);
    }
  });

  it("marks every credential-gated adapter unavailable until a key is supplied", () => {
    for (const a of adapters) {
      const p = requireProvenance(a.jurisdiction as ProvJurisdiction);
      if (p.accessMode !== "credentials_required") continue;
      // No credentials are set in this environment, so these must be closed and
      // must say why. An adapter that silently reported available would send the
      // orchestrator down a path that always fails.
      expect(a.isAvailable(), `${a.jurisdiction} must be gated`).toBe(false);
      expect(a.unavailableReason(), `${a.jurisdiction} must explain the gate`).toBeTruthy();
    }
  });

  it("covers Norway, Finland and Czech Republic with adapters", () => {
    const js = adapters.map(a => a.jurisdiction);
    expect(js).toContain("NO");
    expect(js).toContain("FI");
    expect(js).toContain("CZ");
  });
});

describe("Czech status rendering", () => {
  it("names the active source registers instead of dumping raw ARES keys", () => {
    const r = mapCzechStatus({
      seznamRegistraci: {
        stavZdrojeVr: "AKTIVNI",
        stavZdrojeDph: "AKTIVNI",
        stavZdrojeSd: "ZANIKLY",
        stavZdrojeRpsh: "NEEXISTUJICI",
      },
    } as never);
    expect(r.status).toBe("active");
    expect(r.raw).toBe("Active (commercial register, VAT register)");
    // The unreadable 16-key dump must not come back, and a ceased sub-source
    // must not be shown next to an active headline.
    expect(r.raw).not.toContain("stavZdroje");
    expect(r.raw).not.toContain("ZANIKLY");
  });

  it("reports a dissolved company from datumZanik", () => {
    const r = mapCzechStatus({ datumZanik: "2019-04-01" } as never);
    expect(r.status).toBe("dissolved");
    expect(r.raw).toContain("2019-04-01");
  });

  it("does not claim active when every source register has ceased", () => {
    const r = mapCzechStatus({
      seznamRegistraci: { stavZdrojeVr: "ZANIKLY", stavZdrojeRes: "ZANIKLY" },
    } as never);
    expect(r.status).toBe("dissolved");
    expect(r.raw).toBe("Ceased in all source registers");
  });
});
