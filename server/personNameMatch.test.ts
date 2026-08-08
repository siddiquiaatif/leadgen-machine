import { describe, it, expect } from "vitest";
import { nameTokens, exactNameKey, isSamePersonVariant, findPersonKey } from "./personNameMatch";
import { dedupePeople } from "./verifiedExtraction";
import type { VerifiedPerson } from "./verifiedExtraction";

function person(name: string, over: Partial<VerifiedPerson> = {}): VerifiedPerson {
  return {
    name,
    title: "",
    role: "current",
    since: "",
    emails: [],
    phones: [],
    linkedinUrl: "",
    source: "test",
    evidence: "model",
    ...over,
  } as VerifiedPerson;
}

describe("nameTokens", () => {
  it("strips honorifics and punctuation", () => {
    expect(nameTokens("Mr. Tarun Sanjay Mehta")).toEqual(["tarun", "sanjay", "mehta"]);
    expect(nameTokens("Dr Neelam Dhawan")).toEqual(["neelam", "dhawan"]);
  });
});

describe("isSamePersonVariant", () => {
  it("merges a dropped middle name — the actual registry-vs-usage case", () => {
    expect(isSamePersonVariant("Tarun Mehta", "Tarun Sanjay Mehta")).toBe(true);
    expect(isSamePersonVariant("Swapnil Babanlal Jain", "Swapnil Jain")).toBe(true);
  });

  it("does NOT merge different people who share a surname", () => {
    // A board with two Mehtas is ordinary; merging them would invent a person.
    expect(isSamePersonVariant("Tarun Mehta", "Sanjay Mehta")).toBe(false);
  });

  it("does NOT merge on first name alone", () => {
    expect(isSamePersonVariant("Tarun Mehta", "Tarun Sood")).toBe(false);
  });

  it("refuses single-token names, which carry too little information", () => {
    expect(isSamePersonVariant("Mehta", "Tarun Sanjay Mehta")).toBe(false);
    expect(isSamePersonVariant("Tarun", "Tarun Mehta")).toBe(false);
  });

  it("requires middle tokens to be a subsequence, not any reordering", () => {
    expect(isSamePersonVariant("Ram Kumar Singh", "Ram Singh Kumar")).toBe(false);
  });
});

describe("findPersonKey", () => {
  it("prefers an exact key over a variant match", () => {
    const entries: [string, string][] = [
      ["tarunmehta", "Tarun Mehta"],
      ["tarunsanjaymehta", "Tarun Sanjay Mehta"],
    ];
    expect(findPersonKey("Tarun Mehta", entries)).toBe("tarunmehta");
  });

  it("returns undefined when two candidates match, rather than guessing", () => {
    // Guessing here would attach one director's DIN to another's name.
    const entries: [string, string][] = [
      ["tarunkmehta", "Tarun K Mehta"],
      ["tarunsanjaymehta", "Tarun Sanjay Mehta"],
    ];
    expect(findPersonKey("Tarun Mehta", entries)).toBeUndefined();
  });

  it("finds the single variant match", () => {
    const entries: [string, string][] = [["tarunsanjaymehta", "Tarun Sanjay Mehta"]];
    expect(findPersonKey("Tarun Mehta", entries)).toBe("tarunsanjaymehta");
  });
});

describe("dedupePeople with name variants", () => {
  it("collapses the Ather duplicate: filed full name + model short name", () => {
    const out = dedupePeople([
      person("Tarun Sanjay Mehta", { title: "Whole-time Director", evidence: "registry_filing", din: "06392463" }),
      person("Tarun Mehta", { title: "Co-founder and CEO", role: "both" }),
    ]);
    expect(out).toHaveLength(1);
    // The fuller legal spelling wins — it is the name the DIN is issued against.
    expect(out[0].name).toBe("Tarun Sanjay Mehta");
    expect(out[0].din).toBe("06392463");
    // Both capacities are retained rather than one overwriting the other.
    expect(out[0].role).toBe("both");
    expect(out[0].title).toContain("Whole-time Director");
    expect(out[0].title).toContain("Co-founder and CEO");
  });

  it("keeps two genuinely different directors who share a surname", () => {
    const out = dedupePeople([
      person("Tarun Sanjay Mehta", { evidence: "registry_filing" }),
      person("Sanjay Nayak", { evidence: "registry_filing" }),
    ]);
    expect(out).toHaveLength(2);
  });

  it("still merges exact duplicates", () => {
    const out = dedupePeople([person("Neelam Dhawan"), person("Neelam Dhawan")]);
    expect(out).toHaveLength(1);
  });
});
