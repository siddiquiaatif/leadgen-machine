import { describe, expect, it } from "vitest";
import {
  cleanDomain,
  emailCell,
  personCell,
  phoneCell,
  verifiedSummary,
  SUMMARY_LIMIT,
} from "../shared/verifiedSummary";

/** Build a verifiedExtract JSON string like the extraction worker stores. */
function extract(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    companyDomain: "growmaxindia.co.in",
    legalName: "GROWMAX INDIA PRIVATE LIMITED",
    people: [],
    companyEmails: [],
    companyPhones: [],
    summary: "",
    stats: { verifiedEmails: 0, riskyEmails: 0, confirmedMailboxes: 0, domainOnlyEmails: 0, verifiedPhones: 0, people: 0 },
    extractedAt: 1_770_000_000_000,
    ...overrides,
  });
}

const email = (value: string, o: Record<string, unknown> = {}) => ({
  value,
  status: "verified",
  reason: "",
  method: "mx",
  confidence: "domain_only",
  onCompanyDomain: true,
  isRoleAddress: false,
  source: "site",
  ...o,
});

const phone = (value: string, o: Record<string, unknown> = {}) => ({
  value,
  normalized: value,
  status: "verified",
  reason: "",
  kind: "landline",
  source: "site",
  ...o,
});

describe("verifiedSummary — absent or malformed input", () => {
  it("returns an empty summary when the lead has no extract", () => {
    const s = verifiedSummary({ verifiedExtract: null, website: "https://www.rydload.com/about" });
    expect(s.hasExtract).toBe(false);
    expect(s.people).toEqual([]);
    expect(s.emails).toEqual([]);
    expect(s.phones).toEqual([]);
    // Falls back to the lead's own website column, cleaned up.
    expect(s.website).toBe("rydload.com");
  });

  it("never throws on malformed JSON", () => {
    const s = verifiedSummary({ verifiedExtract: "{people: [oops" });
    expect(s.hasExtract).toBe(false);
    expect(s.totals).toEqual({ people: 0, phones: 0, emails: 0 });
  });

  it("treats a JSON literal that is not an object as no extract", () => {
    expect(verifiedSummary({ verifiedExtract: "42" }).hasExtract).toBe(false);
    expect(verifiedSummary({ verifiedExtract: "null" }).hasExtract).toBe(false);
  });

  it("tolerates junk entries inside the arrays", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [null, "nope", { title: "Director" }, { name: "Real Person", title: "Director", role: "current" }],
        companyEmails: [null, { value: "not-an-email" }, email("info@growmaxindia.co.in")],
        companyPhones: ["x", { value: "" }, phone("+919812345678")],
      }),
    });
    expect(s.people.map(p => p.name)).toEqual(["Real Person"]);
    expect(s.emails.map(e => e.value)).toEqual(["info@growmaxindia.co.in"]);
    expect(s.phones.map(p => p.value)).toEqual(["+919812345678"]);
  });
});

describe("verifiedSummary — management selection", () => {
  it("puts current leadership ahead of founders and caps at two", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [
          { name: "Old Founder", title: "Founder", role: "founder", since: "1998" },
          { name: "Ravi Menon", title: "Managing Director", role: "current", since: "2019" },
          { name: "Asha Nair", title: "Director", role: "current", since: "2021" },
        ],
      }),
    });
    expect(s.people).toHaveLength(SUMMARY_LIMIT);
    expect(s.people.map(p => p.name)).toEqual(["Ravi Menon", "Asha Nair"]);
    expect(s.totals.people).toBe(3);
  });

  it("ranks a managing director above a plain director", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [
          { name: "Plain Director", title: "Director", role: "current", since: "2020" },
          { name: "Top Boss", title: "Managing Director", role: "current", since: "2020" },
        ],
      }),
    });
    expect(s.people[0].name).toBe("Top Boss");
  });

  it("prefers the most recent appointment when role and title tie", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [
          { name: "Older Appointment", title: "Director", role: "current", since: "2011" },
          { name: "Newer Appointment", title: "Director", role: "current", since: "2023" },
        ],
      }),
    });
    expect(s.people[0].name).toBe("Newer Appointment");
  });

  it("keeps a founder-and-current person at the top and labels them once", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [
          { name: "Someone Else", title: "Director", role: "current", since: "2022" },
          { name: "Owner Person", title: "Chairman & Managing Director", role: "both", since: "2005" },
        ],
      }),
    });
    expect(s.people[0].name).toBe("Owner Person");
    expect(personCell(s.people[0])).toBe("Owner Person — Chairman & Managing Director — Founder & current — since 2005");
  });

  it("deduplicates the same person appearing twice", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [
          { name: "Ravi Menon", title: "Director", role: "current" },
          { name: "ravi menon", title: "Managing Director", role: "current" },
        ],
      }),
    });
    expect(s.totals.people).toBe(1);
  });
});

describe("verifiedSummary — emails", () => {
  it("orders confirmed mailboxes ahead of domain-only ones", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        companyEmails: [
          email("info@growmaxindia.co.in", { confidence: "domain_only", isRoleAddress: true }),
          email("ravi@growmaxindia.co.in", { confidence: "mailbox_confirmed" }),
        ],
      }),
    });
    expect(s.emails.map(e => e.value)).toEqual(["ravi@growmaxindia.co.in", "info@growmaxindia.co.in"]);
  });

  it("pushes suppressed addresses last even when confidence is high", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        companyEmails: [
          email("bounced@growmaxindia.co.in", { confidence: "mailbox_confirmed", suppressed: true }),
          email("sales@growmaxindia.co.in", { confidence: "domain_only" }),
        ],
      }),
    });
    expect(s.emails[0].value).toBe("sales@growmaxindia.co.in");
    expect(s.emails[1].suppressed).toBe(true);
  });

  it("drops addresses whose checks failed outright", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        companyEmails: [
          email("dead@nowhere.invalid", { confidence: "failed" }),
          email("ok@growmaxindia.co.in", { confidence: "domain_only" }),
        ],
      }),
    });
    expect(s.emails.map(e => e.value)).toEqual(["ok@growmaxindia.co.in"]);
  });

  it("collects person mailboxes as well as company addresses, capped at two", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [{
          name: "Ravi Menon",
          title: "Managing Director",
          role: "current",
          emails: [email("ravi@growmaxindia.co.in", { confidence: "mailbox_confirmed" })],
          phones: [],
        }],
        companyEmails: [
          email("info@growmaxindia.co.in"),
          email("sales@growmaxindia.co.in"),
        ],
      }),
    });
    expect(s.emails).toHaveLength(SUMMARY_LIMIT);
    expect(s.emails[0].value).toBe("ravi@growmaxindia.co.in");
    expect(s.totals.emails).toBe(3);
  });

  it("never labels a domain-only check as verified in the wording", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({ companyEmails: [email("info@growmaxindia.co.in", { confidence: "domain_only" })] }),
    });
    expect(s.emails[0].proven).toBe("Domain accepts mail; mailbox unproven");
    expect(emailCell(s.emails[0])).not.toMatch(/verified/i);
  });

  it("uses the extraction's own proven statement when present", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        companyEmails: [email("info@growmaxindia.co.in", { provenStatement: "Delivered on 12 Jul 2026" })],
      }),
    });
    expect(s.emails[0].proven).toBe("Delivered on 12 Jul 2026");
  });
});

describe("verifiedSummary — phones", () => {
  it("prefers a director's direct line over the switchboard", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        people: [{
          name: "Ravi Menon",
          title: "Managing Director",
          role: "current",
          emails: [],
          phones: [phone("+919812345678", { kind: "mobile" })],
        }],
        companyPhones: [phone("011-41019939")],
      }),
    });
    expect(s.phones.map(p => p.value)).toEqual(["+919812345678", "011-41019939"]);
    expect(phoneCell(s.phones[0])).toBe("+919812345678 (mobile)");
  });

  it("excludes phones that did not pass verification", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        companyPhones: [phone("+919812345678", { status: "risky" }), phone("011-41019939")],
      }),
    });
    expect(s.phones.map(p => p.value)).toEqual(["011-41019939"]);
  });

  it("deduplicates the same number written differently", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({
        companyPhones: [phone("+91 98123 45678", { normalized: "+919812345678" }), phone("+919812345678")],
      }),
    });
    expect(s.totals.phones).toBe(1);
  });
});

describe("verifiedSummary — company fields", () => {
  it("uses the extracted domain over the lead's website column", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({ companyDomain: "growmaxindia.co.in" }),
      website: "https://old-site.example.com/home",
    });
    expect(s.website).toBe("growmaxindia.co.in");
  });

  it("falls back to the lead website when the extract has no domain", () => {
    const s = verifiedSummary({
      verifiedExtract: extract({ companyDomain: "" }),
      website: "https://www.rydload.com/",
    });
    expect(s.website).toBe("rydload.com");
  });

  it("surfaces the legal name and extraction timestamp", () => {
    const s = verifiedSummary({ verifiedExtract: extract() });
    expect(s.legalName).toBe("GROWMAX INDIA PRIVATE LIMITED");
    expect(s.extractedAt).toBe(1_770_000_000_000);
  });

  it("normalises assorted website spellings", () => {
    expect(cleanDomain("HTTPS://WWW.Example.COM/path?q=1")).toBe("example.com");
    expect(cleanDomain("  example.co.in  ")).toBe("example.co.in");
    expect(cleanDomain("")).toBe("");
  });
});

describe("flat cell helpers", () => {
  it("render empty strings for missing entries so Excel columns stay aligned", () => {
    expect(personCell(undefined)).toBe("");
    expect(emailCell(undefined)).toBe("");
    expect(phoneCell(undefined)).toBe("");
  });

  it("marks suppressed addresses in the flat cell", () => {
    expect(emailCell({
      value: "bad@x.com",
      confidence: "mailbox_confirmed",
      proven: "",
      onCompanyDomain: true,
      isRoleAddress: false,
      suppressed: true,
      source: "",
    })).toBe("bad@x.com (Mailbox confirmed; suppressed)");
  });
});
