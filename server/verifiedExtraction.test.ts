import { describe, it, expect, vi } from "vitest";
import { inspectEmail, verifyPhone, verifyEmail, verifyEmailDeep } from "./contactVerification";
import { dedupePeople, sanitizeContactCandidates, type VerifiedPerson } from "./verifiedExtraction";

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

// SMTP probing is stubbed: real port-25 conversations are not available in CI,
// and firing them at third-party mail servers from a test suite is not okay.
let probeResult: { result: string; detail: string; mxHost?: string } = { result: "unsupported", detail: "stub" };
let probeCalls = 0;
vi.mock("./smtpProbe", () => ({
  probeMailbox: async () => {
    probeCalls += 1;
    return probeResult;
  },
  primaryMxHost: async () => "mail.example.com",
  isAcceptAllProvider: () => false,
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

describe("verifyEmail (DNS stage only — must not overstate)", () => {
  it("does NOT claim a company-domain address is verified from an MX check alone", async () => {
    // MX proves the DOMAIN accepts mail; it says nothing about this mailbox.
    const r = await verifyEmail("director@acme.co.in");
    expect(r.status).toBe("risky");
    expect(r.confidence).toBe("domain_only");
    expect(r.mxFound).toBe(true);
    expect(r.method).toContain("mx");
    expect(r.reason).toMatch(/mailbox itself was not confirmed/i);
  });

  it("marks a domain with no mail server invalid", async () => {
    const r = await verifyEmail("director@nomx-company.com");
    expect(r.status).toBe("invalid");
    expect(r.mxFound).toBe(false);
    expect(r.confidence).toBe("failed");
  });

  it("marks personal free-mail addresses risky rather than verified", async () => {
    const r = await verifyEmail("someone@gmail.com");
    expect(r.status).toBe("risky");
    expect(r.isFreeProvider).toBe(true);
    expect(r.confidence).toBe("domain_only");
  });

  it("rejects disposable mailboxes and bad syntax without DNS", async () => {
    expect((await verifyEmail("x@mailinator.com")).status).toBe("invalid");
    expect((await verifyEmail("not-an-email")).status).toBe("invalid");
  });
});

describe("verifyEmailDeep (SMTP mailbox stage)", () => {
  it("only claims 'verified' when the mail server confirmed the mailbox", async () => {
    probeResult = { result: "mailbox_exists", detail: "250 OK", mxHost: "mail.acme.co.in" };
    const r = await verifyEmailDeep("director@acme.co.in");
    expect(r.status).toBe("verified");
    expect(r.confidence).toBe("mailbox_confirmed");
    expect(r.method).toContain("smtp");
    expect(r.reason).toMatch(/confirmed by the company's mail server/i);
  });

  it("marks a mailbox the server rejected as invalid", async () => {
    probeResult = { result: "mailbox_rejected", detail: "550 no such user" };
    const r = await verifyEmailDeep("nobody@acme.co.in");
    expect(r.status).toBe("invalid");
    expect(r.confidence).toBe("failed");
  });

  it("never claims a catch-all domain proves a mailbox", async () => {
    probeResult = { result: "catch_all", detail: "accepts everything" };
    const r = await verifyEmailDeep("anything@acme.co.in");
    expect(r.status).toBe("risky");
    expect(r.confidence).toBe("catch_all");
    expect(r.reason).toMatch(/cannot be confirmed/i);
  });

  it("falls back to honest domain-only wording when port 25 is blocked", async () => {
    probeResult = { result: "unsupported", detail: "Probe could not run: ETIMEDOUT" };
    const r = await verifyEmailDeep("director@acme.co.in");
    expect(r.confidence).toBe("domain_only");
    expect(r.status).toBe("risky");
    // The method must not advertise an SMTP check that never completed.
    expect(r.method).not.toContain("smtp");
    expect(r.smtpResult).toBe("unsupported");
  });

  it("keeps a confirmed mailbox on a free provider risky, not verified", async () => {
    probeResult = { result: "mailbox_exists", detail: "250 OK" };
    const r = await verifyEmailDeep("someone@gmail.com");
    expect(r.confidence).toBe("mailbox_confirmed");
    expect(r.status).toBe("risky");
  });

  it("does not attempt SMTP on an address that already failed", async () => {
    probeCalls = 0;
    const r = await verifyEmailDeep("not-an-email");
    expect(r.status).toBe("invalid");
    expect(probeCalls).toBe(0);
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
    const email = {
      value: "a@acme.co.in",
      status: "verified" as const,
      reason: "",
      method: "",
      confidence: "mailbox_confirmed" as const,
      onCompanyDomain: true,
      isRoleAddress: false,
      source: "site",
    };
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

describe("sanitizeContactCandidates", () => {
  it("drops malformed nested values while keeping usable contacts", () => {
    expect(sanitizeContactCandidates([
      { value: undefined, source: "broken" },
      { value: "  contact@example.com  ", source: undefined },
      null,
      { value: 123, source: "invalid" },
    ], "verified research")).toEqual([
      { value: "contact@example.com", source: "verified research" },
    ]);
  });
});
