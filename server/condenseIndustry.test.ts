import { describe, expect, it } from "vitest";
import { cleanProfileValue, condenseIndustry } from "./verifiedExtraction";

describe("condenseIndustry", () => {
  it("keeps a already-short industry phrase untouched", () => {
    expect(condenseIndustry("Snack food manufacturing")).toBe("Snack food manufacturing");
    expect(condenseIndustry("Road freight & logistics")).toBe("Road freight & logistics");
  });

  it("keeps only the primary activity when the model returns a list", () => {
    // Real output observed from a live run on lead 360004.
    const long = "Road transportation, parcel services, household shifting, and mini truck rentals";
    expect(condenseIndustry(long)).toBe("Road transportation");
  });

  it("splits on 'and' when the phrase is over the word cap", () => {
    // 6 words == the cap, so this one is legitimately kept whole.
    expect(condenseIndustry("Speciality chemicals manufacturing and industrial distribution")).toBe(
      "Speciality chemicals manufacturing and industrial distribution",
    );
    // 8 words → over the cap, so the leading activity wins.
    expect(condenseIndustry("Speciality chemicals manufacturing and industrial chemical product distribution services")).toBe(
      "Speciality chemicals manufacturing",
    );
  });

  it("word-caps a long phrase that has no natural break", () => {
    const result = condenseIndustry("integrated end to end multimodal supply chain execution services");
    expect(result.split(" ").length).toBeLessThanOrEqual(6);
  });

  it("still rejects model non-answers so the column shows an honest dash", () => {
    for (const v of ["Unknown", "N/A", "not specified", "—", ""]) {
      expect(condenseIndustry(v)).toBe("");
    }
  });

  it("does not fabricate a value from whitespace", () => {
    expect(condenseIndustry("   ")).toBe("");
  });

  it("leaves location/size cleaning unchanged (no condensing there)", () => {
    // Location legitimately needs the full "city, state, country" form.
    expect(cleanProfileValue("Rajkot, Gujarat, India", 255)).toBe("Rajkot, Gujarat, India");
    expect(cleanProfileValue("1-10 employees", 100)).toBe("1-10 employees");
  });
});
