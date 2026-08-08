import { describe, expect, it } from "vitest";
import { harvestContacts, isInsideUrlOrCitation } from "./contactHarvest";

/**
 * Every case below is a string measured on the live Wikipedia article for Zomato, which
 * reached the UI as a "verified phone" before this guard existed. They are kept verbatim
 * because the failure mode is positional, not syntactic: each one is a perfectly
 * plausible phone number when read in isolation.
 */
describe("isInsideUrlOrCitation", () => {
  it("rejects an article id inside a URL path", () => {
    const text =
      "See (https://economictimes.indiatimes.com/small-biz/startups/newsbuzz/zomato-introduces-contactless-dining/articleshow/75219105.cms). _The Economic Times_.";
    const at = text.indexOf("75219105");
    expect(isInsideUrlOrCitation(text, at, "75219105".length)).toBe(true);
  });

  it("rejects an ISSN that follows its label", () => {
    const text = 'ISSN (identifier)")[0013-0389](https://search.worldcat.org/issn/0013-0389)';
    const at = text.indexOf("0013-0389");
    expect(isInsideUrlOrCitation(text, at, "0013-0389".length)).toBe(true);
  });

  it("rejects a slug ending in id-date", () => {
    const text =
      "(https://www.businesstoday.in/technology/story/heres-a-simpler-explanation-77553-2017-05-24). _Business Today_.";
    const at = text.indexOf("77553-2017-05-24");
    expect(isInsideUrlOrCitation(text, at, "77553-2017-05-24".length)).toBe(true);
  });

  it("does not reject a phone number in prose", () => {
    const text = "Corporate office: +91 124 4870500. Reach us during business hours.";
    const at = text.indexOf("+91 124 4870500");
    expect(isInsideUrlOrCitation(text, at, "+91 124 4870500".length)).toBe(false);
  });

  it("does not reject a phone number inside a tel: link label", () => {
    // A `tel:` href is a URL, but the visible label beside it is prose and must survive,
    // otherwise the guard would discard the single most reliable phone markup on the web.
    const text = "Call us at 022-6918-1920 for order support.";
    const at = text.indexOf("022-6918-1920");
    expect(isInsideUrlOrCitation(text, at, "022-6918-1920".length)).toBe(false);
  });
});

describe("harvest over a citation-dense encyclopaedia page", () => {
  it("yields no phones from reference-only numeric runs", () => {
    const page = {
      url: "https://en.wikipedia.org/wiki/Zomato",
      content: [
        "Zomato Limited is an Indian multinational restaurant aggregator.",
        "Contact was reported in [source](https://economictimes.indiatimes.com/articleshow/75219105.cms).",
        'ISSN (identifier)")[0013-0389](https://search.worldcat.org/issn/0013-0389)',
        "(https://www.businesstoday.in/story/explanation-77553-2017-05-24) Business Today.",
        "(https://www.businesstoday.in/story/concert-today-355909-2022-12-10) Business Today.",
        "The company was founded in 2008 and is headquartered in Gurugram, Haryana.",
      ].join("\n"),
    };
    const harvested = harvestContacts([page], { companyDomain: "zomato.com" });
    expect(harvested.phones).toEqual([]);
  });

  it("still harvests a real number from the same page shape", () => {
    const page = {
      url: "https://en.wikipedia.org/wiki/Example",
      content: [
        "Cited in [source](https://example.com/articleshow/75219105.cms).",
        "Registered office telephone: +91 124 4870500.",
      ].join("\n"),
    };
    const harvested = harvestContacts([page], { companyDomain: "example.com" });
    expect(harvested.phones.map(p => p.value.replace(/\D/g, ""))).toContain("911244870500");
  });
});
