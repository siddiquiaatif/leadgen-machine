import { describe, expect, it } from "vitest";
import { displayLegalForm, elfLabel } from "./registry/elfCodes";

/**
 * Each expected label below was read from GLEIF's own ELF endpoint, not from
 * memory. That distinction is the point of the test: the first version of the map
 * was written from recall and more than half its entries were wrong.
 */
describe("ELF code mapping", () => {
  it("maps the Indian forms this pipeline actually resolves", () => {
    expect(elfLabel("DDKQ")).toBe("Public Limited Company");
    expect(elfLabel("I47Z")).toBe("One Person Company");
    expect(elfLabel("A0PS")).toBe("Partnership Firm");
  });

  it("maps common US and UK forms", () => {
    expect(elfLabel("XTIQ")).toBe("Corporation");
    expect(elfLabel("HZEH")).toBe("Limited Liability Company");
    expect(elfLabel("H0PO")).toBe("Private Limited Company");
  });

  it("does not confuse a German cooperative with a stock corporation", () => {
    // AZFE was mislabelled "Aktiengesellschaft" in the hand-written version. It is
    // a registered cooperative — a different legal entity with different liability.
    expect(elfLabel("AZFE")).toBe("Eingetragene Genossenschaft");
    expect(elfLabel("AZFE")).not.toContain("Aktiengesellschaft");
  });

  it("is case and whitespace insensitive", () => {
    expect(elfLabel(" ddkq ")).toBe("Public Limited Company");
  });

  it("returns undefined for unknown codes rather than guessing", () => {
    expect(elfLabel("ZZZZ")).toBeUndefined();
    expect(elfLabel("")).toBeUndefined();
    expect(elfLabel(null)).toBeUndefined();
  });
});

describe("displayLegalForm", () => {
  it("labels an unmapped code as a code instead of presenting it as a form", () => {
    // The failure this prevents: "ZZZZ" rendered in a company-size field, which a
    // user reads as data rather than as an unresolved identifier.
    expect(displayLegalForm("ZZZZ")).toBe("Registry legal form code ZZZZ");
  });

  it("passes an already-human legal form through untouched", () => {
    expect(displayLegalForm("Private limited company")).toBe("Private limited company");
  });

  it("returns empty for empty input", () => {
    expect(displayLegalForm("")).toBe("");
    expect(displayLegalForm(undefined)).toBe("");
  });

  it("never returns a bare four-character code", () => {
    for (const code of ["DDKQ", "XTIQ", "ZZZZ", "9U6F"]) {
      expect(displayLegalForm(code)).not.toBe(code);
    }
  });
});
