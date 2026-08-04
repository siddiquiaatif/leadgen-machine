import { describe, it, expect } from "vitest";
import { productResearchQueries } from "./aiEngine";
import { selectSnippets, isPricingPage } from "./selfHostedAi";

/**
 * The first verified live run filled `description` well and the ICP fields poorly,
 * because 4 of the 6 snippets that reached the model were pricing tables. A pricing
 * page states what a product costs and almost never who it is for, so it cannot answer
 * four of the six fields. These tests pin the two fixes: queries that ask for
 * positioning rather than price, and a selector that lets pricing pages lose ties.
 */

function r(url: string, title = "", content = "x"): { url: string; title: string; content: string } {
  return { url, title, content };
}

describe("product research query shaping", () => {
  it("still sends exactly three queries", () => {
    // The evidence budget is sized around three queries; adding a fourth silently
    // increases prompt-eval cost on the ~7 tok/s local box.
    expect(productResearchQueries("Zoho Corporation")).toHaveLength(3);
  });

  it("no longer spends a query on pricing", () => {
    const queries = productResearchQueries("Zoho Corporation");
    for (const q of queries) {
      expect(q.toLowerCase()).not.toContain("pricing");
      expect(q.toLowerCase()).not.toContain("price");
    }
  });

  it("asks for the positioning language the ICP fields need", () => {
    const joined = productResearchQueries("Zoho Corporation").join(" | ").toLowerCase();
    expect(joined).toContain("overview");
    expect(joined).toContain("target customers");
    expect(joined).toContain("industries");
  });

  it("keeps a bare-name query so description grounding is unchanged", () => {
    expect(productResearchQueries("  Zoho Corporation  ")[0]).toBe("Zoho Corporation");
  });

  it("includes the product name in every query", () => {
    for (const q of productResearchQueries("RydLoad")) {
      expect(q).toContain("RydLoad");
    }
  });
});

describe("isPricingPage", () => {
  it("matches pricing and plans URL paths", () => {
    expect(isPricingPage(r("https://acme.com/pricing"))).toBe(true);
    expect(isPricingPage(r("https://acme.com/plans/"))).toBe(true);
    expect(isPricingPage(r("https://acme.com/en/pricing-plans"))).toBe(true);
    expect(isPricingPage(r("https://acme.com/product/pricing"))).toBe(true);
  });

  it("matches unambiguous pricing titles", () => {
    expect(isPricingPage(r("https://acme.com/x", "Acme Pricing"))).toBe(true);
    expect(isPricingPage(r("https://acme.com/x", "Plans and Pricing"))).toBe(true);
  });

  it("does not match substance pages", () => {
    expect(isPricingPage(r("https://acme.com/about"))).toBe(false);
    expect(isPricingPage(r("https://acme.com/product/crm", "Acme CRM for field teams"))).toBe(false);
    expect(isPricingPage(r("https://acme.com/customers"))).toBe(false);
  });

  // The whole reason the check ignores snippet bodies: nearly every SaaS page
  // mentions pricing somewhere, so matching content would demote everything equally
  // and therefore reorder nothing.
  it("ignores the snippet body", () => {
    expect(isPricingPage(r("https://acme.com/about", "About Acme", "See our pricing page for plans"))).toBe(false);
  });

  it("does not match words that merely contain a pricing token", () => {
    expect(isPricingPage(r("https://acme.com/enterprise"))).toBe(false);
    expect(isPricingPage(r("https://acme.com/pricingxyz"))).toBe(false);
  });

  it("survives an unparseable URL", () => {
    expect(isPricingPage(r("not a url", "About us"))).toBe(false);
  });
});

describe("selectSnippets pricing demotion", () => {
  it("puts substance pages ahead of pricing pages from the same host", () => {
    const results = [
      r("https://zoho.com/pricing", "Zoho Pricing"),
      r("https://zoho.com/about", "About Zoho"),
    ];
    const picked = selectSnippets(results, "Zoho", 2);
    expect(picked[0].url).toBe("https://zoho.com/about");
  });

  it("keeps own-domain pricing ahead of third-party substance", () => {
    // A vendor's own pricing page still describes the vendor's own product; a
    // third-party listicle may be about something else entirely.
    const results = [
      r("https://listicle.com/best-crms", "10 best CRMs"),
      r("https://zoho.com/pricing", "Zoho Pricing"),
    ];
    const picked = selectSnippets(results, "Zoho", 2);
    expect(picked[0].url).toBe("https://zoho.com/pricing");
  });

  // Demote, never drop: a thin-evidence run must not become a no-evidence run.
  it("still includes pricing pages when they are all that was found", () => {
    const results = [r("https://zoho.com/pricing", "Zoho Pricing")];
    expect(selectSnippets(results, "Zoho", 6)).toHaveLength(1);
  });

  it("preserves relevance order within each bucket", () => {
    const results = [
      r("https://a.com/one", "One"),
      r("https://b.com/two", "Two"),
      r("https://c.com/three", "Three"),
    ];
    const picked = selectSnippets(results, "Zoho", 6);
    expect(picked.map(p => p.url)).toEqual(results.map(x => x.url));
  });

  it("respects the limit and never exceeds it", () => {
    const results = Array.from({ length: 12 }, (_, i) => r(`https://x${i}.com/about`));
    expect(selectSnippets(results, "Zoho", 6)).toHaveLength(6);
    expect(selectSnippets(results, "Zoho", 0)).toHaveLength(0);
  });

  it("reorders a realistic mixed result set so pricing lands last", () => {
    const results = [
      r("https://zoho.com/pricing", "Zoho Pricing"),
      r("https://capterra.com/zoho/pricing", "Zoho pricing on Capterra"),
      r("https://zoho.com/crm/", "Zoho CRM"),
      r("https://wikipedia.org/wiki/Zoho", "Zoho Corporation"),
    ];
    const picked = selectSnippets(results, "Zoho", 4);
    expect(picked.map(p => p.url)).toEqual([
      "https://zoho.com/crm/",
      "https://zoho.com/pricing",
      "https://wikipedia.org/wiki/Zoho",
      "https://capterra.com/zoho/pricing",
    ]);
  });
});
