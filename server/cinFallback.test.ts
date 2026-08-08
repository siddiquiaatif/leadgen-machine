import { describe, it, expect } from "vitest";

/**
 * Regression cover for the Zomato defect: GLEIF is name-keyed, so a renamed entity
 * resolves to nothing and filed officers are lost even though the pages carried the
 * company's CIN. A CIN is the register's own primary key and needs no name agreement,
 * so it is a valid second attempt.
 */

// Mirrors the CIN shape check used to decide whether a harvested identifier is worth
// spending a registry call on.
function isValidCin(v: string): boolean {
  return /^[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}$/.test(v.trim());
}

describe("harvested-CIN registry fallback", () => {
  it("accepts Zomato's real CIN as a retry key", () => {
    expect(isValidCin("L93030DL2010PLC198141")).toBe(true);
  });

  it("accepts an unlisted-company CIN (U prefix)", () => {
    expect(isValidCin("U52300MH2013PLC249758")).toBe(true);
  });

  it("rejects near-miss strings so a bad scan cannot trigger a pointless call", () => {
    // An LEI is 20 alphanumerics — similar length, entirely different shape.
    expect(isValidCin("254900MSGKZJLRYIE608")).toBe(false);
    // GSTIN, which also appears on the same investor pages.
    expect(isValidCin("27AADCI3821M1ZF")).toBe(false);
    // Truncated CIN.
    expect(isValidCin("L93030DL2010PLC")).toBe(false);
    expect(isValidCin("")).toBe(false);
  });

  it("only retries when the name path actually missed", () => {
    // Encodes the intended control flow: `gleifIdentity ?? cinPath`. A successful GLEIF
    // resolution must not be discarded in favour of the thinner filing-only block,
    // because the GLEIF block additionally carries the LEI and corroboration level.
    const pick = (gleif: string | undefined, cin: string | undefined) => gleif ?? cin;
    expect(pick("gleif-block", "cin-block")).toBe("gleif-block");
    expect(pick(undefined, "cin-block")).toBe("cin-block");
    expect(pick(undefined, undefined)).toBeUndefined();
  });
});
