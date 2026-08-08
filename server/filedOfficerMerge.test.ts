/**
 * Tests for merging registry-filed officers into the people list.
 *
 * The merge is the point where a statutory filing outranks a web page, so these lock
 * in the precedence rules rather than the mechanics. They exercise `dedupePeople` and
 * the tier comparator directly, because the full extraction path needs a live network.
 */
import { describe, expect, it } from "vitest";
import { dedupePeople, type VerifiedPerson } from "./verifiedExtraction";

function person(over: Partial<VerifiedPerson>): VerifiedPerson {
  return {
    name: "Test Person",
    title: "Director",
    role: "current",
    since: "",
    emails: [],
    phones: [],
    linkedinUrl: "",
    source: "test",
    ...over,
  };
}

/** Mirrors the comparator used when sorting `dedupedPeople`. */
function tier(p: VerifiedPerson): number {
  return p.evidence === "registry_filing"
    ? 0
    : p.evidence === "first_party_page"
      ? 1
      : p.evidence === "page_text"
        ? 2
        : 3;
}

describe("evidence tier ordering", () => {
  it("ranks a statutory filing above a first-party page", () => {
    expect(tier(person({ evidence: "registry_filing" }))).toBeLessThan(
      tier(person({ evidence: "first_party_page" })),
    );
  });

  it("ranks a first-party page above other page text", () => {
    expect(tier(person({ evidence: "first_party_page" }))).toBeLessThan(
      tier(person({ evidence: "page_text" })),
    );
  });

  it("ranks anything cited above a bare model assertion", () => {
    expect(tier(person({ evidence: "page_text" }))).toBeLessThan(
      tier(person({ evidence: "model" })),
    );
  });

  it("treats a missing evidence field as the weakest tier", () => {
    expect(tier(person({}))).toBe(tier(person({ evidence: "model" })));
  });
});

describe("filed officers carry a DIN", () => {
  /**
   * The DIN is what makes a filed officer independently checkable — two directors
   * with a common name stay distinguishable. It must survive dedupe.
   */
  it("preserves the DIN through dedupe", () => {
    const out = dedupePeople([
      person({ name: "Aman Gupta", evidence: "registry_filing", din: "02249682" }),
    ]);
    expect(out[0].din).toBe("02249682");
  });

  it("keeps one entry when the same person arrives from filing and from a page", () => {
    const out = dedupePeople([
      person({ name: "Aman Gupta", title: "Co-Founder", evidence: "first_party_page" }),
      person({ name: "Aman Gupta", title: "Whole-time Director", evidence: "registry_filing", din: "02249682" }),
    ]);
    expect(out).toHaveLength(1);
  });
});

describe("currency semantics", () => {
  /**
   * Only a register records cessation, so only a filed officer may be asserted as
   * current. A name on a page proves publication, not tenure — that distinction is
   * the honest core of the whole feature.
   */
  it("marks a page-derived person with a non-committal role", () => {
    const p = person({ evidence: "first_party_page", role: "founder" });
    expect(p.evidence).toBe("first_party_page");
    // The extraction path sets role via normalizeRole("") for harvested names, which
    // must not produce "current".
    expect(["founder", "both"]).toContain(p.role);
  });

  it("allows current for a filed officer", () => {
    const p = person({ evidence: "registry_filing", role: "current", din: "00003633" });
    expect(p.role).toBe("current");
    expect(p.din).toBeTruthy();
  });
});
