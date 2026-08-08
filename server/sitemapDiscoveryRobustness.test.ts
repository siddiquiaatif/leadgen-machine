import { describe, expect, it } from "vitest";
import { parseSitemapXml, scoreContactLikelihood } from "./sitemapDiscovery";

/**
 * Regressions found by running discovery against a retailer (nykaa.com) after it had
 * only ever been validated against boAt. Each failure below was SILENT — it produced a
 * plausible-looking empty or wrong result rather than an error.
 */
describe("product paths cannot masquerade as contact pages", () => {
  it("rejects a product slug that contains the word 'contact'", () => {
    // The original rule was /contact/i, which matches this URL. Eight such pages
    // scored 100 on nykaa.com and consumed the entire fetch budget.
    expect(scoreContactLikelihood("https://www.nykaa.com/dp/red-contact-lenses")).toBe(0);
    expect(scoreContactLikelihood("https://www.nykaa.com/dp/black-contact-lenses")).toBe(0);
  });

  it("still ranks a genuine contact page at full confidence", () => {
    expect(scoreContactLikelihood("https://www.nykaa.com/contact-us")).toBeGreaterThanOrEqual(100);
    expect(scoreContactLikelihood("https://example.com/pages/contact")).toBeGreaterThanOrEqual(100);
  });

  it("outranks a product page with a real contact page", () => {
    const product = scoreContactLikelihood("https://shop.example.com/p/contact-lens-solution");
    const contact = scoreContactLikelihood("https://shop.example.com/contact-us");
    expect(contact).toBeGreaterThan(product);
  });

  it("rejects the common retailer detail prefixes", () => {
    for (const u of [
      "https://x.com/product/about-us-mug",
      "https://x.com/collections/support-bras",
      "https://x.com/reviews/investor-book",
    ]) {
      expect(scoreContactLikelihood(u)).toBe(0);
    }
  });

  it("keeps scoring investor and grievance pages, which carry corporate contacts", () => {
    expect(scoreContactLikelihood("https://www.boat-lifestyle.com/pages/investor-relations")).toBeGreaterThan(0);
    expect(scoreContactLikelihood("https://example.com/nodal-officer")).toBeGreaterThan(0);
  });
});

describe("parsing sitemaps that arrive through Jina Reader", () => {
  it("reads markdown-linkified entries when the XML tags have been stripped", () => {
    // Jina renders XML as markdown, so `<loc>` never appears. The parser previously
    // returned an empty list and the caller reported "no sitemap".
    const body = [
      "[https://www.nykaa.com/sitemap-v2/sitemap-products-index.xml](https://www.nykaa.com/sitemap-v2/sitemap-products-index.xml)",
      "[https://www.nykaa.com/sitemap-v2/sitemap-dp-index.xml](https://www.nykaa.com/sitemap-v2/sitemap-dp-index.xml)",
    ].join("\n");
    const out = parseSitemapXml(body);
    expect(out.locs).toHaveLength(2);
    expect(out.locs[0]).toContain("sitemap-products-index.xml");
  });

  it("infers index-ness from the payload when the root element is gone", () => {
    const body = [
      "[https://x.com/sitemap-a.xml](https://x.com/sitemap-a.xml)",
      "[https://x.com/sitemap-b.xml](https://x.com/sitemap-b.xml)",
    ].join("\n");
    expect(parseSitemapXml(body).isIndex).toBe(true);
  });

  it("treats a markdown list of ordinary pages as a leaf sitemap", () => {
    const body = [
      "[https://x.com/contact-us](https://x.com/contact-us)",
      "[https://x.com/about](https://x.com/about)",
      "[https://x.com/careers](https://x.com/careers)",
    ].join("\n");
    const out = parseSitemapXml(body);
    expect(out.isIndex).toBe(false);
    expect(out.locs).toHaveLength(3);
  });

  it("falls back to bare URLs, one per line", () => {
    const out = parseSitemapXml("https://x.com/contact\nhttps://x.com/about\n");
    expect(out.locs).toEqual(["https://x.com/contact", "https://x.com/about"]);
  });

  it("prefers real XML when tags are present", () => {
    const xml = `<?xml version="1.0"?><urlset><url><loc>https://x.com/contact</loc></url></urlset>`;
    const out = parseSitemapXml(xml);
    expect(out.locs).toEqual(["https://x.com/contact"]);
    expect(out.isIndex).toBe(false);
  });

  it("returns nothing for a body with no URLs at all", () => {
    expect(parseSitemapXml("404 Not Found\nnginx").locs).toEqual([]);
  });
});
