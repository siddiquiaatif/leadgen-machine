import { describe, it, expect } from "vitest";
import { appRouter } from "./routers";
import { GRADE_LABELS, type DeliverabilityGrade } from "./deliverability";

/**
 * These tests guard the *contract* the UI relies on. The rule they exist to
 * protect: nothing may ever present a mailbox as proven unless a real send
 * proved it. If someone later adds an SMTP-probe shortcut or renames a grade,
 * these fail loudly.
 */
describe("deliverability router contract", () => {
  it("exposes the namespace on the app router", () => {
    const procedures = Object.keys((appRouter as any)._def.procedures ?? {});
    const names = procedures.filter(p => p.startsWith("deliverability."));
    expect(names).toContain("deliverability.check");
    expect(names).toContain("deliverability.peek");
    expect(names).toContain("deliverability.suppressed");
    expect(names).toContain("deliverability.stats");
  });

  it("labels every grade, and only the confirmed grades claim proof", () => {
    const grades = Object.keys(GRADE_LABELS) as DeliverabilityGrade[];
    // Every grade must have a non-empty human label.
    for (const g of grades) {
      expect(GRADE_LABELS[g].length).toBeGreaterThan(0);
    }
    // Only these two grades are allowed to assert the mailbox question is settled.
    const provenGrades = grades.filter(g => g.startsWith("confirmed_"));
    expect(provenGrades.sort()).toEqual(["confirmed_deliverable", "confirmed_invalid"]);
  });

  it("never uses the word verified for a DNS-only grade", () => {
    // "Verified" was the original overstatement this whole feature exists to fix.
    const dnsGrades = (Object.keys(GRADE_LABELS) as DeliverabilityGrade[])
      .filter(g => !g.startsWith("confirmed_"));
    for (const g of dnsGrades) {
      expect(GRADE_LABELS[g].toLowerCase()).not.toContain("verified");
    }
  });
});
