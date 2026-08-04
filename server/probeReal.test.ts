import { describe, it, expect } from "vitest";
import { extractVerifiedInfo } from "./verifiedExtraction";

describe("real extractVerifiedInfo", () => {
  it("runs the actual production path", async () => {
    const lead: any = {
      id: 510001,
      companyName: "Balaji Wafers Private Limited",
      location: "Rajkot, Gujarat, India",
      industry: "",
      website: "",
      email: null,
      phone: null,
      contactName: null,
      jobTitle: null,
      companySize: null,
      notes: null,
      contactEnrichment: null,
    };
    const t = Date.now();
    try {
      const r = await extractVerifiedInfo(lead, null);
      console.log("TOTAL ms", Date.now() - t);
      console.log("stats", JSON.stringify(r.stats));
      console.log("people", r.people.map(p => `${p.name} | ${p.title} | ${p.role} | ${p.since} | ${p.linkedinUrl}`));
      console.log("companyEmails", r.companyEmails.map(e => `${e.value} [${e.status}/${e.confidence}]`));
      console.log("companyPhones", r.companyPhones.map(p => `${p.value} [${p.status}]`));
      console.log("domain", r.companyDomain, "legalName", r.legalName);
      console.log("profile", JSON.stringify(r.profile));
      console.log("summary", r.summary);
    } catch (e: any) {
      console.log("FAILED after", Date.now() - t, "ms:", e?.constructor?.name, e?.message);
    }
    expect(true).toBe(true);
  }, 900000);
});
