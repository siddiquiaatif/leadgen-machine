import { describe, it, expect } from "vitest";
import { lacksContactSignal, isContactishUrl } from "./hostedSearch";

/**
 * Regression cover for the Zomato defect: `www.zomato.com/contact` returned HTTP 200
 * with ~900 characters of app-download shell. It cleared the size floor, occupied a
 * result slot, and reached the model as contact evidence — producing "No phone passed
 * validation" for a company whose switchboard is published on its corporate host.
 */

// Condensed from the live fetch: real page, no address, no mailbox, no number.
const ZOMATO_SHELL = `
Zomato
Get the App
Download the Zomato app for the best experience.
Available on the App Store and Google Play.
Order food online, book a table, discover restaurants near you.
Investor Relations
Careers
Blog
Copyright 2026 Zomato Limited. All rights reserved.
`.repeat(6);

describe("lacksContactSignal", () => {
  it("rejects a contact page that carries no contact data at all", () => {
    expect(lacksContactSignal(ZOMATO_SHELL)).toBe(true);
  });

  it("keeps a page with a mailbox", () => {
    expect(lacksContactSignal("Write to grievance.officer@eternal.com for help.")).toBe(false);
  });

  it("keeps a page with a telephone number", () => {
    expect(lacksContactSignal("Board line: +91 124 4310 000")).toBe(false);
    expect(lacksContactSignal("Call 515.266.5173 during business hours.")).toBe(false);
  });

  it("keeps a page with only a postal address", () => {
    // An address alone is genuine contact data, so one signal is enough to pass.
    expect(
      lacksContactSignal("Registered Office: 139 Tower B, DLF Cyber City, Gurugram"),
    ).toBe(false);
  });
});

describe("isContactishUrl", () => {
  it("recognises the paths fetched in expectation of contact data", () => {
    expect(isContactishUrl("https://www.zomato.com/contact")).toBe(true);
    expect(isContactishUrl("https://x.com/contact-us")).toBe(true);
    expect(isContactishUrl("https://x.com/get-in-touch")).toBe(true);
    expect(isContactishUrl("https://x.de/impressum")).toBe(true);
    expect(isContactishUrl("https://support.example.com/")).toBe(true);
  });

  it("does not judge general pages, which may legitimately carry no contact data", () => {
    // The guard must stay narrow: an about or board page with prose and no phone number
    // is still useful evidence and must not be discarded.
    expect(isContactishUrl("https://www.zomato.com/about")).toBe(false);
    expect(isContactishUrl("https://www.nykaa.com/board-of-directors")).toBe(false);
    expect(isContactishUrl("https://en.wikipedia.org/wiki/Zomato")).toBe(false);
  });
});
