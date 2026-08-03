import { describe, expect, it } from "vitest";
import { buildCacheKey, normalizeCompanyName, normalizeDomain } from "./researchCache";

describe("normalizeCompanyName", () => {
  it("treats legal-form variants of the same company as one identity", () => {
    const forms = [
      "Acme Logistics Pvt Ltd",
      "ACME Logistics Private Limited",
      "Acme Logistics Pvt. Ltd.",
      "  acme   logistics  limited ",
    ];
    const keys = new Set(forms.map(normalizeCompanyName));
    expect(keys.size).toBe(1);
    expect([...keys][0]).toBe("acme-logistics");
  });

  it("keeps genuinely different companies apart", () => {
    expect(normalizeCompanyName("Acme Logistics")).not.toBe(
      normalizeCompanyName("Acme Chemicals")
    );
  });

  it("strips punctuation and diacritics without merging distinct names", () => {
    expect(normalizeCompanyName("Café Néro Ltd.")).toBe("cafe-nero");
  });
});

describe("normalizeDomain", () => {
  it("reduces urls and hosts to the same bare domain", () => {
    const variants = [
      "https://www.acme.co.in/contact?ref=1",
      "http://acme.co.in",
      "ACME.co.in",
      "www.acme.co.in/",
    ];
    expect(new Set(variants.map(normalizeDomain)).size).toBe(1);
    expect(normalizeDomain(variants[0])).toBe("acme.co.in");
  });

  it("rejects values that are not domains", () => {
    expect(normalizeDomain("not a website")).toBe("");
    expect(normalizeDomain("")).toBe("");
  });
});

describe("buildCacheKey", () => {
  it("prefers the domain, so differently-named leads on one domain share an entry", () => {
    const a = buildCacheKey({ companyName: "Acme Logistics Pvt Ltd", website: "https://acme.co.in" });
    const b = buildCacheKey({ companyName: "ACME LOGISTICS", website: "www.acme.co.in/about" });
    expect(a).toBe(b);
    expect(a).toContain(":d:acme.co.in");
  });

  it("does NOT merge same-named companies in different regions", () => {
    // The failure this guards against is serving one company's directors as
    // another's — worse for a verified-data product than a cache miss.
    const nagpur = buildCacheKey({ companyName: "Sharma Traders", location: "Nagpur, Maharashtra, India" });
    const surat = buildCacheKey({ companyName: "Sharma Traders", location: "Surat, Gujarat, India" });
    expect(nagpur).not.toBe(surat);
  });

  it("returns an empty key for an unusable identity so callers skip the cache", () => {
    expect(buildCacheKey({ companyName: "   " })).toBe("");
  });

  it("separates cache kinds so different payload shapes never collide", () => {
    const extract = buildCacheKey({ companyName: "Acme", website: "acme.com" }, "verified-extract");
    const other = buildCacheKey({ companyName: "Acme", website: "acme.com" }, "enrichment");
    expect(extract).not.toBe(other);
  });
});
