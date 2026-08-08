/**
 * Tofler adapter tests.
 *
 * The HTML fixtures below are transcribed from the live Nykaa page
 * (https://www.tofler.in/company/L52600MH2012PLC230136, fetched 2026-08-08), not
 * invented — including the quirks that broke a naive parser: the `Shareholder` badge
 * nested inside the name cell, `Ceo` title-cased, and `&lt;HIDDEN&gt;` in the DIN
 * column for KMP rows.
 */

import { describe, expect, it } from "vitest";
import {
  deobfuscateEmail,
  isValidCin,
  normaliseDesignation,
  parseToflerDetails,
  parseToflerOfficers,
  validEmailOrUndefined,
} from "./toflerAdapter";

const PEOPLE_HTML = `
<section class="container module" id="other-module">
  <table><tbody>
    <tr><td>Not a person</td><td>Some other table</td><td>123</td></tr>
  </tbody></table>
</section>
<section class="container module" id="people-module">
  <div class="table_wrapper colorfulRowWrapper">
  <table class="responsive-table collapse overflow-x-scroll nowrap w-full">
    <thead><tr class="bg-light text-left"><th>Designation</th><th>Name</th><th>DIN/PAN</th><th>Tenure</th></tr></thead>
    <tbody>
      <tr><td>Director </td>
        <td class="flex-col gap-8"><a href="/anita-ramachandran/director/00118188">Anita Ramachandran</a><div class="badge success"> <div></div> Shareholder </div> </td>
        <td>00118188</td><td>11 years</td></tr>
      <tr><td>Managing Director </td>
        <td class="flex-col gap-8"><a href="/falguni-sanjay-nayar/director/00003633">Falguni Sanjay Nayar</a></td>
        <td>00003633</td><td>14 years</td></tr>
      <tr><td>Ceo </td>
        <td class="flex-col gap-8">Falguni Sanjay Nayar</td>
        <td>&lt;HIDDEN&gt;</td><td>8 years</td></tr>
      <tr><td>Cfo </td>
        <td class="flex-col gap-8">Padmanabhan Ganesh</td>
        <td>&lt;HIDDEN&gt;</td><td>3 years</td></tr>
      <tr><td>Additional Director </td>
        <td class="flex-col gap-8"><a href="/dipak-gupta/director/00004771">Dipak Gupta</a></td>
        <td>00004771</td><td>1 years</td></tr>
    </tbody>
  </table></div>
</section>
`;

const DETAILS_HTML = `
<div class="row mt-sm">
  <h3>Registered Details</h3>
  <div><span>CIN</span><span>L52600MH2012PLC230136</span></div>
  <div><span>PAN</span><span>AABCF9661J</span></div>
  <div><span>Incorporation</span><span>2012, 14.3 years</span></div>
  <div><span>Company Email</span><span>nykaacompanysecretary[at]nykaa[dot]com</span></div>
  <div><span>Paid up Capital</span><span>&#8377; 286.2  Cr</span></div>
  <div><span>Authorised Capital</span><span>&#8377; 325.0  Cr</span></div>
  <div><span>AGM</span><span>Aug 2025</span></div>
  <div><span>Type</span><span>Public</span></div>
</div>
`;

describe("isValidCin", () => {
  it("accepts real listed and unlisted CINs", () => {
    expect(isValidCin("L52600MH2012PLC230136")).toBe(true);
    expect(isValidCin("U52300MH2013PLC249758")).toBe(true);
  });

  it("rejects malformed values that would otherwise be interpolated into a URL", () => {
    expect(isValidCin("")).toBe(false);
    expect(isValidCin("NOTACIN")).toBe(false);
    expect(isValidCin("L52600MH2012PLC23013")).toBe(false); // one digit short
    expect(isValidCin("../../etc/passwd")).toBe(false);
    expect(isValidCin("L52600MH2012PLC230136 OR 1=1")).toBe(false);
  });
});

describe("deobfuscateEmail", () => {
  it("decodes Tofler's [at]/[dot] encoding", () => {
    expect(deobfuscateEmail("nykaacompanysecretary[at]nykaa[dot]com")).toBe(
      "nykaacompanysecretary@nykaa.com",
    );
  });

  it("handles the parenthesised variant and stray spacing", () => {
    expect(deobfuscateEmail("info (at) example (dot) co (dot) in")).toBe("info@example.co.in");
  });

  it("leaves an already-plain address untouched", () => {
    expect(deobfuscateEmail("legal@growmaxindia.co.in")).toBe("legal@growmaxindia.co.in");
  });
});

describe("normaliseDesignation", () => {
  it("upper-cases acronym roles that Tofler title-cases", () => {
    expect(normaliseDesignation("Ceo ")).toBe("CEO");
    expect(normaliseDesignation("Cfo")).toBe("CFO");
    expect(normaliseDesignation("Cto")).toBe("CTO");
  });

  it("expands MD to its full form", () => {
    expect(normaliseDesignation("Md")).toBe("Managing Director");
  });

  it("preserves multi-word roles", () => {
    expect(normaliseDesignation("Managing Director ")).toBe("Managing Director");
    expect(normaliseDesignation("Additional Director")).toBe("Additional Director");
  });
});

describe("parseToflerOfficers", () => {
  const officers = parseToflerOfficers(PEOPLE_HTML);

  it("extracts every officer row", () => {
    expect(officers).toHaveLength(5);
  });

  it("does not read rows from other tables on the page", () => {
    expect(officers.some(o => o.name === "Some other table")).toBe(false);
  });

  it("strips the Shareholder badge nested inside the name cell", () => {
    const anita = officers.find(o => o.din === "00118188");
    expect(anita?.name).toBe("Anita Ramachandran");
  });

  it("captures CEO and CFO — the roles asked about — with normalised casing", () => {
    expect(officers.find(o => o.designation === "CEO")?.name).toBe("Falguni Sanjay Nayar");
    expect(officers.find(o => o.designation === "CFO")?.name).toBe("Padmanabhan Ganesh");
  });

  it("does not turn a masked DIN into a literal identifier", () => {
    const ceo = officers.find(o => o.designation === "CEO");
    expect(ceo?.din).toBeUndefined();
    expect(officers.some(o => o.din?.includes("HIDDEN"))).toBe(false);
  });

  it("keeps the DIN where it is disclosed", () => {
    expect(officers.find(o => o.name === "Falguni Sanjay Nayar" && o.designation === "Managing Director")?.din)
      .toBe("00003633");
    expect(officers.find(o => o.name === "Dipak Gupta")?.din).toBe("00004771");
  });

  it("records tenure as the raw duration string", () => {
    expect(officers.find(o => o.name === "Dipak Gupta")?.tenure).toBe("1 years");
  });

  it("returns nothing when the people module is absent", () => {
    expect(parseToflerOfficers("<html><body>No people here</body></html>")).toEqual([]);
  });
});

describe("parseToflerDetails", () => {
  const d = parseToflerDetails(DETAILS_HTML);

  it("reads the registered identifiers", () => {
    expect(d.cin).toBe("L52600MH2012PLC230136");
    expect(d.pan).toBe("AABCF9661J");
  });

  it("reduces the incorporation string to a year", () => {
    expect(d.incorporationYear).toBe("2012");
  });

  it("de-obfuscates the company email, which appears on no first-party page", () => {
    expect(d.companyEmail).toBe("nykaacompanysecretary@nykaa.com");
  });

  it("captures capital and AGM particulars", () => {
    expect(d.paidUpCapital).toContain("286.2");
    expect(d.authorisedCapital).toContain("325.0");
    expect(d.lastAgm).toBe("Aug 2025");
    expect(d.companyType).toBe("Public");
  });

  it("returns undefined fields rather than guesses on an unrelated page", () => {
    const empty = parseToflerDetails("<html><body><p>Nothing here</p></body></html>");
    expect(empty.cin).toBeUndefined();
    expect(empty.companyEmail).toBeUndefined();
  });
});

describe("registered-details parsing is scoped to its own block", () => {
  /**
   * Found by running the adapter live rather than by reading the fixture. The labels
   * are ordinary words that recur as <th> headers in unrelated tables, so page-wide
   * matching produced confident nonsense: companyType came back as "Address" and
   * paidUpCapital as "Common Directors".
   */
  const WITH_DECOY_TABLES = `
    <section id="peers">
      <table><thead><tr>
        <th>Name</th><th>Status</th><th>Paid up Capital</th><th>Common Directors</th><th>Address</th>
      </tr></thead><tbody id="directorsTable"></tbody></table>
    </section>
    <section id="locations">
      <table><thead><tr>
        <th class="head_state">State</th><th class="head_type">Type</th><th class="head_address">Address</th>
      </tr></thead><tbody></tbody></table>
    </section>
    <section id="registered">
      <h3>Registered Details</h3>
      <div class="flex-col gap-2"><h3>CIN</h3><span>U52300MH2013PLC249758</span></div>
      <div class="flex-col gap-2"><h3>Paid up Capital</h3><span>&#8377; 22.5  Cr</span></div>
      <div class="flex-col gap-2"><h3>Type</h3><span>Public</span></div>
    </section>
  `;

  it("does not read a value out of a decoy table header", () => {
    const d = parseToflerDetails(WITH_DECOY_TABLES);
    expect(d.paidUpCapital).toContain("22.5");
    expect(d.paidUpCapital).not.toBe("Common Directors");
    expect(d.companyType).toBe("Public");
    expect(d.companyType).not.toBe("Address");
  });

  it("still finds the identifiers inside the scoped block", () => {
    expect(parseToflerDetails(WITH_DECOY_TABLES).cin).toBe("U52300MH2013PLC249758");
  });

  /**
   * The phrase "Registered Details" appears four times on a live page — measured at
   * offsets 15478 / 283719 / 283929 / 286926 for boAt — and the first is a nav link
   * roughly 269 KB before the data. Anchoring on the first occurrence scoped to a
   * region with no values, converting a wrong-value bug into a silent no-value bug.
   */
  it("anchors on the occurrence that carries the labels, not the first mention", () => {
    const withNavDecoy = `
      <nav><section><a href="/x">Registered Details</a></section></nav>
      <div>${"filler ".repeat(400)}</div>
      <section id="real">
        <h3>Registered Details</h3>
        <div><h3>CIN</h3><span>L52600MH2012PLC230136</span></div>
        <div><h3>Company Email</h3><span>nykaacompanysecretary[at]nykaa[dot]com</span></div>
        <div><h3>Type</h3><span>Public</span></div>
      </section>
    `;
    const d = parseToflerDetails(withNavDecoy);
    expect(d.cin).toBe("L52600MH2012PLC230136");
    expect(d.companyEmail).toBe("nykaacompanysecretary@nykaa.com");
    expect(d.companyType).toBe("Public");
  });
});

describe("validEmailOrUndefined", () => {
  /**
   * Tofler truncates long addresses in the markup itself: boAt's is published as
   * `iml[dot]secretarial[at]imaginemarketingindia[dot]c`. A truncated address is
   * worse than none — it looks plausible and bounces silently.
   */
  it("rejects the truncated address Tofler publishes for boAt", () => {
    const decoded = deobfuscateEmail("iml[dot]secretarial[at]imaginemarketingindia[dot]c");
    expect(decoded).toBe("iml.secretarial@imaginemarketingindia.c");
    expect(validEmailOrUndefined(decoded)).toBeUndefined();
  });

  it("accepts a complete address", () => {
    expect(validEmailOrUndefined("nykaacompanysecretary@nykaa.com")).toBe(
      "nykaacompanysecretary@nykaa.com",
    );
  });

  it("accepts a multi-part TLD", () => {
    expect(validEmailOrUndefined("legal@growmaxindia.co.in")).toBe("legal@growmaxindia.co.in");
  });

  it("rejects an address with no TLD at all", () => {
    expect(validEmailOrUndefined("info@localhost")).toBeUndefined();
  });
});
