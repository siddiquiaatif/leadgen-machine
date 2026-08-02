/**
 * Blank Industry/Location columns have two causes, and the UI must tell them
 * apart: a lead extracted before the pipeline collected company profile data
 * (fixable by re-running), versus a lead the newer pipeline already looked at
 * and honestly found nothing for (re-running would just burn calls).
 */
import { describe, expect, it } from "vitest";
import { hasProfileBlock, needsProfileRefresh } from "@shared/verifiedSummary";

const oldExtract = JSON.stringify({ legalName: "Acme", people: [] });
const newExtractFilled = JSON.stringify({
  legalName: "Acme",
  profile: { industry: "Logistics", location: "Chennai", companySize: "50-100" },
});
const newExtractEmpty = JSON.stringify({
  legalName: "Acme",
  profile: { industry: "", location: "", companySize: "" },
});

describe("hasProfileBlock", () => {
  it("detects the profile key regardless of whether its fields are filled", () => {
    expect(hasProfileBlock(newExtractFilled)).toBe(true);
    expect(hasProfileBlock(newExtractEmpty)).toBe(true);
  });

  it("returns false for pre-profile extracts and unparseable input", () => {
    expect(hasProfileBlock(oldExtract)).toBe(false);
    expect(hasProfileBlock("not json")).toBe(false);
    expect(hasProfileBlock("")).toBe(false);
    expect(hasProfileBlock(null)).toBe(false);
    expect(hasProfileBlock(undefined)).toBe(false);
  });
});

describe("needsProfileRefresh", () => {
  it("flags an old extract whose profile columns are blank", () => {
    expect(needsProfileRefresh({ verifiedExtract: oldExtract, industry: null, location: null })).toBe(true);
  });

  it("treats empty strings as blank, matching the live table", () => {
    // Production rows hold both NULL and '' for these columns.
    expect(needsProfileRefresh({ verifiedExtract: oldExtract, industry: "", location: "   " })).toBe(true);
  });

  it("does not flag an old extract whose columns were filled another way", () => {
    // CSV imports and manual entry populate these without extraction.
    expect(
      needsProfileRefresh({
        verifiedExtract: oldExtract,
        industry: "Logistics",
        location: "Chennai",
        companySize: "50-100",
      }),
    ).toBe(false);
  });

  it("does not flag leads the newer pipeline already processed", () => {
    // Blank here is an honest "nothing published", not a missing capability.
    expect(needsProfileRefresh({ verifiedExtract: newExtractEmpty, industry: "", location: "" })).toBe(false);
    expect(needsProfileRefresh({ verifiedExtract: newExtractFilled, industry: "Logistics", location: "Chennai" })).toBe(false);
  });

  it("does not flag leads that were never extracted", () => {
    // These already read as "Not extracted" elsewhere; a re-extract prompt here
    // would be noise on every un-extracted row in the table.
    expect(needsProfileRefresh({ verifiedExtract: null, industry: null, location: null })).toBe(false);
    expect(needsProfileRefresh({ verifiedExtract: "", industry: "", location: "" })).toBe(false);
  });
});
