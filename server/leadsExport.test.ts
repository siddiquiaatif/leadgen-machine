import { describe, expect, it } from "vitest";
import { buildLeadsWorkbookRows, type ExportableLead } from "../client/src/lib/leadsExport";

const extract = JSON.stringify({
  companyDomain: "https://www.acme.co.uk/about",
  legalName: "Acme Trading Limited",
  people: [
    {
      name: "Priya Raman",
      title: "Managing Director",
      role: "current",
      since: "2019",
      source: "Companies House",
      emails: [
        { value: "Priya@acme.co.uk", confidence: "mailbox_confirmed", onCompanyDomain: true, isRoleAddress: false },
      ],
      phones: [{ normalized: "+44 20 7946 0001", status: "verified", kind: "mobile" }],
    },
    { name: "John Ford", title: "Founder", role: "founder", since: "2004", emails: [], phones: [] },
  ],
  companyEmails: [
    { value: "info@acme.co.uk", confidence: "domain_only", isRoleAddress: true, onCompanyDomain: true },
  ],
  companyPhones: [
    { value: "020 7946 0999", normalized: "+44 20 7946 0999", status: "verified", kind: "landline" },
    { value: "bogus", status: "invalid", kind: "unknown" },
  ],
  extractedAt: 1_760_000_000_000,
});

const lead: ExportableLead = {
  companyName: "Acme Trading",
  contactName: "Priya Raman",
  jobTitle: "MD",
  email: "priya@acme.co.uk",
  phone: "020 7946 0001",
  website: "acme.co.uk",
  source: "places",
  sourceDetail: "Places — rating 4.6 (120 reviews)",
  stage: "researched",
  scoreLabel: "hot",
  scoreValue: 88,
  verifiedExtract: extract,
  verifiedExtractStatus: "done",
};

describe("buildLeadsWorkbookRows", () => {
  it("writes a header row plus one row per lead", () => {
    const { leadRows } = buildLeadsWorkbookRows([lead, { ...lead, companyName: "Beta Ltd", verifiedExtract: null }]);
    expect(leadRows).toHaveLength(3);
    expect(leadRows[0][0]).toBe("Company");
    expect(leadRows[1][0]).toBe("Acme Trading");
    expect(leadRows[2][0]).toBe("Beta Ltd");
  });

  it("flattens the two management members with the current director first", () => {
    const { leadRows } = buildLeadsWorkbookRows([lead]);
    const header = leadRows[0] as string[];
    const row = leadRows[1];
    expect(row[header.indexOf("Management 1")]).toContain("Priya Raman");
    expect(row[header.indexOf("Management 1")]).toContain("Current");
    expect(row[header.indexOf("Management 2")]).toContain("John Ford");
  });

  it("states email confidence rather than implying every address is verified", () => {
    const { leadRows } = buildLeadsWorkbookRows([lead]);
    const header = leadRows[0] as string[];
    const row = leadRows[1];
    expect(row[header.indexOf("Email 1")]).toBe("priya@acme.co.uk (Mailbox confirmed)");
    expect(row[header.indexOf("Email 2")]).toBe("info@acme.co.uk (Domain accepts mail; mailbox unproven)");
  });

  it("keeps only verified phones and labels the line type", () => {
    const { leadRows } = buildLeadsWorkbookRows([lead]);
    const header = leadRows[0] as string[];
    const row = leadRows[1];
    expect(row[header.indexOf("Verified phone 1")]).toBe("+44 20 7946 0001 (mobile)");
    expect(row[header.indexOf("Verified phone 2")]).toBe("+44 20 7946 0999 (landline)");
  });

  it("normalises the website and parses the Google rating", () => {
    const { leadRows } = buildLeadsWorkbookRows([lead]);
    const header = leadRows[0] as string[];
    const row = leadRows[1];
    expect(row[header.indexOf("Website")]).toBe("acme.co.uk");
    expect(row[header.indexOf("Google rating")]).toBe(4.6);
  });

  it("emits one Verified sheet row per contact point", () => {
    const { verifiedRows } = buildLeadsWorkbookRows([lead]);
    const types = verifiedRows.slice(1).map(r => r[1]);
    expect(types).toEqual(["Management", "Management", "Phone", "Phone", "Email", "Email", "Website"]);
  });

  it("leaves verified columns blank for leads that were never extracted", () => {
    const { leadRows, verifiedRows } = buildLeadsWorkbookRows([{ ...lead, verifiedExtract: null, verifiedExtractStatus: "none" }]);
    const header = leadRows[0] as string[];
    const row = leadRows[1];
    expect(row[header.indexOf("Management 1")]).toBe("");
    expect(row[header.indexOf("Email 1")]).toBe("");
    expect(row[header.indexOf("Verified totals (people/phones/emails)")]).toBe("");
    // The website still comes from the lead record itself.
    expect(verifiedRows.slice(1).map(r => r[1])).toEqual(["Website"]);
  });
});
