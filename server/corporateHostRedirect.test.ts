import { describe, it, expect, vi } from "vitest";
import {
  classifyRedirect,
  registrableDomain,
  isNonCorporateHost,
  findCorporateHostMove,
} from "./corporateHostRedirect";

describe("registrableDomain", () => {
  it("collapses www and subdomains to the registrable domain", () => {
    expect(registrableDomain("www.zomato.com")).toBe("zomato.com");
    expect(registrableDomain("investors.eternal.com")).toBe("eternal.com");
    expect(registrableDomain("zomato.com")).toBe("zomato.com");
  });

  it("keeps three labels for second-level suffixes", () => {
    // Collapsing this to `co.uk` would make every UK company look like the same domain.
    expect(registrableDomain("www.example.co.uk")).toBe("example.co.uk");
  });
});

describe("classifyRedirect", () => {
  it("accepts the measured Zomato -> Eternal corporate move", () => {
    const move = classifyRedirect(
      "https://www.zomato.com/investor-relations",
      301,
      "https://www.eternal.com/investor-relations",
    );
    expect(move).not.toBeNull();
    expect(move!.domain).toBe("eternal.com");
    expect(move!.origin).toBe("https://www.eternal.com");
  });

  it("rejects 302, because a temporary redirect is not a claim about permanent location", () => {
    // This is exactly what locale routing emits, e.g. zomato.com/contact-us -> /pt/contact-us.
    expect(
      classifyRedirect("https://www.zomato.com/contact", 302, "https://www.eternal.com/contact"),
    ).toBeNull();
  });

  it("rejects same-domain redirects, including www and path changes", () => {
    expect(
      classifyRedirect("https://zomato.com/about", 301, "https://www.zomato.com/about"),
    ).toBeNull();
    expect(classifyRedirect("https://www.zomato.com/about", 301, "/about-us")).toBeNull();
  });

  it("rejects CDN, social and SaaS destinations", () => {
    expect(isNonCorporateHost("d1m0gkspj3l6or.cloudfront.net")).toBe(true);
    expect(isNonCorporateHost("company.zendesk.com")).toBe(true);
    expect(
      classifyRedirect("https://acme.com/about", 301, "https://www.linkedin.com/company/acme"),
    ).toBeNull();
    // ...but a genuine corporate host is not on the blocklist.
    expect(isNonCorporateHost("www.eternal.com")).toBe(false);
  });

  it("rejects non-http schemes and unparseable locations", () => {
    expect(classifyRedirect("https://acme.com/about", 301, "mailto:info@acme.com")).toBeNull();
    expect(classifyRedirect("https://acme.com/about", 301, null)).toBeNull();
  });
});

describe("findCorporateHostMove", () => {
  it("returns the strongest signal when several paths redirect", async () => {
    // `/investor-relations` is probed before `/contact`, so it must win.
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const u = String(url);
      const location = u.includes("investor-relations")
        ? "https://www.eternal.com/investor-relations"
        : "https://www.other.com/contact";
      return {
        status: 301,
        headers: { get: (h: string) => (h.toLowerCase() === "location" ? location : null) },
      } as unknown as Response;
    });

    const move = await findCorporateHostMove("https://www.zomato.com", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(move?.domain).toBe("eternal.com");
  });

  it("returns null when nothing has moved, and never throws on network failure", async () => {
    const ok = vi.fn(async () => ({ status: 200, headers: { get: () => null } }) as unknown as Response);
    expect(await findCorporateHostMove("https://www.nykaa.com", { fetchImpl: ok as unknown as typeof fetch })).toBeNull();

    const boom = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    expect(
      await findCorporateHostMove("https://www.nykaa.com", { fetchImpl: boom as unknown as typeof fetch }),
    ).toBeNull();
  });

  it("ignores a website with no usable scheme", async () => {
    const fetchImpl = vi.fn();
    expect(await findCorporateHostMove("zomato.com", { fetchImpl: fetchImpl as unknown as typeof fetch })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
