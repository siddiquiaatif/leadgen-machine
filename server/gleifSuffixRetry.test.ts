import { describe, it, expect } from "vitest";
import { stripLegalForm } from "./registry/gleif";

/**
 * Regression cover for the defect the Ather re-extract exposed: a stored lead
 * name carrying a stale legal form ("Ather Energy Private Limited" after the
 * company became "Limited" at IPO) matched nothing in GLEIF's exact-name index,
 * so no LEI, no CIN, and therefore no filed officers.
 */
describe("stripLegalForm", () => {
  it("strips the Indian private-limited suffix that broke Ather", () => {
    expect(stripLegalForm("Ather Energy Private Limited")).toBe("Ather Energy");
  });

  it("strips a plain Limited", () => {
    expect(stripLegalForm("Zomato Limited")).toBe("Zomato");
    expect(stripLegalForm("Tata Consultancy Services Limited")).toBe(
      "Tata Consultancy Services",
    );
  });

  it("strips stacked suffixes down to the trading name", () => {
    expect(stripLegalForm("Example Holdings Private Limited")).toBe("Example");
  });

  it("handles US and European legal forms", () => {
    expect(stripLegalForm("Acme Inc")).toBe("Acme");
    expect(stripLegalForm("Acme Corp")).toBe("Acme");
    expect(stripLegalForm("Beispiel GmbH")).toBe("Beispiel");
    expect(stripLegalForm("Exemple SA")).toBe("Exemple");
  });

  it("returns undefined when there is no legal form to strip", () => {
    // No retry should be attempted — it would just burn a second API call.
    expect(stripLegalForm("Nykaa")).toBeUndefined();
    expect(stripLegalForm("Freshworks")).toBeUndefined();
  });

  it("does not treat a suffix appearing inside a word as a suffix", () => {
    // "Limitless" contains "limit" but is not "Limited"; a substring match
    // would corrupt the name into "Limitless Ventures" -> "Limitl".
    expect(stripLegalForm("Limitless Ventures")).toBeUndefined();
    expect(stripLegalForm("Incorporating Ideas")).toBeUndefined();
  });

  it("does not reduce a name below a searchable length", () => {
    // "AB Limited" would leave "AB" — two characters cannot identify a company
    // and GLEIF would return a crowd, so no retry is worth making.
    expect(stripLegalForm("AB Limited")).toBeUndefined();
  });

  it("keeps a single-token trading name that is genuinely the company", () => {
    // Contrast with the case above: "Zomato" is short but real.
    expect(stripLegalForm("Zomato Private Limited")).toBe("Zomato");
  });

  it("tidies a trailing comma left behind by stripping", () => {
    expect(stripLegalForm("Acme, Inc.")).toBe("Acme, Inc");
  });

  it("is idempotent on an already-stripped name", () => {
    const once = stripLegalForm("Ather Energy Private Limited");
    expect(once).toBe("Ather Energy");
    expect(stripLegalForm(once!)).toBeUndefined();
  });

  it("tolerates blank input", () => {
    expect(stripLegalForm("")).toBeUndefined();
    expect(stripLegalForm("   ")).toBeUndefined();
  });
});

