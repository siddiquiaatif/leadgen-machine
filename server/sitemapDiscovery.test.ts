import { describe, expect, it } from "vitest";
import {
  parseRobotsSitemaps,
  parseSitemapXml,
  scoreContactLikelihood,
} from "./sitemapDiscovery";

describe("parseRobotsSitemaps", () => {
  it("extracts a sitemap declaration regardless of directive case", () => {
    const body = [
      "User-agent: *",
      "Disallow: /admin",
      "Sitemap: https://example.com/sitemap.xml",
      "SITEMAP: https://example.com/other.xml",
    ].join("\n");
    expect(parseRobotsSitemaps(body)).toEqual([
      "https://example.com/sitemap.xml",
      "https://example.com/other.xml",
    ]);
  });

  it("tolerates leading whitespace and spacing around the colon", () => {
    const body = "  sitemap :   https://example.com/s.xml";
    expect(parseRobotsSitemaps(body)).toEqual(["https://example.com/s.xml"]);
  });

  it("ignores relative or malformed sitemap values", () => {
    const body = "Sitemap: /sitemap.xml\nSitemap: not-a-url";
    expect(parseRobotsSitemaps(body)).toEqual([]);
  });

  it("returns an empty list when robots.txt declares nothing", () => {
    expect(parseRobotsSitemaps("User-agent: *\nDisallow:")).toEqual([]);
  });
});

describe("parseSitemapXml", () => {
  it("recognises a sitemap index and returns its child sitemaps", () => {
    const xml = `<?xml version="1.0"?>
      <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://example.com/sitemap_pages_1.xml</loc></sitemap>
        <sitemap><loc>https://example.com/sitemap_products_1.xml</loc></sitemap>
      </sitemapindex>`;
    const { locs, isIndex } = parseSitemapXml(xml);
    expect(isIndex).toBe(true);
    expect(locs).toHaveLength(2);
  });

  it("recognises a urlset as pages rather than child sitemaps", () => {
    const xml = `<urlset><url><loc>https://example.com/pages/contact</loc></url></urlset>`;
    const { locs, isIndex } = parseSitemapXml(xml);
    expect(isIndex).toBe(false);
    expect(locs).toEqual(["https://example.com/pages/contact"]);
  });

  it("unescapes XML ampersands so query strings stay fetchable", () => {
    const xml = `<urlset><url><loc>https://e.com/s.xml?from=1&amp;to=2</loc></url></urlset>`;
    expect(parseSitemapXml(xml).locs).toEqual(["https://e.com/s.xml?from=1&to=2"]);
  });

  it("tolerates whitespace inside loc elements", () => {
    const xml = `<urlset><url><loc>
        https://example.com/pages/about
      </loc></url></urlset>`;
    expect(parseSitemapXml(xml).locs).toEqual(["https://example.com/pages/about"]);
  });

  it("returns nothing for an empty or non-sitemap document", () => {
    expect(parseSitemapXml("<html><body>hello</body></html>").locs).toEqual([]);
  });
});

describe("scoreContactLikelihood", () => {
  it("ranks a contact page above every other shape", () => {
    const contact = scoreContactLikelihood("https://e.com/pages/contact-us");
    expect(contact).toBeGreaterThan(scoreContactLikelihood("https://e.com/pages/about"));
    expect(contact).toBeGreaterThan(scoreContactLikelihood("https://e.com/pages/careers"));
  });

  it("ranks investor-relations highly — it carries registrar and registered-address data", () => {
    // This is the boAt case: corporate phones and the CIN live only on this page.
    const investor = scoreContactLikelihood("https://e.com/pages/investor-relations");
    expect(investor).toBeGreaterThanOrEqual(90);
    expect(investor).toBeGreaterThan(scoreContactLikelihood("https://e.com/pages/about"));
  });

  it("penalises locale duplicates below their canonical equivalent", () => {
    const canonical = scoreContactLikelihood("https://e.com/pages/investor-relations");
    const locale = scoreContactLikelihood("https://e.com/en-my/pages/investor-relations");
    expect(locale).toBeLessThan(canonical);
    // Still positive: a regional page beats no page at all.
    expect(locale).toBeGreaterThan(0);
  });

  it("scores product, collection and cart URLs at zero", () => {
    expect(scoreContactLikelihood("https://e.com/products/earbuds-450")).toBe(0);
    expect(scoreContactLikelihood("https://e.com/collections/all")).toBe(0);
    expect(scoreContactLikelihood("https://e.com/cart/")).toBe(0);
  });

  it("scores an unrelated page at zero so it is never fetched", () => {
    expect(scoreContactLikelihood("https://e.com/pages/summer-sale")).toBe(0);
  });

  it("recognises German and French statutory imprint pages", () => {
    expect(scoreContactLikelihood("https://e.de/impressum")).toBeGreaterThan(80);
    expect(scoreContactLikelihood("https://e.fr/mentions-legales")).toBeGreaterThan(80);
  });

  it("ranks grievance-officer pages highly for Indian statutory contacts", () => {
    expect(scoreContactLikelihood("https://e.in/pages/grievance-redressal")).toBeGreaterThanOrEqual(90);
  });

  it("prefers a shallow contact page over a deeply nested one", () => {
    const shallow = scoreContactLikelihood("https://e.com/contact");
    const deep = scoreContactLikelihood("https://e.com/a/b/c/d/e/contact");
    expect(shallow).toBeGreaterThan(deep);
  });
});
