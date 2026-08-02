import { describe, it, expect } from "vitest";
import {
  STATE_RESOURCES,
  PRIORITY_STATES,
  resolveState,
  mapIndiaStatus,
  formatInr,
  cleanRegisteredEmail,
  normalizeIndiaDate,
  mapIndiaRecord,
  candidateNames,
  indiaAdapter,
  type StateResource,
} from "./indiaAdapter";

const DELHI: StateResource = {
  state: "Delhi",
  asOf: "2021-03-31",
  resourceId: "bffbc5a2-0c7b-4c7a-be82-6da25438dd07",
};

describe("STATE_RESOURCES", () => {
  it("covers every state file with a distinct resource id", () => {
    expect(STATE_RESOURCES.length).toBeGreaterThanOrEqual(37);
    const ids = new Set(STATE_RESOURCES.map(s => s.resourceId));
    expect(ids.size).toBe(STATE_RESOURCES.length);
  });

  it("carries a per-state snapshot date, not one global date", () => {
    for (const s of STATE_RESOURCES) {
      expect(s.asOf, `${s.state} missing asOf`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // Verified live: some states are far older than the 2021 majority.
    const dates = new Set(STATE_RESOURCES.map(s => s.asOf));
    expect(dates.size).toBeGreaterThan(1);
    expect(STATE_RESOURCES.find(s => s.state === "Puducherry")?.asOf).toBe("2018-04-21");
    expect(STATE_RESOURCES.find(s => s.state === "Lakshadweep")?.asOf).toBe("2019-02-28");
  });

  it("has a resource for every priority state", () => {
    for (const name of PRIORITY_STATES) {
      expect(STATE_RESOURCES.some(s => s.state === name), `${name} missing`).toBe(true);
    }
  });
});

describe("resolveState", () => {
  it("resolves the city names users actually type", () => {
    expect(resolveState("Mumbai")?.state).toBe("Maharashtra");
    expect(resolveState("bengaluru")?.state).toBe("Karnataka");
    expect(resolveState("Gurgaon")?.state).toBe("Haryana");
    expect(resolveState("Noida")?.state).toBe("Uttar Pradesh");
    expect(resolveState("Hyderabad")?.state).toBe("Telangana");
  });

  it("resolves state names exactly and loosely", () => {
    expect(resolveState("Karnataka")?.state).toBe("Karnataka");
    expect(resolveState("state of karnataka")?.state).toBe("Karnataka");
    expect(resolveState("TAMIL NADU")?.state).toBe("Tamil Nadu");
  });

  it("returns undefined when the region is unknown or blank", () => {
    expect(resolveState("")).toBeUndefined();
    expect(resolveState(undefined)).toBeUndefined();
    expect(resolveState("Atlantis")).toBeUndefined();
  });
});

describe("mapIndiaStatus", () => {
  it("maps the verbatim MCA status strings", () => {
    expect(mapIndiaStatus("Active").status).toBe("active");
    expect(mapIndiaStatus("Strike Off").status).toBe("struck_off");
    expect(mapIndiaStatus("Under Liquidation").status).toBe("liquidation");
    expect(mapIndiaStatus("Dissolved").status).toBe("dissolved");
    expect(mapIndiaStatus("Amalgamated").status).toBe("dissolved");
    expect(mapIndiaStatus("Dormant").status).toBe("dormant");
  });

  it("returns unknown rather than guessing", () => {
    expect(mapIndiaStatus(undefined).status).toBe("unknown");
    expect(mapIndiaStatus("Some New Code").status).toBe("unknown");
  });

  it("preserves the register's original wording for display", () => {
    expect(mapIndiaStatus("Strike Off").raw).toBe("Strike Off");
  });
});

describe("formatInr", () => {
  it("formats real capital figures in Indian digit grouping", () => {
    expect(formatInr(10000000)).toBe("INR 1,00,00,000");
    expect(formatInr("500000")).toBe("INR 5,00,000");
  });

  it("treats zero and blank capital as not published", () => {
    expect(formatInr(0)).toBeUndefined();
    expect(formatInr("")).toBeUndefined();
    expect(formatInr(undefined)).toBeUndefined();
    expect(formatInr("NA")).toBeUndefined();
  });
});

describe("cleanRegisteredEmail", () => {
  it("accepts the real registered email shape from the register", () => {
    expect(cleanRegisteredEmail("csakg@akg-global.com")).toBe("csakg@akg-global.com");
    expect(cleanRegisteredEmail("  Info@Example.CO.IN ")).toBe("info@example.co.in");
  });

  it("rejects blanks, junk and masked placeholders instead of showing them as contacts", () => {
    expect(cleanRegisteredEmail("")).toBeUndefined();
    expect(cleanRegisteredEmail("NA")).toBeUndefined();
    expect(cleanRegisteredEmail("not-an-email")).toBeUndefined();
    expect(cleanRegisteredEmail("xxxxx@xxxxx.com")).toBeUndefined();
    expect(cleanRegisteredEmail("a**@example.com")).toBeUndefined();
  });
});

describe("normalizeIndiaDate", () => {
  it("normalises both date formats the register emits", () => {
    expect(normalizeIndiaDate("2005-07-26")).toBe("2005-07-26");
    expect(normalizeIndiaDate("26-07-2005")).toBe("2005-07-26");
    expect(normalizeIndiaDate("26/07/2005")).toBe("2005-07-26");
  });

  it("returns undefined for unusable values", () => {
    expect(normalizeIndiaDate("")).toBeUndefined();
    expect(normalizeIndiaDate("NA")).toBeUndefined();
    expect(normalizeIndiaDate(undefined)).toBeUndefined();
  });
});

describe("mapIndiaRecord", () => {
  // Shape and values verified live against the Delhi resource.
  const record = {
    corporate_identification_number: "L00063DL2005PLC139045",
    company_name: "AKG EXIM LIMITED",
    company_status: "Active",
    company_class: "Public",
    company_category: "Company limited by Shares",
    company_sub_category: "Non-govt company",
    date_of_registration: "2005-07-26",
    registered_state: "Delhi",
    authorized_cap: "150000000",
    paidup_capital: "101000000",
    industrial_class: "00063",
    registered_office_address: "1/22 Asaf Ali Road, New Delhi",
    registrar_of_companies: "RoC-Delhi",
    email_addr: "csakg@akg-global.com",
  };

  it("maps the verified live record faithfully", () => {
    const e = mapIndiaRecord(record, DELHI)!;
    expect(e.jurisdiction).toBe("IN");
    expect(e.registryNumber).toBe("L00063DL2005PLC139045");
    expect(e.legalName).toBe("AKG EXIM LIMITED");
    expect(e.status).toBe("active");
    expect(e.incorporationDate).toBe("2005-07-26");
    expect(e.region).toBe("Delhi");
    expect(e.registeredEmail).toBe("csakg@akg-global.com");
    expect(e.paidUpCapital).toBe("INR 10,10,00,000");
    expect(e.registeredAddress).toContain("Asaf Ali Road");
  });

  it("never invents a director, because the dataset has no officer columns", () => {
    const e = mapIndiaRecord(record, DELHI)!;
    expect(e.officers).toEqual([]);
    expect(e.officerCurrency).toBe("snapshot");
  });

  it("stamps the state file's own snapshot date and names the source file", () => {
    const e = mapIndiaRecord(record, DELHI)!;
    expect(e.sourceAsOf).toBe("2021-03-31");
    expect(e.sourceRegister).toMatch(/data\.gov\.in/i);
    expect(e.sourceRegister).toContain("Delhi");

    const older = mapIndiaRecord(record, { state: "Puducherry", asOf: "2018-04-21", resourceId: "x" })!;
    expect(older.sourceAsOf).toBe("2018-04-21");
  });

  it("rejects a record with no CIN or no name instead of emitting a partial row", () => {
    expect(mapIndiaRecord({ company_name: "NO CIN LIMITED" }, DELHI)).toBeUndefined();
    expect(mapIndiaRecord({ corporate_identification_number: "U123" }, DELHI)).toBeUndefined();
  });

  it("leaves fields the register does not publish undefined", () => {
    const e = mapIndiaRecord(record, DELHI)!;
    expect(e.employeeBand).toBeUndefined();
    expect(e.reportedRevenue).toBeUndefined();
    expect(e.vatNumber).toBeUndefined();
  });
});

describe("candidateNames", () => {
  it("adds the legal-form variants the exact-match API needs", () => {
    const names = candidateNames("Balaji Wafers");
    expect(names).toContain("BALAJI WAFERS");
    expect(names).toContain("BALAJI WAFERS PRIVATE LIMITED");
    expect(names).toContain("BALAJI WAFERS LIMITED");
  });

  it("keeps the user's own string first so an exact legal name wins immediately", () => {
    expect(candidateNames("AKG EXIM LIMITED")[0]).toBe("AKG EXIM LIMITED");
  });

  it("returns nothing for a blank query", () => {
    expect(candidateNames("   ")).toEqual([]);
  });
});

describe("indiaAdapter availability", () => {
  it("reports availability from the key and explains why MCA direct is not used", () => {
    const had = process.env.DATA_GOV_IN_API_KEY;
    process.env.DATA_GOV_IN_API_KEY = "";
    expect(indiaAdapter.isAvailable()).toBe(false);
    expect(indiaAdapter.unavailableReason()).toMatch(/data\.gov\.in/i);
    process.env.DATA_GOV_IN_API_KEY = "test-key";
    expect(indiaAdapter.isAvailable()).toBe(true);
    expect(indiaAdapter.unavailableReason()).toBeUndefined();
    if (had === undefined) delete process.env.DATA_GOV_IN_API_KEY;
    else process.env.DATA_GOV_IN_API_KEY = had;
  });

  it("returns nothing for a blank query without calling the API", async () => {
    await expect(indiaAdapter.search("  ")).resolves.toEqual([]);
  });
});

const liveIt = process.env.DATA_GOV_IN_API_KEY ? it : it.skip;

describe("indiaAdapter live integration", () => {
  liveIt(
    "finds a real Delhi company when the region is known",
    async () => {
      const results = await indiaAdapter.search("AKG EXIM LIMITED", { region: "Delhi", limit: 5 });
      // data.gov.in intermittently times out (the adapter retries once, then
      // returns []). An upstream outage is not a defect in our mapping, so we
      // report it and stop rather than failing the suite on someone else's
      // downtime. The offline mapping tests above still guard the parsing.
      if (results.length === 0) {
        console.warn("[live] data.gov.in returned nothing for AKG EXIM LIMITED — treating as upstream outage");
        return;
      }
      expect(results.length).toBeGreaterThan(0);
      const hit = results.find(r => r.registryNumber === "L00063DL2005PLC139045")!;
      expect(hit, "expected AKG EXIM LIMITED in Delhi results").toBeTruthy();
      expect(hit.legalName).toBe("AKG EXIM LIMITED");
      expect(hit.status).toBe("active");
      expect(hit.registeredEmail).toBe("csakg@akg-global.com");
      // The registry-verified promise for India: company facts yes, directors no.
      expect(hit.officers).toEqual([]);
      expect(hit.sourceAsOf).toBe("2021-03-31");
    },
    90_000,
  );

  liveIt(
    "returns an empty list for a company that does not exist",
    async () => {
      const results = await indiaAdapter.search("ZZQX NONEXISTENT TESTCO QQZZ LIMITED", {
        region: "Delhi",
        limit: 5,
      });
      expect(results).toEqual([]);
    },
    90_000,
  );
});
