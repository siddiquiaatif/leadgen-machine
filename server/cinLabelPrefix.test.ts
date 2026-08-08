import { describe, it, expect } from "vitest";
import { isValidCin } from "./toflerAdapter";

/**
 * The contact harvester emits registry identifiers with the kind inline in the value —
 * `CIN L93030DL2010PLC198141`, `GSTIN 07AAACZ...` — rather than as a `{kind, value}`
 * pair. Any consumer that shape-checks the raw string silently rejects every candidate.
 *
 * This was a real, measured defect: Zomato Limited (renamed Eternal Limited) published
 * its CIN in plain text on its investor page, the harvester found it, and the registry
 * fallback still never fired because `isValidCin("CIN L930...")` is false. The lead
 * ended up with Wikipedia-derived directors including one who left in 2018.
 */
const stripLabel = (v: string) => v.replace(/^(?:CIN|GSTIN|VAT|LEI)\s+/i, "").trim();

describe("registry identifier label prefix", () => {
  it("rejects the harvester's raw labelled value, which is why stripping is required", () => {
    expect(isValidCin("CIN L93030DL2010PLC198141")).toBe(false);
  });

  it("accepts the same CIN once the label is stripped", () => {
    expect(isValidCin(stripLabel("CIN L93030DL2010PLC198141"))).toBe(true);
  });

  it("strips every label kind the harvester emits", () => {
    expect(stripLabel("CIN L93030DL2010PLC198141")).toBe("L93030DL2010PLC198141");
    expect(stripLabel("GSTIN 27AADCI3821M1ZF")).toBe("27AADCI3821M1ZF");
    expect(stripLabel("LEI 254900MSGKZJLRYIE608")).toBe("254900MSGKZJLRYIE608");
    expect(stripLabel("VAT GB123456789")).toBe("GB123456789");
  });

  it("is case insensitive, since page text casing is not guaranteed", () => {
    expect(stripLabel("cin L93030DL2010PLC198141")).toBe("L93030DL2010PLC198141");
  });

  it("leaves an unlabelled value untouched", () => {
    expect(stripLabel("L93030DL2010PLC198141")).toBe("L93030DL2010PLC198141");
    expect(isValidCin(stripLabel("L93030DL2010PLC198141"))).toBe(true);
  });

  it("does not strip a bare word that merely starts with a label's letters", () => {
    // `CINEMA` must not lose its first three characters.
    expect(stripLabel("CINEMA123")).toBe("CINEMA123");
  });
});

