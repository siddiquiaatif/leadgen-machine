import { describe, expect, it } from "vitest";
import { needsProfileRefresh } from "@shared/verifiedSummary";

/**
 * The "re-extract all stale" button queues exactly the leads the table marks
 * RE-EXTRACT, because both sides call `needsProfileRefresh`. These tests pin the
 * predicate's behaviour so the button can never start queueing leads that
 * re-extraction cannot improve — each wasted lead costs ~40s of real work.
 */

const oldExtract = JSON.stringify({ contacts: [{ email: "a@b.com" }] });
const newExtract = JSON.stringify({ contacts: [], profile: { industry: null } });

describe("stale re-extract selection", () => {
  it("selects a lead whose extract predates the profile block and has a blank column", () => {
    expect(needsProfileRefresh({
      verifiedExtract: oldExtract,
      industry: null,
      location: "Nagpur",
      companySize: "1-10 employees",
    })).toBe(true);
  });

  it("treats an empty string as blank, not as a filled value", () => {
    // The live table holds both NULL and '' for these columns; only checking for
    // null would silently skip half the genuinely stale rows.
    expect(needsProfileRefresh({
      verifiedExtract: oldExtract,
      industry: "   ",
      location: "Rajkot",
      companySize: "11-50 employees",
    })).toBe(true);
  });

  it("does NOT select a lead already extracted by the current pipeline", () => {
    // This is the asymmetry that matters: the new pipeline ran and honestly found
    // nothing. Re-running burns ~40s to learn the same nothing, so the sweep must
    // leave it alone even though its columns are blank.
    expect(needsProfileRefresh({
      verifiedExtract: newExtract,
      industry: null,
      location: null,
      companySize: null,
    })).toBe(false);
  });

  it("does NOT select a lead whose profile columns are all filled", () => {
    expect(needsProfileRefresh({
      verifiedExtract: oldExtract,
      industry: "Snack food manufacturing",
      location: "Rajkot, Gujarat, India",
      companySize: "500+ employees",
    })).toBe(false);
  });

  it("does NOT select a lead that was never extracted", () => {
    // Never-extracted leads belong to the normal Extract action, not the stale
    // sweep — otherwise the button's count would balloon far past what it claims.
    expect(needsProfileRefresh({
      verifiedExtract: null,
      industry: null,
      location: null,
      companySize: null,
    })).toBe(false);
    expect(needsProfileRefresh({
      verifiedExtract: "   ",
      industry: null,
      location: null,
      companySize: null,
    })).toBe(false);
  });

  it("survives an unparseable extract without claiming the lead is fresh", () => {
    // Corrupt JSON cannot prove a profile block exists, so the lead stays
    // eligible rather than being silently dropped from the sweep forever.
    expect(needsProfileRefresh({
      verifiedExtract: "{not valid json",
      industry: null,
      location: null,
      companySize: null,
    })).toBe(true);
  });

  it("counts the stale subset of a mixed list, matching what the button reports", () => {
    const rows = [
      { id: 1, verifiedExtract: oldExtract, industry: null, location: null, companySize: null },
      { id: 2, verifiedExtract: newExtract, industry: null, location: null, companySize: null },
      { id: 3, verifiedExtract: oldExtract, industry: "Logistics", location: "Pune", companySize: "1-10 employees" },
      { id: 4, verifiedExtract: oldExtract, industry: "Retail", location: "", companySize: "1-10 employees" },
    ];
    expect(rows.filter(needsProfileRefresh).map(r => r.id)).toEqual([1, 4]);
  });
});
