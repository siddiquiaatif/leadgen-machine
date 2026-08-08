/**
 * Regressions found by validating the hybrid pipeline against a company that was NOT
 * used to design it (FSN E-Commerce Ventures / Nykaa).
 *
 * Each case below is a real defect the boAt-driven development missed, so each is
 * pinned here rather than left to be rediscovered on the next unfamiliar site.
 */

import { describe, expect, it } from "vitest";
import { harvestContacts, looksLikeTimestampOrDate } from "./contactHarvest";
import { withCorporateSeeds, CORPORATE_SEED_PATHS } from "./sitemapDiscovery";

describe("phone harvesting must not span line breaks", () => {
  /**
   * The separator class used `\s`, which matches `\n`. Nykaa's investor-relations page
   * renders a column of fiscal-year labels, so adjacent table cells were joined into
   * "phone numbers" like `27\n2025-26` — six false positives from cells that share no
   * line at all.
   */
  it("does not join digits across a newline into one number", () => {
    const content = [
      "Attendance of Board of Directors",
      "27",
      "2025-26",
      "26",
      "2024-25",
      "25",
      "2023-24",
    ].join("\n");

    const { phones } = harvestContacts([{ url: "https://x.com/ir", content }]);
    expect(phones).toHaveLength(0);
  });

  it("still harvests a real number written with spaces on one line", () => {
    const content = "Registered Office: Lower Parel\nTel No: 022 - 6838 9616\n";
    const { phones } = harvestContacts([{ url: "https://x.com/ir", content }]);
    expect(phones.map(p => p.value)).toContain("022 - 6838 9616");
  });
});

describe("fiscal-year labels are not phone numbers", () => {
  // These carry a hyphen separator and fall inside the accepted digit-length band,
  // so every structural test passes and only the shape betrays them.
  it.each(["2025-26", "2024-25", "2021-22", "2025 - 26"])("rejects %s", label => {
    const content = `Attendance FY ${label} contact\n`;
    const { phones } = harvestContacts([{ url: "https://x.com/ir", content }]);
    expect(phones.map(p => p.value)).not.toContain(label);
  });

  it("does not reject a real number that merely starts with 20", () => {
    const content = "Phone: 20 7946 0958\n";
    const { phones } = harvestContacts([{ url: "https://x.com/c", content }]);
    expect(phones).toHaveLength(1);
  });
});

describe("GSTIN is captured as a registry identifier", () => {
  /** Observed two lines below the CIN on Nykaa's IR page, previously read and dropped. */
  it("harvests a GSTIN printed beside the CIN", () => {
    const content =
      "CIN: L52600MH2012PLC230136\nGST (Mumbai): 27AABCF9661J2Z7\n";
    const { registryIds } = harvestContacts([{ url: "https://x.com/ir", content }]);
    const values = registryIds.map(r => r.value);
    expect(values).toContain("CIN L52600MH2012PLC230136");
    expect(values).toContain("GSTIN 27AABCF9661J2Z7");
  });

  it("does not treat an arbitrary 15-char alphanumeric run as a GSTIN", () => {
    const content = "Order reference: 4XKQ19MHTEST8ZQ\n";
    const { registryIds } = harvestContacts([{ url: "https://x.com/o", content }]);
    expect(registryIds.filter(r => r.value.startsWith("GSTIN"))).toHaveLength(0);
  });
});

describe("corporate seeds are capped and de-duplicated by meaning", () => {
  /**
   * Seeding uncapped filled all eight slots with same-meaning variants of `/contact`,
   * five of which returned soft-404 bodies — the fetch budget was spent proving one
   * page absent five times over.
   */
  it("keeps at most one seed per meaning", () => {
    const seeded = withCorporateSeeds("https://www.nykaa.com", [], 8);
    const contactish = seeded.filter(p => /contact|customer-care|support/.test(p.url));
    expect(contactish).toHaveLength(1);
  });

  it("never lets seeds take more than half the list", () => {
    const sitemapHits = [
      { url: "https://www.nykaa.com/a", score: 70 },
      { url: "https://www.nykaa.com/b", score: 70 },
      { url: "https://www.nykaa.com/c", score: 35 },
      { url: "https://www.nykaa.com/d", score: 30 },
    ];
    const seeded = withCorporateSeeds("https://www.nykaa.com", sitemapHits, 8);
    const seeds = seeded.filter(p => !sitemapHits.some(h => h.url === p.url));
    expect(seeds.length).toBeLessThanOrEqual(4);
  });

  it("breaks a score tie toward the sitemap-confirmed page", () => {
    // Provenance is the tie-breaker, not the primary sort key. Seeds also carry a -5
    // penalty, so an identically-named confirmed page always wins.
    const sitemapHits = [{ url: "https://www.nykaa.com/contact-us", score: 95 }];
    const seeded = withCorporateSeeds("https://www.nykaa.com", sitemapHits, 6);
    expect(seeded[0].url).toBe("https://www.nykaa.com/contact-us");
  });

  it("lets a high-scoring corporate seed outrank an unrelated confirmed page", () => {
    // The Zoho lesson as an expectation: /real-page exists but scores 0 for contact
    // likelihood, so it must not consume the first fetch slot ahead of /contact-us.
    // Ordering by provenance instead of score spent Zoho's whole budget on product
    // documentation before reaching any corporate page.
    const sitemapHits = [{ url: "https://www.nykaa.com/real-page", score: 20 }];
    const seeded = withCorporateSeeds("https://www.nykaa.com", sitemapHits, 6);
    expect(seeded[0].url).toMatch(/contact/);
    expect(seeded.some(p => p.url === "https://www.nykaa.com/real-page")).toBe(true);
  });

  it("does not duplicate a path already found in the sitemap", () => {
    const sitemapHits = [{ url: "https://www.nykaa.com/contact-us/", score: 95 }];
    const seeded = withCorporateSeeds("https://www.nykaa.com", sitemapHits, 8);
    const contactUs = seeded.filter(p => /\/contact-us\/?$/.test(p.url));
    expect(contactUs).toHaveLength(1);
  });

  it("returns the ranked list unchanged when the website cannot be parsed", () => {
    const ranked = [{ url: "https://x.com/a", score: 10 }];
    expect(withCorporateSeeds("not a url", ranked, 8)).toEqual(ranked);
  });

  it("seeds the corporate paths that carry contact data", () => {
    expect(CORPORATE_SEED_PATHS).toContain("/investor-relations");
    expect(CORPORATE_SEED_PATHS).toContain("/terms-conditions");
  });
});

describe("timestamp guard still holds after the newline fix", () => {
  it("rejects epoch values and dates", () => {
    expect(looksLikeTimestampOrDate("1684827062")).toBe(true);
    expect(looksLikeTimestampOrDate("28102025")).toBe(true);
  });

  it("accepts an Indian mobile number", () => {
    expect(looksLikeTimestampOrDate("7676600900")).toBe(false);
  });
});
