import { describe, it, expect } from "vitest";
import {
  assessDeliverability,
  assessDeliverabilityBatch,
  checkSyntax,
  detectProvider,
  isRoleAddress,
  resolveDomainMailDns,
  suggestDomainCorrection,
  GRADE_LABELS,
  type DeliverabilityGrade,
} from "./deliverability";

/* ------------------------------------------------------------------ *
 * Syntax layer (pure, no network)
 * ------------------------------------------------------------------ */

describe("checkSyntax", () => {
  it("accepts a normal business address", () => {
    const r = checkSyntax("pawan.kumar@growmax.co.in");
    expect(r.ok).toBe(true);
    expect(r.localPart).toBe("pawan.kumar");
    expect(r.domain).toBe("growmax.co.in");
  });

  it("lowercases the domain but preserves local-part case", () => {
    const r = checkSyntax("Pawan.Kumar@GrowMax.CO.IN");
    expect(r.domain).toBe("growmax.co.in");
    expect(r.localPart).toBe("Pawan.Kumar");
  });

  it("rejects an empty address", () => {
    expect(checkSyntax("").ok).toBe(false);
    expect(checkSyntax("   ").reason).toMatch(/empty/i);
  });

  it("rejects an address with no @", () => {
    const r = checkSyntax("not-an-email");
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/local part and a domain/i);
  });

  it("rejects a masked address rather than treating x's as a real mailbox", () => {
    const r = checkSyntax("pawanxxxxx@growmax.co.in");
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/masked/i);
  });

  it("enforces the RFC 5321 local-part limit of 64 characters", () => {
    const long = "a".repeat(65) + "@example.org";
    expect(checkSyntax(long).ok).toBe(false);
    const ok = "a".repeat(64) + "@example.org";
    expect(checkSyntax(ok).ok).toBe(true);
  });

  it("enforces the overall 254-character limit", () => {
    const addr = "a".repeat(60) + "@" + "b".repeat(190) + ".com";
    expect(addr.length).toBeGreaterThan(254);
    expect(checkSyntax(addr).ok).toBe(false);
  });

  it("rejects a domain with no TLD", () => {
    expect(checkSyntax("user@localhost").ok).toBe(false);
  });

  it("rejects a numeric-only TLD", () => {
    expect(checkSyntax("user@example.123").ok).toBe(false);
  });

  it("rejects a domain label starting or ending with a hyphen", () => {
    expect(checkSyntax("user@-bad.com").ok).toBe(false);
    expect(checkSyntax("user@bad-.com").ok).toBe(false);
  });

  it("uses the LAST @ so quoted oddities do not split wrongly", () => {
    const r = checkSyntax("weird@thing@example.com");
    // local part contains an unescaped @, which our unquoted rule rejects
    expect(r.ok).toBe(false);
    expect(r.domain).toBe("example.com");
  });

  it("converts an internationalised domain to punycode for DNS use", () => {
    const r = checkSyntax("user@bücher.de");
    expect(r.ok).toBe(true);
    expect(r.domain).toBe("xn--bcher-kva.de");
    expect(r.isInternational).toBe(true);
  });

  it("flags an already-punycode domain as international", () => {
    expect(checkSyntax("user@xn--bcher-kva.de").isInternational).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Role detection
 * ------------------------------------------------------------------ */

describe("isRoleAddress", () => {
  it("detects plain role inboxes", () => {
    for (const l of ["info", "sales", "support", "hr", "accounts", "careers"]) {
      expect(isRoleAddress(l), l).toBe(true);
    }
  });

  it("detects separator variants of role inboxes", () => {
    expect(isRoleAddress("no-reply")).toBe(true);
    expect(isRoleAddress("no.reply")).toBe(true);
    expect(isRoleAddress("customer_care")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isRoleAddress("INFO")).toBe(true);
  });

  it("does not flag a personal name", () => {
    for (const l of ["pawan", "pawan.kumar", "j.smith", "tom.hardy", "sales.pawan"]) {
      expect(isRoleAddress(l), l).toBe(false);
    }
  });
});

/* ------------------------------------------------------------------ *
 * Typo suggestion — the false-positive risk is the whole point here
 * ------------------------------------------------------------------ */

describe("suggestDomainCorrection", () => {
  it("catches adjacent-transposition typos", () => {
    expect(suggestDomainCorrection("gmial.com")).toBe("gmail.com");
    expect(suggestDomainCorrection("hotmial.com")).toBe("hotmail.com");
  });

  it("catches single insert/delete/substitute typos", () => {
    expect(suggestDomainCorrection("gmai.com")).toBe("gmail.com");
    expect(suggestDomainCorrection("gmaill.com")).toBe("gmail.com");
    expect(suggestDomainCorrection("yahooo.com")).toBe("yahoo.com");
    expect(suggestDomainCorrection("outlok.com")).toBe("outlook.com");
  });

  it("catches a correct brand with the wrong TLD", () => {
    expect(suggestDomainCorrection("gmail.co")).toBe("gmail.com");
  });

  it("returns nothing for the popular domains themselves", () => {
    for (const d of ["gmail.com", "yahoo.com", "outlook.com", "ymail.com"]) {
      expect(suggestDomainCorrection(d), d).toBeUndefined();
    }
  });

  it("NEVER flags a real company domain as a typo", () => {
    // These are all real domains; a false suggestion here would tell the user
    // their genuine prospect address is wrong.
    const real = [
      "abc.com", "growmax.co.in", "tcs.com", "infosys.com", "monzo.com",
      "zomato.com", "xyz.com", "mail.ru", "aws.com", "apple.com",
      "bbc.co.uk", "nhs.uk", "email.com", "vmail.com", "small.com",
      "gmax.com", "gmbh.com", "yoast.com", "proton.com", "zoho.in",
    ];
    for (const d of real) {
      expect(suggestDomainCorrection(d), `${d} must not be flagged`).toBeUndefined();
    }
  });

  it("ignores very short labels where any guess would be unreliable", () => {
    expect(suggestDomainCorrection("gm.com")).toBeUndefined();
    expect(suggestDomainCorrection("aol.in")).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ *
 * Provider detection from MX patterns
 * ------------------------------------------------------------------ */

describe("detectProvider", () => {
  it("identifies Google Workspace", () => {
    expect(detectProvider(["aspmx.l.google.com", "alt1.aspmx.l.google.com"])).toBe("google_workspace");
    expect(detectProvider(["gmail-smtp-in.l.google.com"])).toBe("google_workspace");
  });

  it("identifies Microsoft 365", () => {
    expect(detectProvider(["abc-com.mail.protection.outlook.com"])).toBe("microsoft_365");
  });

  it("identifies Zoho, Yandex, Proton and SES", () => {
    expect(detectProvider(["smtpin.zoho.com"])).toBe("zoho");
    expect(detectProvider(["mx.yandex.net"])).toBe("yandex");
    expect(detectProvider(["mail.protonmail.ch"])).toBe("proton");
    expect(detectProvider(["inbound-smtp.us-east-1.amazonaws.com"])).toBe("amazon_ses");
  });

  it("falls back to self-hosted for an unrecognised MX", () => {
    expect(detectProvider(["inmumg05.tcs.com"])).toBe("self_hosted_or_other");
  });

  it("returns unknown when there are no MX hosts", () => {
    expect(detectProvider([])).toBe("unknown");
  });
});

/* ------------------------------------------------------------------ *
 * The invariant that matters most
 * ------------------------------------------------------------------ */

describe("no-false-confirmation invariant", () => {
  const addresses = [
    "pawan@growmax.co.in",
    "someone@gmail.com",
    "info@microsoft.com",
    "user@zoho.com",
    "bob@gmial.com",
    "x@mailinator.com",
    "test@example.com",
    "not-an-email",
    "user@thisdomaindoesnotexistatall12345.com",
  ];

  it("never returns a confirmed grade from DNS-only assessment", async () => {
    const results = await assessDeliverabilityBatch(addresses);
    const forbidden: DeliverabilityGrade[] = ["confirmed_deliverable", "confirmed_invalid"];
    for (const r of results) {
      expect(forbidden, `${r.email} claimed ${r.grade} without send evidence`).not.toContain(r.grade);
    }
  }, 60000);

  it("always states that the mailbox itself was not contacted", async () => {
    const r = await assessDeliverability("pawan@growmax.co.in");
    expect(r.checkedDescription).toMatch(/not contacted|not confirmed|requires an actual send/i);
    expect(r.checkedDescription).not.toMatch(/\bSMTP\b.*confirmed/i);
  }, 30000);

  it("never uses the word 'verified' in any summary", async () => {
    const results = await assessDeliverabilityBatch(addresses);
    for (const r of results) {
      expect(r.summary.toLowerCase(), r.email).not.toContain("verified");
    }
  }, 60000);
});

/* ------------------------------------------------------------------ *
 * Grading, using live DNS against stable well-known domains
 * ------------------------------------------------------------------ */

describe("assessDeliverability grading (live DNS)", () => {
  it("marks a syntactically broken address hard_invalid without any lookup", async () => {
    const r = await assessDeliverability("not-an-email");
    expect(r.grade).toBe("hard_invalid");
    expect(r.signals[0]?.key).toBe("syntax_invalid");
    expect(r.mxHosts).toEqual([]);
  });

  it("marks a disposable domain hard_invalid", async () => {
    const r = await assessDeliverability("x@mailinator.com");
    expect(r.grade).toBe("hard_invalid");
    expect(r.isDisposable).toBe(true);
    expect(r.signals.some(s => s.key === "disposable_domain")).toBe(true);
  });

  it("detects RFC 7505 null MX and refuses the address", async () => {
    // example.com publishes `0 .` — an explicit "accepts no mail" declaration.
    const r = await assessDeliverability("test@example.com");
    expect(r.nullMx).toBe(true);
    expect(r.grade).toBe("hard_invalid");
    expect(r.summary).toMatch(/accepts no email/i);
  }, 30000);

  it("marks a domain with no mail host at all hard_invalid", async () => {
    const r = await assessDeliverability("user@thisdomaindoesnotexistatall12345.com");
    expect(r.grade).toBe("hard_invalid");
    expect(r.signals.some(s => s.key === "no_mail_host")).toBe(true);
  }, 30000);

  it("grades a free-mail address risky, not plausible", async () => {
    const r = await assessDeliverability("someone@gmail.com");
    expect(r.isFreeProvider).toBe(true);
    expect(r.grade).toBe("risky");
    expect(r.provider).toBe("google_workspace");
    expect(r.summary).toMatch(/free-mail/i);
  }, 30000);

  it("grades a role inbox on a real company domain risky", async () => {
    const r = await assessDeliverability("info@microsoft.com");
    expect(r.isRoleAddress).toBe(true);
    expect(r.grade).toBe("risky");
    expect(r.provider).toBe("microsoft_365");
    expect(r.summary).toMatch(/role inbox/i);
  }, 30000);

  it("reports SPF and DMARC for a well-run domain", async () => {
    const r = await assessDeliverability("someone@microsoft.com");
    expect(r.hasSpf).toBe(true);
    expect(r.hasDmarc).toBe(true);
    expect(r.signals.some(s => s.key === "spf_present")).toBe(true);
    expect(r.signals.some(s => s.key === "dmarc_present")).toBe(true);
  }, 30000);

  it("grades a named person on a managed company domain plausible", async () => {
    const r = await assessDeliverability("satya.nadella@microsoft.com");
    expect(r.grade).toBe("plausible");
    expect(r.isRoleAddress).toBe(false);
    expect(r.isFreeProvider).toBe(false);
    // Still explicitly unproven at the mailbox level.
    expect(r.summary).toMatch(/unproven/i);
  }, 30000);

  it("flags an A-record-only domain as weaker than one with real MX", async () => {
    const r = await assessDeliverability("user@growmax.co.in");
    // No MX but an A record exists → deliverable in principle, but weak.
    if (r.mxHosts.length === 0 && r.grade !== "hard_invalid") {
      expect(r.signals.some(s => s.key === "a_record_only")).toBe(true);
      expect(r.grade).toBe("risky");
    }
  }, 30000);

  it("stamps the assessment time", async () => {
    const before = Date.now();
    const r = await assessDeliverability("someone@gmail.com");
    expect(r.assessedAt).toBeGreaterThanOrEqual(before);
    expect(r.assessedAt).toBeLessThanOrEqual(Date.now());
  }, 30000);
});

describe("resolveDomainMailDns", () => {
  it("returns MX hosts in preference order for a real domain", async () => {
    const r = await resolveDomainMailDns("gmail.com");
    expect(r.mxHosts.length).toBeGreaterThan(0);
    expect(r.mxHosts[0]).toMatch(/gmail-smtp-in/);
    expect(r.nullMx).toBe(false);
  }, 30000);

  it("reports null MX for example.com", async () => {
    const r = await resolveDomainMailDns("example.com");
    expect(r.nullMx).toBe(true);
    expect(r.mxHosts).toEqual([]);
  }, 30000);

  it("returns an all-false shape for an empty domain without throwing", async () => {
    const r = await resolveDomainMailDns("");
    expect(r).toEqual({ mxHosts: [], nullMx: false, aRecordFallback: false, hasSpf: false, hasDmarc: false });
  });

  it("does not throw on a non-existent domain", async () => {
    const r = await resolveDomainMailDns("thisdomaindoesnotexistatall12345.com");
    expect(r.mxHosts).toEqual([]);
    expect(r.aRecordFallback).toBe(false);
  }, 30000);
});

describe("GRADE_LABELS", () => {
  it("has a label for every grade and only calls a send-proven grade confirmed", () => {
    expect(GRADE_LABELS.confirmed_deliverable).toMatch(/real send/i);
    expect(GRADE_LABELS.plausible).not.toMatch(/confirm/i);
    expect(GRADE_LABELS.risky).not.toMatch(/confirm/i);
    expect(GRADE_LABELS.hard_invalid).not.toMatch(/confirm/i);
  });
});

describe("assessDeliverabilityBatch", () => {
  it("preserves input order", async () => {
    const input = ["a@gmail.com", "not-an-email", "info@microsoft.com"];
    const out = await assessDeliverabilityBatch(input, 2);
    expect(out.map(r => r.email)).toEqual(["a@gmail.com", "not-an-email", "info@microsoft.com"]);
  }, 60000);

  it("handles an empty list", async () => {
    expect(await assessDeliverabilityBatch([])).toEqual([]);
  });
});
