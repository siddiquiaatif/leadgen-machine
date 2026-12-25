import { describe, it, expect, vi } from "vitest";
import { inspectEmail, verifyPhone, verifyEmail } from "./contactVerification";
import { dedupePeople, type VerifiedPerson } from "./verifiedExtraction";

vi.mock("node:dns", () => ({
  promises: {
    // Any domain containing "nomx" has no mail server; everything else resolves.
    resolveMx: async (domain: string) => {
      if (domain.includes("nomx")) throw new Error("ENOTFOUND");
      return [{ exchange: `mail.${domain}`, priority: 10 }];
    },
    resolve4: async (domain: string) => {
      if (domain.includes("nomx")) throw new Error("ENOTFOUND");
      return ["203.0.113.10"];
    },
  },
}));

function person(partial: Partial<VerifiedPerson>): VerifiedPerson {
  return {
    name: "Test Person",
    title: "",
    role: "current",
    since: "",
    emails: [],
    phones: [],
    linkedinUrl: "",
    source: "",
    ...partial,
  };
}

describe("inspectEmail (pure syntax/classification stage)", () => {
  it("accepts a normal company address and lowercases it", () => {
    const r = inspectEmail("  Pawan.Aggarwal@Growmaxindia.co.in ");
    expect(r.syntaxOk).toBe(true);
    expect(r.email).toBe("pawan.aggarwal@growmaxindia.co.in");
    expect(r.domain).toBe("growmaxindia.co.in");
    expect(r.isRoleAddress).toBe(false);
    expect(r.isFreeProvider).toBe(false);
  });

  it("rejects masked addresses", () => {
    expect(inspectEmail("pxxxx@growmax.co.in").syntaxOk).toBe(false);
    expect(inspectEmail("info@****.com").syntaxOk).toBe(false);
    expect(inspectEmail("sales@acme").syntaxOk).toBe(false);
    expect(inspectEmail("").syntaxOk).toBe(false);
  });

  it("flags role addresses including punctuated variants", () => {
    expect(inspectEmail("info@acme.com").isRoleAddress).toBe(true);
    expect(inspectEmail("customer.care@acme.com").isRoleAddress).toBe(true);
    expect(inspectEmail("no-reply@acme.com").isRoleAddress).toBe(true);
    expect(inspectEmail("ceo@acme.com").isRoleAddress).toBe(false);
  });

  it("detects disposable and free-provider domains", () => {
    expect(inspectEmail("a@mailinator.com").isDisposable).toBe(true);
    expect(inspectEmail("a@gmail.com").isFreeProvider).toBe(true);
    expect(inspectEmail("a@acme.co.in").isFreeProvider).toBe(false);
  });
});

describe("verifyEmail (DNS-backed, no paid API)", () => {
  it("marks a deliverable company-domain address verified", async () => {
    const r = await verifyEmail("director@acme.co.in");
    expect(r.status).toBe("verified");
    expect(r.mxFound).toBe(true);
    expect(r.method).toContain("mx");
  });

  it("marks a domain with no mail server invalid", async () => {
    const r = await verifyEmail("director@nomx-company.com");
    expect(r.status).toBe("invalid");
    expect(r.mxFound).toBe(false);
  });

  it("marks personal free-mail addresses risky rather than verified", async () => {
    const r = await verifyEmail("someone@gmail.com");
    expect(r.status).toBe("risky");
    expect(r.isFreeProvider).toBe(true);
  });

  it("rejects disposable mailboxes and bad syntax without DNS", async () => {
    expect((await verifyEmail("x@mailinator.com")).status).toBe("invalid");
    expect((await verifyEmail("not-an-email")).status).toBe("invalid");
  });
});

describe("verifyPhone", () => {
  it("verifies Indian mobile numbers in several written forms", () => {
    for (const input of ["+91 98765 43210", "09876543210", "919876543210", "9876543210"]) {
      const r = verifyPhone(input);
      expect(r.status).toBe("verified");
      expect(r.normalized).toBe("+919876543210");
      expect(r.kind).toBe("mobile");
    }
  });

  it("verifies Indian landlines with STD codes", () => {
    const r = verifyPhone("011-41019939");
    expect(r.status).toBe("verified");
    expect(r.kind).toBe("landline");
    expect(r.normalized).toBe("+911141019939");
  });

  it("verifies international E.164 numbers", () => {
    const r = verifyPhone("+1 415 555 2671");
    expect(r.status).toBe("verified");
    expect(r.normalized).toBe("+14155552671");
  });

  it("rejects masked, short, and placeholder numbers", () => {
    expect(verifyPhone("+91 9172-XXXXXX").status).toBe("invalid");
    expect(verifyPhone("+91 98765 4***").status).toBe("invalid");
    expect(verifyPhone("12345").status).toBe("invalid");
    expect(verifyPhone("0000000000").status).toBe("invalid");
    expect(verifyPhone("1234567890").status).toBe("invalid");
    expect(verifyPhone("").status).toBe("invalid");
    expect(verifyPhone("call us anytime").status).toBe("invalid");
  });
});

describe("dedupePeople (founder vs current director)", () => {
  it("collapses the same person appearing as founder and current into role 'both'", () => {
    const out = dedupePeople([
      person({ name: "Pawan Kumar Aggarwal", role: "founder", title: "Founder", since: "1998" }),
      person({ name: "  pawan kumar   aggarwal ", role: "current", title: "Managing Director" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].role).toBe("both");
    expect(out[0].title).toBe("Founder / Managing Director");
    expect(out[0].since).toBe("1998");
  });

  it("keeps distinct people separate", () => {
    const out = dedupePeople([
      person({ name: "Asha Rao", role: "founder" }),
      person({ name: "Vikram Sethi", role: "current" }),
    ]);
    expect(out).toHaveLength(2);
  });

  it("merges contacts and sources without duplicating values", () => {
    const email = { value: "a@acme.co.in", status: "verified" as const, reason: "", method: "", onCompanyDomain: true, isRoleAddress: false, source: "site" };
    const phone = { value: "+91 98765 43210", normalized: "+919876543210", status: "verified" as const, reason: "", kind: "mobile" as const, source: "site" };
    const out = dedupePeople([
      person({ name: "Asha Rao", role: "founder", emails: [email], phones: [phone], source: "MCA" }),
      person({ name: "Asha Rao", role: "current", emails: [email], phones: [phone], source: "Company website" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].emails).toHaveLength(1);
    expect(out[0].phones).toHaveLength(1);
    expect(out[0].source).toBe("MCA; Company website");
  });

  it("ignores honorifics when matching names and fills missing LinkedIn", () => {
    const out = dedupePeople([
      person({ name: "Mr. Rohit Bansal", role: "founder" }),
      person({ name: "Rohit Bansal", role: "current", linkedinUrl: "https://www.linkedin.com/in/rohitbansal" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].linkedinUrl).toBe("https://www.linkedin.com/in/rohitbansal");
  });

  it("does not change role when both entries have the same role", () => {
    const out = dedupePeople([
      person({ name: "Neha Gupta", role: "current", title: "Director" }),
      person({ name: "Neha Gupta", role: "current", title: "Director" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].role).toBe("current");
    expect(out[0].title).toBe("Director");
  });
});
