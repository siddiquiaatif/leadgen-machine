import { describe, expect, it } from "vitest";
import { harvestContacts, looksLikeTimestampOrDate } from "./contactHarvest";

/**
 * These cases come from a measured zero-LLM run over boAt's investor-relations
 * page, which produced 53 phone candidates of which only about 4 were real.
 * Each rejected shape below is a value that run actually emitted.
 */
describe("looksLikeTimestampOrDate", () => {
  it("rejects epoch-second values observed in filing tables", () => {
    expect(looksLikeTimestampOrDate("1684827062")).toBe(true);
    expect(looksLikeTimestampOrDate("1763545192")).toBe(true);
  });

  it("rejects epoch-millisecond values", () => {
    expect(looksLikeTimestampOrDate("1786189294951")).toBe(true);
  });

  it("rejects DDMMYYYY and YYYYMMDD dates", () => {
    expect(looksLikeTimestampOrDate("28102025")).toBe(true);
    expect(looksLikeTimestampOrDate("20251028")).toBe(true);
  });

  it("accepts a real Indian mobile number — it cannot collide with the epoch band", () => {
    // Indian mobiles start 6-9; the epoch-second band starts with 1.
    expect(looksLikeTimestampOrDate("7676600900")).toBe(false);
    expect(looksLikeTimestampOrDate("9820098200")).toBe(false);
  });

  it("accepts a real landline with an area code", () => {
    expect(looksLikeTimestampOrDate("02262102400")).toBe(false);
  });

  it("does not reject ordinary 8-digit numbers that are not valid dates", () => {
    expect(looksLikeTimestampOrDate("62102400")).toBe(false);
  });
});

describe("harvestContacts — timestamp rejection in context", () => {
  it("drops an epoch value even when contact words sit nearby", () => {
    // The filing table is the hard case: 'contact' appears in page furniture, so
    // proximity context cannot save us and the numeric guard must.
    const page = {
      url: "https://www.boat-lifestyle.com/pages/investor-relations",
      content: "Contact our team. Annual Report updated 1684827062 and 1763545192 on 28102025.",
    };
    const { phones } = harvestContacts([page]);
    const digits = phones.map(p => p.value.replace(/\D/g, ""));
    expect(digits).not.toContain("1684827062");
    expect(digits).not.toContain("1763545192");
    expect(digits).not.toContain("28102025");
  });

  it("still keeps a genuine number on the same page", () => {
    const page = {
      url: "https://www.boat-lifestyle.com/pages/investor-relations",
      content: "Updated 1684827062. Tel: +91-22-6210-2400 for investor queries.",
    };
    const { phones } = harvestContacts([page]);
    const digits = phones.map(p => p.value.replace(/\D/g, ""));
    expect(digits).toContain("912262102400");
    expect(digits).not.toContain("1684827062");
  });
});

describe("harvestContacts — own-domain classification", () => {
  it("rejects source-truncated fragments whose leading group is a single digit", () => {
    /**
     * `7-9083-510` is the value the pre-fix pipeline actually stored as boAt's
     * phone number. It survives every other guard — it carries grouping, sits in
     * the accepted digit band, and is not a timestamp — so it needs its own rule.
     */
    const { phones } = harvestContacts([
      { url: "https://boat-lifestyle.com/contact", content: "Phone: 7-9083-510 for support" },
    ]);
    expect(phones.map(p => p.value)).toEqual([]);
  });

  it("keeps a grouped landline, so the truncation rule does not over-reject", () => {
    const { phones } = harvestContacts([
      { url: "https://boat-lifestyle.com/contact", content: "Tel: 022-6210-2400 (Mumbai)" },
    ]);
    expect(phones.map(p => p.value.replace(/\D/g, ""))).toContain("02262102400");
  });

  it("harvests US dot-notation numbers published on a company contact page", () => {
    /**
     * Rasmussen Group writes its numbers as `515.266.5173`. The IPv4 guard was
     * discarding both of its published lines — a silent recall loss on any US site
     * using this common notation.
     */
    const { phones } = harvestContacts([
      {
        url: "https://www.rasmussengroup.com/contact-us/",
        content: "Phone: 515.266.5173 | Fax: 515.266.9857",
      },
    ]);
    const digits = phones.map(p => p.value.replace(/\D/g, ""));
    expect(digits).toContain("5152665173");
    expect(digits).toContain("5152669857");
  });

  it("still rejects IPv4 addresses, which dot notation must not readmit", () => {
    // No IPv4 address can match the 3-3-4 shape: octets cap at three digits.
    const { phones } = harvestContacts([
      { url: "https://acme.com/status", content: "Server at 34.34.225.1 and 192.168.100.1 responded" },
    ]);
    expect(phones.map(p => p.value)).toEqual([]);
  });

  it("does not admit a dotted epoch value", () => {
    const { phones } = harvestContacts([
      { url: "https://acme.com/x", content: "Phone: 170.539.9424 recorded" },
    ]);
    expect(phones.map(p => p.value.replace(/\D/g, ""))).not.toContain("1705399424");
  });

  const warranty = {
    url: "https://www.boat-lifestyle.com/pages/warranty",
    content:
      "Reach us at info@imaginemarketingindia.com. Brazil service: contato@planetadobebe.com.br. UAE: care@nibit.ae.",
  };

  it("marks the company's own mail domain as ownDomain", () => {
    const { emails } = harvestContacts([warranty], { ownDomain: "imaginemarketingindia.com" });
    const own = emails.find(e => e.value.includes("imaginemarketingindia.com"));
    expect(own?.ownDomain).toBe(true);
  });

  it("marks service-partner addresses as not own, even on the company's own page", () => {
    // These are real addresses literally present on a boAt page — correctly
    // harvested and still not boAt's contact details.
    const { emails } = harvestContacts([warranty], { ownDomain: "imaginemarketingindia.com" });
    const partner = emails.find(e => e.value.includes("planetadobebe"));
    const uae = emails.find(e => e.value.includes("nibit.ae"));
    expect(partner?.ownDomain).toBe(false);
    expect(uae?.ownDomain).toBe(false);
  });

  it("accepts a full URL as the ownDomain hint", () => {
    const { emails } = harvestContacts([warranty], {
      ownDomain: "https://www.imaginemarketingindia.com/",
    });
    expect(emails.find(e => e.value.includes("imaginemarketingindia.com"))?.ownDomain).toBe(true);
  });

  it("treats a subdomain mailbox as the company's own", () => {
    const page = { url: "https://x.com/c", content: "mail help@support.acme.com here" };
    const { emails } = harvestContacts([page], { ownDomain: "acme.com" });
    expect(emails[0]?.ownDomain).toBe(true);
  });

  it("leaves ownDomain undefined when no hint is supplied, so unassessed is distinguishable", () => {
    const { emails, phones } = harvestContacts([
      { url: "https://acme.com/contact", content: "Tel: +91-22-6210-2400 mail a@acme.com" },
    ]);
    expect(emails[0]?.ownDomain).toBeUndefined();
    expect(phones[0]?.ownDomain).toBeUndefined();
  });

  it("attributes a phone on the company's own page to the company", () => {
    const { phones } = harvestContacts(
      [{ url: "https://www.boat-lifestyle.com/pages/contact", content: "Tel: +91-22-6210-2400" }],
      { ownDomain: "boat-lifestyle.com" },
    );
    expect(phones[0]?.ownDomain).toBe(true);
  });

  it("does not attribute a phone found on a third-party page to the company", () => {
    const { phones } = harvestContacts(
      [{ url: "https://www.zaubacorp.com/company/x", content: "Tel: +91-22-1111-2222" }],
      { ownDomain: "boat-lifestyle.com" },
    );
    expect(phones[0]?.ownDomain).toBe(false);
  });
});
