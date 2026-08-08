import { describe, it, expect } from "vitest";
import { parseBingMarkdown } from "./hostedSearch";

/**
 * These shapes are transcribed from real Bing-via-Jina responses observed while
 * probing the search leg. The numbered-list variant is the one that silently
 * cost us every result on directory-flavoured queries.
 */

const PLAIN_HEADINGS = `
Title: nykaa contact - Search

Markdown Content:
## [Nykaa Contact Us](https://www.nykaa.com/contact-us)
Reach Nykaa customer support for orders and returns.

## [FSN E-Commerce Ventures Investor Relations](https://www.nykaa.com/investor-relations)
Corporate office address and investor contacts.
`;

const NUMBERED_HEADINGS = `
Title: nykaa justdial indiamart tradeindia listing - Search

Markdown Content:
1.   ## [Nykaa on Justdial](https://www.justdial.com/Mumbai/Nykaa)
Contact details and address listing for Nykaa.

2.   ## [Nykaa Cosmetics - IndiaMART](https://www.indiamart.com/nykaa-cosmetics)
Wholesale supplier listing with enquiry contact.

3.   ## [Nykaa TradeIndia](https://www.tradeindia.com/nykaa)
Business listing and product catalogue.
`;

describe("parseBingMarkdown", () => {
  it("parses plain '## [Title](url)' headings", () => {
    const out = parseBingMarkdown(PLAIN_HEADINGS);
    expect(out.status).toBe("ok");
    expect(out.results).toHaveLength(2);
    expect(out.results[0].url).toBe("https://www.nykaa.com/contact-us");
    expect(out.results[0].content).toContain("customer support");
  });

  it("parses numbered-list headings — the regression that lost all directory results", () => {
    const out = parseBingMarkdown(NUMBERED_HEADINGS);
    expect(out.status).toBe("ok");
    expect(out.results).toHaveLength(3);
    expect(out.results.map(r => r.url)).toEqual([
      "https://www.justdial.com/Mumbai/Nykaa",
      "https://www.indiamart.com/nykaa-cosmetics",
      "https://www.tradeindia.com/nykaa",
    ]);
  });

  it("parses bulleted headings too", () => {
    const md = `- ## [Example Co](https://example.com/contact)\nSome snippet here.`;
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("ok");
    expect(out.results[0].url).toBe("https://example.com/contact");
  });

  it("unwraps Bing /ck/a redirects back to the real destination", () => {
    const target = "https://www.tofler.in/nykaa/company/U52600MH2012PLC230136";
    const b64 = Buffer.from(target, "utf-8").toString("base64");
    const md = `## [Tofler Nykaa](https://www.bing.com/ck/a?!&&u=a1${b64}&ntb=1)\nCompany master data.`;
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("ok");
    expect(out.results[0].url).toBe(target);
  });

  it("drops Bing chrome links that are not unwrappable", () => {
    const md = `## [Images](https://www.bing.com/images/search?q=nykaa)\nImage results.`;
    const out = parseBingMarkdown(md);
    expect(out.results).toHaveLength(0);
  });

  it("deduplicates the same URL appearing twice", () => {
    const md = [
      "## [A](https://example.com/contact)",
      "First snippet.",
      "",
      "## [A again](https://example.com/contact/)",
      "Second snippet.",
    ].join("\n");
    const out = parseBingMarkdown(md);
    expect(out.results).toHaveLength(1);
  });

  it("keeps a result whose snippet is missing (URL is still fetchable)", () => {
    const md = `## [No Snippet Co](https://example.com/about)\n\n## [Other](https://other.com/x)\nHas one.`;
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("ok");
    expect(out.results[0].url).toBe("https://example.com/about");
    expect(out.results[0].content).toBe("");
  });

  it("reports 'empty' when the page genuinely has no results", () => {
    const md = `Title: zzzqqq - Search\n\nMarkdown Content:\nThere are no results for zzzqqq.`;
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("empty");
    expect(out.results).toHaveLength(0);
  });

  it("reports 'unreadable' when links exist but none parse — so regressions are visible", () => {
    const md = [
      "Title: something - Search",
      "Some layout we do not understand:",
      "<div>[One](https://a.example.com/x)</div>",
      "<div>[Two](https://b.example.com/y)</div>",
      "<div>[Three](https://c.example.com/z)</div>",
    ].join("\n");
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("unreadable");
    if (out.status === "unreadable") {
      expect(out.linkCount).toBeGreaterThanOrEqual(3);
    }
  });

  it("does not classify a bing-chrome-only page as unreadable", () => {
    const md = [
      "Title: x - Search",
      "[Images](https://www.bing.com/images/search?q=x)",
      "[Videos](https://www.bing.com/videos/search?q=x)",
      "[Maps](https://www.bing.com/maps?q=x)",
      "No results found.",
    ].join("\n");
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("empty");
  });

  it("respects the result limit", () => {
    const md = Array.from({ length: 12 }, (_, i) =>
      `## [Co ${i}](https://example${i}.com/contact)\nSnippet ${i}.`,
    ).join("\n\n");
    const out = parseBingMarkdown(md, 4);
    expect(out.results).toHaveLength(4);
  });

  it("parses results that sit beyond a 2,600-char truncation head budget", () => {
    // Regression guard for the truncation bug: Bing emits ~2,750 chars of nav
    // chrome before the first organic result. If search bodies are ever
    // head/tail truncated again, this shape stops parsing.
    const chrome = Array.from(
      { length: 60 },
      (_, i) => `*   [Nav item ${i}](https://www.bing.com/ck/a?nav=${i}&more=padding-text-to-grow-the-body)`,
    ).join("\n");
    expect(chrome.length).toBeGreaterThan(2600);
    const md = `${chrome}\n## [Real Result](https://example.com/contact-us)\nThe actual snippet.`;
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("ok");
    expect(out.results[0].url).toBe("https://example.com/contact-us");
  });

  it("ignores Bing nav redirects that decode to site-relative paths", () => {
    // /images/search?q=... base64 — an unpadded payload that must not become a result.
    const rel = Buffer.from("/images/search?q=nykaa&FORM=HDRSC2", "utf-8")
      .toString("base64")
      .replace(/=+$/, "");
    const md = `## [Images](https://www.bing.com/ck/a?!&&u=a1${rel}&ntb=1)\nImage results.`;
    const out = parseBingMarkdown(md);
    expect(out.results).toHaveLength(0);
  });

  it("decodes unpadded base64 redirect payloads without truncating the URL", () => {
    const target = "https://www.nykaa.com/brands/nykaa-cosmetics/c/1937";
    const unpadded = Buffer.from(target, "utf-8").toString("base64").replace(/=+$/, "");
    const md = `## [Nykaa Cosmetics](https://www.bing.com/ck/a?!&&u=a1${unpadded}&ntb=1)\nSnippet.`;
    const out = parseBingMarkdown(md);
    expect(out.status).toBe("ok");
    expect(out.results[0].url).toBe(target);
  });
});
