/**
 * Coverage for the Leads-table verified-contacts filter.
 *
 * The filter runs on the same `verifiedSummary` distillation the table row and
 * the Excel export use, so these specs pin the honesty rules: an extract that
 * found nothing must not count as "has verified contacts", and a hard-bounced
 * address must not count as a usable route.
 */
import { describe, expect, it } from "vitest";
import {
  matchesVerifiedFilter,
  verifiedSummary,
  VERIFIED_FILTER_HINTS,
  VERIFIED_FILTER_LABELS,
  type VerifiedFilter,
} from "../shared/verifiedSummary";

/** Build a lead row carrying the given extract, as stored in the DB column. */
function lead(extract: unknown, website?: string) {
  return {
    verifiedExtract: extract === undefined ? null : JSON.stringify(extract),
    website: website ?? null,
  };
}

const verifiedPhone = (value: string, kind = "mobile") => ({ value, normalized: value, kind, status: "verified" });

const FULL = lead({
  legalName: "Balaji Wafers Private Limited",
  companyDomain: "balajiwafers.com",
  extractedAt: 1_770_000_000_000,
  people: [
    { name: "Chandubhai Virani", title: "Managing Director", role: "both", since: "1995", source: "MCA" },
    { name: "Kanubhai Virani", title: "Director", role: "current", since: "2001", source: "MCA" },
  ],
  companyPhones: [verifiedPhone("+919879001716"), verifiedPhone("+919039993805", "landline")],
  companyEmails: [
    { value: "info@balajiwafers.com", confidence: "domain_only", onCompanyDomain: true, isRoleAddress: true },
  ],
});

/** Extraction completed but the company publishes nothing usable. */
const EMPTY_EXTRACT = lead({
  legalName: "Silent Trading Co",
  companyDomain: "",
  people: [],
  companyPhones: [],
  companyEmails: [],
});

const NOT_EXTRACTED = lead(undefined, "https://www.example.com/contact");

describe("matchesVerifiedFilter", () => {
  it("'any' admits every lead regardless of state", () => {
    for (const row of [FULL, EMPTY_EXTRACT, NOT_EXTRACTED]) {
      expect(matchesVerifiedFilter(verifiedSummary(row), "any")).toBe(true);
    }
  });

  it("'verified' admits a lead with a reachable route", () => {
    expect(matchesVerifiedFilter(verifiedSummary(FULL), "verified")).toBe(true);
  });

  it("'verified' rejects a completed extract that found no contacts", () => {
    const summary = verifiedSummary(EMPTY_EXTRACT);
    expect(summary.hasExtract).toBe(true);
    expect(matchesVerifiedFilter(summary, "verified")).toBe(false);
  });

  it("'verified' rejects a lead that was never extracted", () => {
    expect(matchesVerifiedFilter(verifiedSummary(NOT_EXTRACTED), "verified")).toBe(false);
  });

  it("a phone alone satisfies 'verified' and 'phone' but not 'email'", () => {
    const summary = verifiedSummary(lead({
      people: [],
      companyPhones: [verifiedPhone("+919876543210")],
      companyEmails: [],
    }));
    expect(matchesVerifiedFilter(summary, "verified")).toBe(true);
    expect(matchesVerifiedFilter(summary, "phone")).toBe(true);
    expect(matchesVerifiedFilter(summary, "email")).toBe(false);
  });

  it("an email alone satisfies 'verified' and 'email' but not 'phone'", () => {
    const summary = verifiedSummary(lead({
      people: [],
      companyPhones: [],
      companyEmails: [{ value: "sales@acme.com", confidence: "domain_only", onCompanyDomain: true }],
    }));
    expect(matchesVerifiedFilter(summary, "verified")).toBe(true);
    expect(matchesVerifiedFilter(summary, "email")).toBe(true);
    expect(matchesVerifiedFilter(summary, "phone")).toBe(false);
  });

  it("unverified phones do not qualify for 'phone'", () => {
    const summary = verifiedSummary(lead({
      people: [],
      companyPhones: [{ value: "+91 836 XXXXXXX", normalized: "", kind: "unknown", status: "unverified" }],
      companyEmails: [],
    }));
    expect(summary.phones).toHaveLength(0);
    expect(matchesVerifiedFilter(summary, "phone")).toBe(false);
    expect(matchesVerifiedFilter(summary, "verified")).toBe(false);
  });

  it("a suppressed (hard-bounced) address is not a usable route", () => {
    const summary = verifiedSummary(lead({
      people: [],
      companyPhones: [],
      companyEmails: [
        { value: "dead@acme.com", confidence: "domain_only", onCompanyDomain: true, suppressed: true },
      ],
    }));
    expect(summary.emails).toHaveLength(1);
    expect(matchesVerifiedFilter(summary, "email")).toBe(false);
    expect(matchesVerifiedFilter(summary, "verified")).toBe(false);
  });

  it("'mailbox_confirmed' only admits send-proven mailboxes", () => {
    const domainOnly = verifiedSummary(lead({
      people: [],
      companyPhones: [],
      companyEmails: [{ value: "info@acme.com", confidence: "domain_only", onCompanyDomain: true }],
    }));
    const confirmed = verifiedSummary(lead({
      people: [],
      companyPhones: [],
      companyEmails: [{ value: "ceo@acme.com", confidence: "mailbox_confirmed", onCompanyDomain: true }],
    }));
    expect(matchesVerifiedFilter(domainOnly, "mailbox_confirmed")).toBe(false);
    expect(matchesVerifiedFilter(confirmed, "mailbox_confirmed")).toBe(true);
  });

  it("a suppressed mailbox-confirmed address is excluded from 'mailbox_confirmed'", () => {
    const summary = verifiedSummary(lead({
      people: [],
      companyPhones: [],
      companyEmails: [
        { value: "ceo@acme.com", confidence: "mailbox_confirmed", onCompanyDomain: true, suppressed: true },
      ],
    }));
    expect(matchesVerifiedFilter(summary, "mailbox_confirmed")).toBe(false);
  });

  it("'management' tracks named people, not contact routes", () => {
    const peopleOnly = verifiedSummary(lead({
      people: [{ name: "Asha Rao", title: "Director", role: "current" }],
      companyPhones: [],
      companyEmails: [],
    }));
    expect(matchesVerifiedFilter(peopleOnly, "management")).toBe(true);
    expect(matchesVerifiedFilter(peopleOnly, "verified")).toBe(false);
    expect(matchesVerifiedFilter(verifiedSummary(EMPTY_EXTRACT), "management")).toBe(false);
  });

  it("'extracted' and 'none' partition the list exactly", () => {
    for (const row of [FULL, EMPTY_EXTRACT, NOT_EXTRACTED]) {
      const summary = verifiedSummary(row);
      const extracted = matchesVerifiedFilter(summary, "extracted");
      const none = matchesVerifiedFilter(summary, "none");
      expect(extracted).not.toBe(none);
    }
  });

  it("'none' selects exactly the leads that still need extraction", () => {
    expect(matchesVerifiedFilter(verifiedSummary(NOT_EXTRACTED), "none")).toBe(true);
    expect(matchesVerifiedFilter(verifiedSummary(FULL), "none")).toBe(false);
  });

  it("malformed stored JSON is treated as not extracted, never as verified", () => {
    const summary = verifiedSummary({ verifiedExtract: '{"people":[{"name":', website: null });
    expect(matchesVerifiedFilter(summary, "none")).toBe(true);
    expect(matchesVerifiedFilter(summary, "verified")).toBe(false);
    expect(matchesVerifiedFilter(summary, "extracted")).toBe(false);
  });

  it("a website alone never counts as a verified contact", () => {
    const summary = verifiedSummary(NOT_EXTRACTED);
    expect(summary.website).toBe("example.com");
    expect(matchesVerifiedFilter(summary, "verified")).toBe(false);
  });

  it("every filter option has a label and an explanatory hint", () => {
    const options: VerifiedFilter[] = [
      "any", "verified", "phone", "email", "mailbox_confirmed", "management", "extracted", "none",
    ];
    for (const opt of options) {
      expect(VERIFIED_FILTER_LABELS[opt]?.length).toBeGreaterThan(0);
      expect(VERIFIED_FILTER_HINTS[opt]?.length).toBeGreaterThan(0);
    }
  });

  it("no filter label or hint claims verification the pipeline cannot prove", () => {
    // Only the mailbox_confirmed option may speak of proof at the mailbox level.
    for (const [key, hint] of Object.entries(VERIFIED_FILTER_HINTS)) {
      if (key === "mailbox_confirmed") continue;
      expect(hint.toLowerCase()).not.toContain("proven to accept");
    }
  });
});
