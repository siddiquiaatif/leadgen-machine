import { describe, it, expect } from "vitest";
import {
  harvestOfficersFromPage,
  harvestOfficers,
  isNameLine,
  isTitleLine,
  isOfficerPageUrl,
} from "./officerHarvest";

/**
 * Fixtures are copied verbatim from live pages (see notes/officer-layouts.md) so the
 * tests fail if the harvester regresses on a layout that actually exists, rather than
 * on one I invented.
 */

const NYKAA_BOARD = `Title: Board Of Directors
URL Source: https://www.nykaa.com/board-of-directors
Markdown Content:
Health & Wellness
Men
Fragrance
Board Of Directors
Falguni Nayar
Executive Chairperson,
Managing Director
and Chief Executive Officer
Sanjay Nayar
Non-Executive Director
Adwaita Nayar
Executive Director
Anchit Nayar
Executive Director
Dipak Gupta
Independent Director
Anita Ramachandran
Independent Director
Milan Khakhar
Non-Executive Director
Santosh Desai
Independent Director
Pradeep Parameswaran
Independent Director
Seshashayee Sridhara
Independent Director
Milind Sarwate
Independent Director

EXPERIENCE THE NYKAA MOBILE APP`;

const INFOSYS_BOARD = `# Board of Directors
## Co-founder and Chairman of the Board
![Image 20: Nandan M. Nilekani](https://www.infosys.com/photos/nandan.jpg)
#### Nandan M. Nilekani
Co-founder and Chairman of the Board
[Read Bio](https://www.infosys.com/nandan-nilekani.html "Read Bio")
## Executive Member of the Board
![Image 22: Salil Parekh](https://www.infosys.com/photos/salil-parekh.jpg)
#### Salil Parekh
Chief Executive Officer & Managing Director
[Read Bio](https://www.infosys.com/salil-parekh.html "Read Bio")`;

describe("isTitleLine", () => {
  it("accepts single and compound board designations", () => {
    expect(isTitleLine("Independent Director")).toBe(true);
    expect(isTitleLine("Executive Chairperson,")).toBe(true);
    expect(isTitleLine("and Chief Executive Officer")).toBe(true);
    expect(isTitleLine("Chief Executive Officer & Managing Director")).toBe(true);
    expect(isTitleLine("Co-founder and Chairman of the Board")).toBe(true);
  });

  it("rejects a person's name", () => {
    expect(isTitleLine("Falguni Nayar")).toBe(false);
    expect(isTitleLine("Nandan M. Nilekani")).toBe(false);
  });

  it("rejects prose that merely mentions a title", () => {
    // Contains the vocabulary but is a sentence, not a label. This is the class that
    // would otherwise attach a title to whatever name preceded the paragraph.
    expect(
      isTitleLine(
        "The board appointed a new managing director in May following the resignation of the incumbent.",
      ),
    ).toBe(false);
  });
});

describe("isNameLine", () => {
  it("accepts real names including initials and long surnames", () => {
    expect(isNameLine("Falguni Nayar")).toBe(true);
    expect(isNameLine("Nandan M. Nilekani")).toBe(true);
    expect(isNameLine("Seshashayee Sridhara")).toBe(true);
  });

  it("rejects page furniture that is shaped like a name", () => {
    // "Board Of Directors" is two capitalised words plus a particle — structurally
    // identical to a name. Only the stopword list separates them.
    expect(isNameLine("Board Of Directors")).toBe(false);
    expect(isNameLine("Read Bio")).toBe(false);
    expect(isNameLine("Privacy Policy")).toBe(false);
    expect(isNameLine("Investor Relations")).toBe(false);
    expect(isNameLine("Annual Report")).toBe(false);
  });

  it("rejects lines with digits, emails or URLs", () => {
    expect(isNameLine("Suite 100 Mumbai")).toBe(false);
    expect(isNameLine("info@example.com")).toBe(false);
    expect(isNameLine("Visit www.example.com")).toBe(false);
  });
});

describe("harvestOfficersFromPage — Nykaa bare-line layout", () => {
  const got = harvestOfficersFromPage(NYKAA_BOARD, "https://www.nykaa.com/board-of-directors");

  it("finds all 11 directors", () => {
    expect(got).toHaveLength(11);
  });

  it("captures a three-line compound title whole rather than truncating it", () => {
    // The specific regression: stopping at the first title line yields
    // "Executive Chairperson," and silently loses MD + CEO.
    const falguni = got.find(c => c.name === "Falguni Nayar");
    expect(falguni).toBeDefined();
    expect(falguni!.title).toContain("Executive Chairperson");
    expect(falguni!.title).toContain("Managing Director");
    expect(falguni!.title).toContain("Chief Executive Officer");
  });

  it("assigns each director their own title", () => {
    expect(got.find(c => c.name === "Sanjay Nayar")!.title).toBe("Non-Executive Director");
    expect(got.find(c => c.name === "Adwaita Nayar")!.title).toBe("Executive Director");
    expect(got.find(c => c.name === "Milind Sarwate")!.title).toBe("Independent Director");
  });

  it("does not emit the section heading as a person", () => {
    expect(got.some(c => /board of directors/i.test(c.name))).toBe(false);
  });

  it("marks the source as a first-party officer page", () => {
    expect(got.every(c => c.fromOfficerPage)).toBe(true);
    expect(got.every(c => c.source === "https://www.nykaa.com/board-of-directors")).toBe(true);
  });
});

describe("harvestOfficersFromPage — Infosys heading layout", () => {
  const got = harvestOfficersFromPage(
    INFOSYS_BOARD,
    "https://www.infosys.com/about/management-profiles.html",
  );

  it("reads name from the heading and title from the line below", () => {
    const salil = got.find(c => c.name === "Salil Parekh");
    expect(salil).toBeDefined();
    expect(salil!.title).toBe("Chief Executive Officer & Managing Director");
  });

  it("does not double-count a name that also appears in image alt text", () => {
    // "![Image 20: Nandan M. Nilekani](...)" repeats the name; skipping image lines
    // is what prevents two entries for one person.
    const nandans = got.filter(c => c.name === "Nandan M. Nilekani");
    expect(nandans).toHaveLength(1);
  });
});

describe("inline layouts", () => {
  it('reads "Name, Title"', () => {
    const got = harvestOfficersFromPage(
      "Rajesh Kumar, Chief Financial Officer",
      "https://example.com/about",
    );
    expect(got[0]).toMatchObject({ name: "Rajesh Kumar", title: "Chief Financial Officer" });
  });

  it('reads "Title: Name" as used on statutory grievance pages', () => {
    const got = harvestOfficersFromPage(
      "Nodal Officer: Amit Sharma",
      "https://example.com/grievance-redressal",
    );
    expect(got[0]).toMatchObject({
      name: "Amit Sharma",
      title: "Nodal Officer",
      pattern: "title-colon",
    });
  });
});

describe("harvestOfficers — cross-page ordering", () => {
  it("puts first-party officer-page candidates ahead of About-page ones", () => {
    const merged = harvestOfficers([
      { url: "https://example.com/about", text: "Vikram Rao, Chief Marketing Officer" },
      { url: "https://example.com/board-of-directors", text: "Priya Menon\nManaging Director" },
    ]);
    expect(merged[0].name).toBe("Priya Menon");
    expect(merged[0].fromOfficerPage).toBe(true);
  });

  it("dedupes the same person appearing on two pages", () => {
    const merged = harvestOfficers([
      { url: "https://example.com/board-of-directors", text: "Priya Menon\nManaging Director" },
      { url: "https://example.com/about", text: "Priya Menon, Managing Director" },
    ]);
    expect(merged.filter(c => c.name === "Priya Menon")).toHaveLength(1);
  });
});

describe("isOfficerPageUrl", () => {
  it("recognises board, leadership and statutory officer pages", () => {
    expect(isOfficerPageUrl("https://x.com/board-of-directors")).toBe(true);
    expect(isOfficerPageUrl("https://x.com/company/leadership")).toBe(true);
    expect(isOfficerPageUrl("https://x.com/grievance-redressal")).toBe(true);
    expect(isOfficerPageUrl("https://x.com/contact-us")).toBe(false);
  });
});
