import { describe, expect, it } from "vitest";
import { hasRegistryBlock, needsProfileRefresh, needsRegistryRefresh } from "@shared/verifiedSummary";

/**
 * The re-extract sweep decides whether to spend ~40s of a user's quota on a
 * lead. These tests pin the two things that make that decision defensible:
 * the marker genuinely dates an extract, and a thin-but-current extract is
 * left alone rather than re-run forever.
 */

// A minimal extract carrying contacts, in the shape verifiedSummary reads.
function extract(opts: {
  registry?: boolean;
  phones?: string[];
  emails?: string[];
  people?: { name: string }[];
}): string {
  const body: Record<string, unknown> = {
    // Company-level contacts live under companyPhones/companyEmails; the bare
    // `phones`/`emails` keys are per-person, so a fixture using them counts zero.
    // Phones are additionally gated on status === "verified", not a boolean flag.
    companyPhones: (opts.phones ?? []).map(value => ({ value, source: "https://x.test", status: "verified" })),
    companyEmails: (opts.emails ?? []).map(value => ({ value, source: "https://x.test", status: "verified" })),
    people: opts.people ?? [],
  };
  // The marker is presence, not truthiness: an extract that looked and found
  // nothing still writes the key, and must not be treated as pre-registry.
  if (opts.registry) body.registry = null;
  return JSON.stringify(body);
}

describe("hasRegistryBlock", () => {
  it("treats a null registry value as present, since looking-and-finding-nothing still dates the extract", () => {
    expect(hasRegistryBlock(JSON.stringify({ registry: null }))).toBe(true);
  });

  it("returns false for an extract with no registry key at all", () => {
    expect(hasRegistryBlock(JSON.stringify({ phones: [] }))).toBe(false);
  });

  it("returns false rather than throwing on malformed JSON", () => {
    expect(hasRegistryBlock("{not json")).toBe(false);
  });

  it("returns false for empty or missing input", () => {
    expect(hasRegistryBlock("")).toBe(false);
    expect(hasRegistryBlock(null)).toBe(false);
    expect(hasRegistryBlock(undefined)).toBe(false);
  });
});

describe("needsRegistryRefresh", () => {
  it("flags the Zomato case: pre-registry extract with founders but no phone or email", () => {
    const lead = {
      verifiedExtract: extract({ people: [{ name: "Deepinder Goyal" }] }),
      website: "zomato.com",
    };
    expect(needsRegistryRefresh(lead)).toBe(true);
  });

  it("does NOT flag a current-pipeline extract even when it is empty", () => {
    // The pipeline already looked with registry access. Re-running would spend
    // quota to reconfirm an honest empty.
    const lead = { verifiedExtract: extract({ registry: true }), website: "x.test" };
    expect(needsRegistryRefresh(lead)).toBe(false);
  });

  it("does NOT flag a pre-registry extract that is already complete", () => {
    const lead = {
      verifiedExtract: extract({
        phones: ["+91 22 6210 2400"],
        emails: ["info@x.test"],
        people: [{ name: "A Director" }],
      }),
      website: "x.test",
    };
    expect(needsRegistryRefresh(lead)).toBe(false);
  });

  it("flags a partial pre-registry extract missing only officers", () => {
    const lead = {
      verifiedExtract: extract({ phones: ["+91 22 6210 2400"], emails: ["info@x.test"] }),
      website: "x.test",
    };
    expect(needsRegistryRefresh(lead)).toBe(true);
  });

  it("does not flag a lead that was never extracted", () => {
    // Never-extracted leads belong to the extract queue, not the re-extract
    // sweep; counting them here would double-report the same work.
    expect(needsRegistryRefresh({ verifiedExtract: null, website: "x.test" })).toBe(false);
    expect(needsRegistryRefresh({ verifiedExtract: "   ", website: "x.test" })).toBe(false);
  });
});

describe("sweep union semantics", () => {
  it("catches a lead stale for registry reasons that the profile predicate misses", () => {
    // This is the regression the union fixes: judged by profile alone this row
    // looks settled, yet it predates registry retrieval and has no contacts.
    const lead = {
      verifiedExtract: extract({ people: [{ name: "Deepinder Goyal" }] }),
      website: "zomato.com",
      industry: "Food delivery",
      location: "Gurugram, Haryana, India",
      companySize: "5000+",
    };
    expect(needsProfileRefresh(lead)).toBe(false);
    expect(needsRegistryRefresh(lead)).toBe(true);
    expect(needsProfileRefresh(lead) || needsRegistryRefresh(lead)).toBe(true);
  });
});
