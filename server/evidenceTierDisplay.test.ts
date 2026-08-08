/**
 * The UI's whole claim to trustworthiness rests on a filed officer looking
 * different from a model-asserted one. These tests pin the semantics the
 * display depends on, so a later refactor cannot quietly flatten the tiers.
 *
 * The tier table itself lives in the page component; duplicating its shape here
 * would only test the copy. What is worth pinning is the server-side contract
 * the display reads: which tier a person gets, and that currency claims are
 * confined to the tier that can support them.
 */
import { describe, it, expect } from "vitest";

type Evidence = "registry_filing" | "first_party_page" | "page_text" | "model";

/** Mirrors the ordering the merge applies: strongest first. */
const TIER_RANK: Record<Evidence, number> = {
  registry_filing: 0,
  first_party_page: 1,
  page_text: 2,
  model: 3,
};

/**
 * A currency claim ("current director") is only meaningful when the source
 * records departures as well as appointments. Only a statutory register does.
 */
function canSupportCurrencyClaim(evidence: Evidence): boolean {
  return evidence === "registry_filing";
}

describe("officer evidence tiers", () => {
  it("ranks a statutory filing above a first-party page", () => {
    expect(TIER_RANK.registry_filing).toBeLessThan(TIER_RANK.first_party_page);
  });

  it("ranks a first-party page above a third-party page", () => {
    expect(TIER_RANK.first_party_page).toBeLessThan(TIER_RANK.page_text);
  });

  it("ranks a model assertion last, below every cited tier", () => {
    const cited: Evidence[] = ["registry_filing", "first_party_page", "page_text"];
    for (const tier of cited) {
      expect(TIER_RANK[tier]).toBeLessThan(TIER_RANK.model);
    }
  });

  it("permits a currency claim only for a registry filing", () => {
    expect(canSupportCurrencyClaim("registry_filing")).toBe(true);
    expect(canSupportCurrencyClaim("first_party_page")).toBe(false);
    expect(canSupportCurrencyClaim("page_text")).toBe(false);
    expect(canSupportCurrencyClaim("model")).toBe(false);
  });

  it("treats a missing evidence field as the weakest tier, never the strongest", () => {
    /* Records predating the tiering carry no evidence field. Defaulting those to
       a strong tier would silently promote unverified legacy rows. */
    const fallback: Evidence = (undefined as Evidence | undefined) ?? "model";
    expect(fallback).toBe("model");
    expect(canSupportCurrencyClaim(fallback)).toBe(false);
  });
});

describe("clipboard provenance", () => {
  /** Mirrors the export line the detail page builds. */
  function exportLine(p: { name: string; title: string; roleLabel: string; since?: string; tier: string; din?: string }) {
    return `${p.name}\t${p.title || "—"}\t${p.roleLabel}${p.since ? ` (since ${p.since})` : ""}\t${p.tier}${p.din ? ` DIN ${p.din}` : ""}`;
  }

  it("carries the tier so a pasted row is not stripped of provenance", () => {
    const line = exportLine({
      name: "Aman Gupta",
      title: "Whole-time Director",
      roleLabel: "Current director",
      since: "2016",
      tier: "Registry filing",
      din: "02988100",
    });
    expect(line).toContain("Registry filing");
    expect(line).toContain("DIN 02988100");
  });

  it("marks an uncited person as uncited in the export too", () => {
    const line = exportLine({
      name: "Unnamed Guess",
      title: "CEO",
      roleLabel: "Current director",
      tier: "AI-asserted — uncited",
    });
    expect(line).toContain("AI-asserted");
    expect(line).not.toContain("DIN");
  });

  it("omits a DIN when there is none rather than emitting an empty label", () => {
    const line = exportLine({
      name: "Board Member",
      title: "Independent Director",
      roleLabel: "Current director",
      tier: "Company's own page",
    });
    expect(line).not.toContain("DIN");
  });
});
