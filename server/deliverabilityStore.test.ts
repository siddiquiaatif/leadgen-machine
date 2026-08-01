import { describe, expect, it } from "vitest";
import { effectiveGrade, ASSESSMENT_TTL_MS } from "./deliverabilityStore";
import type { EmailDeliverability } from "../drizzle/schema";

/**
 * The invariant under test: a "confirmed" verdict may ONLY come from real send
 * feedback. DNS assessment can never produce one, and real send feedback always
 * overrides DNS optimism. This is the line between honest and dishonest output.
 */

function row(overrides: Partial<EmailDeliverability> = {}): EmailDeliverability {
  return {
    id: 1,
    email: "person@corp.com",
    domain: "corp.com",
    assessedGrade: null,
    assessedSummary: null,
    assessedSignals: null,
    assessedAt: null,
    provider: null,
    isRoleAddress: 0,
    isFreeProvider: 0,
    isDisposable: 0,
    suggestedDomain: null,
    hasMx: 0,
    hasNullMx: 0,
    hasSpf: 0,
    hasDmarc: 0,
    sendGrade: null,
    sendEvidence: null,
    sendEvidenceAt: null,
    sentCount: 0,
    deliveredCount: 0,
    hardBounceCount: 0,
    softBounceCount: 0,
    complaintCount: 0,
    bounceType: null,
    bounceSubType: null,
    providerMessageId: null,
    suppressed: 0,
    suppressedReason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as EmailDeliverability;
}

describe("effectiveGrade — evidence precedence", () => {
  it("never reports a confirmed grade from DNS assessment alone", () => {
    const r = effectiveGrade(row({ assessedGrade: "plausible", assessedSummary: "MX present, SPF and DMARC found." }));
    expect(r.grade).toBe("plausible");
    expect(r.evidenceBasis).toBe("dns_assessment");
    expect(r.grade).not.toMatch(/^confirmed/);
    // The wording must admit the mailbox was never contacted.
    expect(r.provenStatement).toMatch(/never contacted|not proven/i);
  });

  it("lets a real permanent bounce override optimistic DNS", () => {
    const r = effectiveGrade(row({
      assessedGrade: "plausible",
      assessedSummary: "MX present, SPF and DMARC found.",
      sendGrade: "confirmed_invalid",
      sendEvidence: "Permanent bounce: 550 5.1.1 user unknown",
    }));
    expect(r.grade).toBe("confirmed_invalid");
    expect(r.evidenceBasis).toBe("real_send");
    expect(r.summary).toMatch(/550/);
    expect(r.provenStatement).toMatch(/proven undeliverable/i);
  });

  it("reports confirmed_deliverable only from real delivery", () => {
    const r = effectiveGrade(row({ sendGrade: "confirmed_deliverable" }));
    expect(r.grade).toBe("confirmed_deliverable");
    expect(r.evidenceBasis).toBe("real_send");
    expect(r.provenStatement).toMatch(/proven deliverable/i);
  });

  it("says plainly that nothing was checked when there is no evidence at all", () => {
    const r = effectiveGrade(row());
    expect(r.evidenceBasis).toBe("none");
    expect(r.grade).toBe("risky");
    expect(r.provenStatement).toMatch(/nothing has been checked/i);
  });

  it("mentions soft bounces without letting them condemn the address", () => {
    const r = effectiveGrade(row({ assessedGrade: "plausible", assessedSummary: "MX present.", softBounceCount: 2 }));
    expect(r.grade).toBe("plausible");
    expect(r.summary).toMatch(/temporary delivery failures/i);
    expect(r.summary).toMatch(/does not indicate the address is wrong/i);
  });

  it("does not append the soft-bounce note once real send evidence exists", () => {
    const r = effectiveGrade(row({ sendGrade: "confirmed_deliverable", softBounceCount: 3 }));
    expect(r.summary).not.toMatch(/temporary delivery failure/i);
  });

  it("surfaces suppression and its reason", () => {
    const r = effectiveGrade(row({
      sendGrade: "confirmed_invalid",
      suppressed: 1,
      suppressedReason: "Permanent bounce — sending again would damage sender reputation",
    }));
    expect(r.suppressed).toBe(true);
    expect(r.suppressedReason).toMatch(/damage sender reputation/i);
  });

  it("treats a spam complaint as proof the mailbox exists, while still suppressing", () => {
    // recordComplaint writes confirmed_deliverable + suppressed; verify the merge
    // presents both facts rather than hiding one.
    const r = effectiveGrade(row({
      sendGrade: "confirmed_deliverable",
      sendEvidence: "The recipient marked a message as spam. The mailbox exists, but this address must not be contacted again.",
      complaintCount: 1,
      suppressed: 1,
      suppressedReason: "Recipient marked a message as spam",
    }));
    expect(r.grade).toBe("confirmed_deliverable");
    expect(r.suppressed).toBe(true);
    expect(r.complaintCount).toBe(1);
  });

  it("uses a 30-day assessment TTL", () => {
    expect(ASSESSMENT_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });
});
