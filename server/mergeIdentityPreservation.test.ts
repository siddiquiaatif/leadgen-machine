import { describe, it, expect } from "vitest";
import { dedupePeople } from "./verifiedExtraction";
import type { VerifiedPerson } from "./verifiedExtraction";

/**
 * Both cases here were observed on the Eternal Limited (formerly Zomato) extract,
 * where MCA files one person in two capacities. A merge is meant to reduce duplicate
 * ROWS, never to reduce the FACTS on the surviving row.
 */
function person(over: Partial<VerifiedPerson>): VerifiedPerson {
  return {
    name: "Test Person",
    title: "Director",
    role: "current",
    since: "",
    emails: [],
    phones: [],
    linkedinUrl: "",
    source: "registry filing",
    evidence: "registry_filing",
    ...over,
  } as VerifiedPerson;
}

describe("identity preservation when merging two capacities of one person", () => {
  it("keeps the DIN when the row carrying it merges first", () => {
    // Verbatim shape from the register: the directorship carries the DIN, the
    // executive capacity does not, because only a directorship is issued one.
    const merged = dedupePeople([
      person({ name: "Deepinder Goyal", title: "Managing Director", din: "02613583" }),
      person({ name: "Deepinder Goyal", title: "CEO", din: undefined }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].din).toBe("02613583");
    // Both capacities remain legible; collapsing them into one title would lose the
    // fact that he holds the board seat as well as the executive role.
    expect(merged[0].title).toContain("Managing Director");
    expect(merged[0].title).toContain("CEO");
  });

  it("keeps the DIN when the row carrying it merges LAST", () => {
    // This ordering is the one that actually failed in production. Arrival order must
    // not decide whether an identifier survives.
    const merged = dedupePeople([
      person({ name: "Deepinder Goyal", title: "CEO", din: undefined }),
      person({ name: "Deepinder Goyal", title: "Managing Director", din: "02613583" }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].din).toBe("02613583");
  });

  it("does not overwrite one person's DIN with another's", () => {
    // The failure mode that makes a wrong merge worse than a duplicate row: a DIN
    // attached to the wrong name is a false statement about a real regulated identity.
    const merged = dedupePeople([
      person({ name: "Deepinder Goyal", din: "02613583" }),
      person({ name: "Deepinder Goyal", din: "99999999" }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].din).toBe("02613583");
  });

  it("upgrades evidence to the strongest tier regardless of merge order", () => {
    // A registry filing merging into a model guess must leave the row reading
    // 'registry_filing'. Previously the tier was whatever arrived last, so the badge
    // shown to the user depended on loop position rather than on the source.
    const merged = dedupePeople([
      person({ name: "Kaushik Dutta", evidence: "model", din: undefined }),
      person({
        name: "Kaushik Dutta",
        evidence: "registry_filing",
        din: "03328890",
        evidenceUrl: "https://www.tofler.in/company/L93030DL2010PLC198141",
      }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].evidence).toBe("registry_filing");
    expect(merged[0].evidenceUrl).toContain("tofler.in");
    expect(merged[0].din).toBe("03328890");
  });

  it("never downgrades evidence when a weaker source merges in second", () => {
    const merged = dedupePeople([
      person({ name: "Sutapa Banerjee", evidence: "registry_filing", din: "02844650" }),
      person({ name: "Sutapa Banerjee", evidence: "model" }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].evidence).toBe("registry_filing");
    expect(merged[0].din).toBe("02844650");
  });

  it("keeps genuinely different people apart", () => {
    // The guard that makes the above safe: a board with two people sharing a surname
    // is ordinary, and merging them would fabricate a person.
    const merged = dedupePeople([
      person({ name: "Deepinder Goyal", din: "02613583" }),
      person({ name: "Akshant Goyal", title: "CFO" }),
    ]);

    expect(merged).toHaveLength(2);
    expect(merged.find(p => p.name === "Akshant Goyal")?.din).toBeUndefined();
  });
});

/**
 * The register's own rows, verbatim from Tofler for CIN L93030DL2010PLC198141,
 * in the order the officer table returns them. Order matters: the DIN-bearing
 * Managing Director row precedes the DIN-less CEO row, which is precisely the
 * ordering that lost the DIN in production.
 */
describe("filed officers listed in multiple capacities", () => {
  const filedRows = [
    { designation: "Director", name: "Sutapa Banerjee", din: "02844650" },
    { designation: "Managing Director", name: "Deepinder Goyal", din: "02613583" },
    { designation: "CEO", name: "Deepinder Goyal", din: undefined },
    { designation: "CFO", name: "Akshant Goyal", din: undefined },
  ];

  it("collapses the capacities into one person keeping the DIN and both titles", () => {
    const merged = dedupePeople(
      filedRows.map(r =>
        person({ name: r.name, title: r.designation, din: r.din, evidence: "registry_filing" }),
      ),
    );

    expect(merged).toHaveLength(3);

    const dg = merged.find(p => p.name === "Deepinder Goyal");
    expect(dg).toBeDefined();
    // The identifier survives the DIN-less capacity arriving afterwards.
    expect(dg!.din).toBe("02613583");
    // Both capacities remain readable — a board seat and an executive role are
    // different facts, and showing only one understates the person's standing.
    expect(dg!.title).toMatch(/Managing Director/);
    expect(dg!.title).toMatch(/CEO/);

    // The CFO shares a surname with the MD and must stay a separate person.
    const ag = merged.find(p => p.name === "Akshant Goyal");
    expect(ag?.title).toBe("CFO");
    expect(ag?.din).toBeUndefined();
  });

  it("does not invent a DIN for a capacity the register issues none for", () => {
    // A Company Secretary holds no directorship, so no DIN exists. Fabricating or
    // borrowing one would assert a regulated identity that was never filed.
    const merged = dedupePeople([
      person({ name: "Sandhya Sethia", title: "Company Secretary", din: undefined }),
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].din).toBeUndefined();
  });
});
