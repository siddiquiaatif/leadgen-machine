import { describe, it, expect } from "vitest";
import { harvestContacts } from "./contactHarvest";
import { buildCompanyUrls } from "./hostedSearch";

/**
 * These tests lock in the fix for the extraction-quality defect documented in
 * `notes/extraction-quality-investigation.md`.
 *
 * Ground truth comes from live probes of atherenergy.com, not from invented
 * fixtures. The critical measurement: on Ather's homepage the phone, support
 * mailbox and CIN all sat past character 177,000 of a 178,511-char page — the
 * old `.slice(0, 3000)` truncation cut ~174,000 chars short of them, so the
 * model never saw the data it was blamed for missing.
 */

// Mirrors the real Ather footer layout: contact data at the very end of a long page.
const atherFooter = `
Registered Office Address
Ather Energy Limited (formerly known as Ather Energy Private Limited),
3rd Floor, Tower D, IBC Knowledge Park, #4/1, Bannerghatta Main Road,
Bangalore, Karnataka 560029, India
Tel No: +91-7676600900
Contact Person: Manager - Customer Services
For Customer Support please write to: customercare@atherenergy.com
Corporate Identification Number (CIN) L40100KA2013PLC093769
`;

describe("harvestContacts", () => {
  it("recovers the email, phone and CIN from a real footer", () => {
    const out = harvestContacts([
      { url: "https://atherenergy.com", title: "Ather", content: atherFooter },
    ]);

    expect(out.emails.map((e) => e.value)).toContain("customercare@atherenergy.com");
    expect(
      out.phones.some((p) => p.value.replace(/\D/g, "").includes("7676600900")),
    ).toBe(true);
    expect(
      out.registryIds.some((i) => i.value.includes("L40100KA2013PLC093769")),
    ).toBe(true);
  });

  it("records the page each value was seen on", () => {
    // Provenance is what separates a harvested fact from a model guess.
    const out = harvestContacts([
      { url: "https://atherenergy.com/contact-us", title: "Ather", content: atherFooter },
    ]);

    const support = out.emails.find((e) => e.value === "customercare@atherenergy.com");
    expect(support?.source).toBe("https://atherenergy.com/contact-us");
  });

  it("finds contact data even when it sits at the very end of a long page", () => {
    // Reproduces the exact failure mode: 175k chars of filler, then the footer.
    const longPage = "lorem ipsum dolor sit amet ".repeat(7000) + atherFooter;
    expect(longPage.length).toBeGreaterThan(150_000);

    const out = harvestContacts([
      { url: "https://atherenergy.com", title: "Ather", content: longPage },
    ]);

    expect(out.emails.map((e) => e.value)).toContain("customercare@atherenergy.com");
  });

  it("does not invent contacts from a page that has none", () => {
    const out = harvestContacts([
      { url: "https://example.com", title: "Nothing", content: "We build software for teams." },
    ]);

    expect(out.emails).toEqual([]);
    expect(out.phones).toEqual([]);
  });

  it("rejects IPs, timestamps and bare digit runs as phone numbers", () => {
    // Every one of these was a real false positive during probe run 1.
    const noise = `
      Server 192.168.1.100 responded at 1785917585695 with build 20260806211058.
      Version 4.1.14 shipped. Order #123456789012345 confirmed.
    `;
    const out = harvestContacts([
      { url: "https://example.com", title: "Noise", content: noise },
    ]);

    expect(out.phones).toEqual([]);
  });

  it("deduplicates a value repeated across several pages", () => {
    const page = { content: atherFooter, title: "Ather" };
    const out = harvestContacts([
      { url: "https://atherenergy.com", ...page },
      { url: "https://atherenergy.com/contact", ...page },
      { url: "https://atherenergy.com/about", ...page },
    ]);

    const support = out.emails.filter((e) => e.value === "customercare@atherenergy.com");
    expect(support).toHaveLength(1);
  });
});

describe("buildCompanyUrls", () => {
  it("requests first-party contact pages before anything else", () => {
    const urls = buildCompanyUrls("Ather Energy", "https://atherenergy.com");

    // The regression being guarded: /contact-us carries info@atherenergy.com,
    // an address that appears nowhere on the homepage.
    expect(urls).toContain("https://atherenergy.com/contact-us");
    expect(urls).toContain("https://atherenergy.com/contact");

    const firstParty = urls.findIndex((u) => u.includes("atherenergy.com"));
    const wikipedia = urls.findIndex((u) => u.includes("wikipedia.org"));
    expect(firstParty).toBeLessThan(wikipedia);
  });

  it("no longer guesses Datanyze or Tracxn slugs", () => {
    // These 404 on most companies, and each dead guess displaced a live
    // first-party page because total fetches are capped.
    const urls = buildCompanyUrls("Ather Energy", "https://atherenergy.com");
    expect(urls.some((u) => u.includes("datanyze"))).toBe(false);
    expect(urls.some((u) => u.includes("tracxn"))).toBe(false);
  });

  it("includes EU imprint paths, where registered details are legally required", () => {
    const urls = buildCompanyUrls("Some GmbH", "https://example.de");
    expect(urls).toContain("https://example.de/impressum");
  });

  it("normalises a website with a path or trailing slash to its origin", () => {
    const urls = buildCompanyUrls("Ather", "https://atherenergy.com/en/home/");
    expect(urls).toContain("https://atherenergy.com/contact");
    expect(urls.every((u) => !u.includes("//contact"))).toBe(true);
  });

  it("still returns a Wikipedia URL when no website is known", () => {
    const urls = buildCompanyUrls("Ather Energy");
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("wikipedia.org/wiki/Ather_Energy");
  });
});
