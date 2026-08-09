/**
 * Tests for the payload → geometry adapters.
 *
 * Every assertion here is a truth-preservation assertion: that a null stays
 * null, that a label is quoted rather than invented, that a subsystem cannot
 * claim to be live on the strength of rows merely existing, and that the
 * scheduling fact is always stated.
 */
import { describe, expect, it } from "vitest";
import {
  buildGradeSlices,
  buildGraphInputs,
  buildSubsystems,
  missingMetrics,
  subtitleParts,
  UNKNOWN_SOURCE_KEY,
  type BrainGraphLead,
  type SubsystemArgs,
} from "./brainInputs";

const STAGE_LABELS = { discovered: "Discovered", qualified: "Qualified" };
const SOURCE_LABELS = { web_search: "Web search" };
const GRADE_LABELS = {
  confirmed_deliverable: "Confirmed deliverable",
  plausible: "Plausible",
  risky: "Risky",
};

function lead(over: Partial<BrainGraphLead> = {}): BrainGraphLead {
  return {
    id: 1,
    companyName: "Acme Ltd",
    stage: "discovered",
    scoreLabel: null,
    scoreValue: null,
    source: "web_search",
    researchStatus: "pending",
    enrichmentStatus: "pending",
    verifiedExtractStatus: "pending",
    meetingStatus: null,
    hotAlertSent: null,
    hasEmail: false,
    survivingAddresses: 0,
    confirmedMailboxes: 0,
    hasOutreach: false,
    lastSentAt: null,
    hasReply: false,
    updatedAt: 1_700_000_000_000,
    ...over,
  };
}

describe("buildGraphInputs", () => {
  it("keeps an unscored lead's score null rather than defaulting it to cold", () => {
    const { nodes } = buildGraphInputs({
      leads: [lead()],
      productLabel: "Product",
      stageLabels: STAGE_LABELS,
      sourceLabels: SOURCE_LABELS,
      grades: null,
      gradeLabels: GRADE_LABELS,
    });
    const leadNode = nodes.find(n => n.kind === "lead");
    expect(leadNode?.scoreValue).toBeNull();
    expect(leadNode?.scoreLabel).toBeNull();
  });

  it("gives a lead with no source its own bucket instead of dropping it", () => {
    const { nodes, edges } = buildGraphInputs({
      leads: [lead({ source: null })],
      productLabel: "Product",
      stageLabels: STAGE_LABELS,
      sourceLabels: SOURCE_LABELS,
      grades: null,
      gradeLabels: GRADE_LABELS,
    });
    const bucket = nodes.find(n => n.id === `source:${UNKNOWN_SOURCE_KEY}`);
    expect(bucket?.label).toBe("Source not recorded");
    expect(edges.some(e => e.from === `source:${UNKNOWN_SOURCE_KEY}` && e.to === "lead:1")).toBe(true);
  });

  it("surfaces a stage the label map does not know under its raw key", () => {
    const { nodes } = buildGraphInputs({
      leads: [lead({ stage: "invented_stage" })],
      productLabel: "Product",
      stageLabels: STAGE_LABELS,
      sourceLabels: SOURCE_LABELS,
      grades: null,
      gradeLabels: GRADE_LABELS,
    });
    const stage = nodes.find(n => n.id === "stage:invented_stage");
    expect(stage?.label).toBe("invented_stage");
    expect(stage?.meta?.unmappedStage).toBe(true);
  });

  it("only lets a lead with a confirmed mailbox point at the proof tier", () => {
    const { edges } = buildGraphInputs({
      leads: [lead({ id: 1, confirmedMailboxes: 0 }), lead({ id: 2, confirmedMailboxes: 1 })],
      productLabel: "Product",
      stageLabels: STAGE_LABELS,
      sourceLabels: SOURCE_LABELS,
      grades: { confirmed_deliverable: 1 },
      gradeLabels: GRADE_LABELS,
    });
    const proof = edges.filter(e => e.kind === "lead_grade");
    expect(proof).toHaveLength(1);
    expect(proof[0].from).toBe("lead:2");
  });

  it("marks a lead→stage edge active only while research or enrichment runs", () => {
    const idle = buildGraphInputs({
      leads: [lead()],
      productLabel: "P",
      stageLabels: STAGE_LABELS,
      sourceLabels: SOURCE_LABELS,
      grades: null,
      gradeLabels: GRADE_LABELS,
    });
    expect(idle.edges.find(e => e.kind === "lead_stage")?.active).toBe(false);
    const busy = buildGraphInputs({
      leads: [lead({ enrichmentStatus: "running" })],
      productLabel: "P",
      stageLabels: STAGE_LABELS,
      sourceLabels: SOURCE_LABELS,
      grades: null,
      gradeLabels: GRADE_LABELS,
    });
    expect(busy.edges.find(e => e.kind === "lead_stage")?.active).toBe(true);
  });
});

function subsystemArgs(over: Partial<SubsystemArgs> = {}): SubsystemArgs {
  return {
    ai: { provider: "builtin", baseUrl: "https://api", model: "gpt-x" },
    cron: { schedules: [], unavailableReason: undefined, statement: "cron statement", degraded: false },
    registry: [{ label: "United Kingdom", sourceRegister: "Companies House", available: true }],
    hubs: [],
    smtpEgress: { known: false },
    deliverability: null,
    sent: 0,
    ...over,
  };
}

describe("buildSubsystems", () => {
  it("reports the AI ring's unrecorded fallback rather than implying it is tracked", () => {
    const ai = buildSubsystems(subsystemArgs()).find(s => s.key === "ai");
    expect(ai?.detail).toContain("per-call fallback is not recorded");
    expect(ai?.volume).toBeNull();
  });

  it("names the missing key when a register jurisdiction is unreachable", () => {
    const rings = buildSubsystems(
      subsystemArgs({
        registry: [
          {
            label: "United Kingdom",
            sourceRegister: "Companies House",
            available: false,
            reason: "COMPANIES_HOUSE_API_KEY is not set",
          },
        ],
      }),
    );
    const register = rings.find(s => s.key === "register");
    expect(register?.status).toBe("offline");
    expect(register?.detail).toContain("COMPANIES_HOUSE_API_KEY");
  });

  it("does not call queues live merely because rows exist", () => {
    const rings = buildSubsystems(
      subsystemArgs({ hubs: [{ key: "q", label: "Q", total: 12, draining: false } as never] }),
    );
    expect(rings.find(s => s.key === "queues")?.status).toBe("degraded");
  });

  it("keeps a never-run queue unknown rather than zero", () => {
    const rings = buildSubsystems(
      subsystemArgs({ hubs: [{ key: "q", label: "Q", total: null, draining: false } as never] }),
    );
    const queues = rings.find(s => s.key === "queues");
    expect(queues?.status).toBe("unknown");
    expect(queues?.volume).toBeNull();
    expect(queues?.detail).toContain("has ever run");
  });

  it("states that no send has occurred on the emphasised webhook ring", () => {
    const webhook = buildSubsystems(subsystemArgs({ sent: 0 })).find(s => s.key === "webhook");
    expect(webhook?.emphasis).toBe(true);
    expect(webhook?.status).toBe("unknown");
    expect(webhook?.detail).toContain("No send has occurred");
  });

  it("leaves SMTP egress unknown until port 25 has actually been probed", () => {
    const smtp = buildSubsystems(subsystemArgs({ smtpEgress: { known: false } })).find(s => s.key === "smtp");
    expect(smtp?.status).toBe("unknown");
    expect(smtp?.detail).toContain("has not been probed");
  });
});

describe("buildGradeSlices", () => {
  it("returns nothing when the histogram itself is absent", () => {
    expect(buildGradeSlices(null, GRADE_LABELS)).toEqual([]);
  });

  it("emits every known grade even at zero so the legend carries the finding", () => {
    const slices = buildGradeSlices({ plausible: 3 }, GRADE_LABELS);
    expect(slices.map(s => s.key)).toEqual(["confirmed_deliverable", "plausible", "risky"]);
    expect(slices.find(s => s.key === "confirmed_deliverable")?.value).toBe(0);
  });

  it("shows an unmapped grade under its raw key instead of hiding it", () => {
    const slices = buildGradeSlices({ surprise: 2 }, GRADE_LABELS);
    expect(slices.find(s => s.key === "surprise")?.label).toBe("surprise");
  });

  it("appends ungraded last and only when it is non-zero", () => {
    expect(buildGradeSlices({ plausible: 1 }, GRADE_LABELS, 0).some(s => s.key === "ungraded")).toBe(false);
    const withRemainder = buildGradeSlices({ plausible: 1 }, GRADE_LABELS, 4);
    expect(withRemainder[withRemainder.length - 1]).toMatchObject({ key: "ungraded", value: 4 });
  });
});

describe("subtitleParts", () => {
  const base = { totalLeads: 10, unscored: 0, confirmedDeliverable: 1, cronDegraded: false, schedulesBroken: 0 };

  it("always states the scheduling fact, healthy or not", () => {
    const healthy = subtitleParts(base).map(p => p.text);
    expect(healthy).toContain("queues advance on a schedule");
    const broken = subtitleParts({ ...base, schedulesBroken: 2 }).map(p => p.text);
    expect(broken).toContain("2 schedules not running");
    expect(broken).not.toContain("queues advance on a schedule");
  });

  it("says cron state is unreadable rather than implying health", () => {
    const parts = subtitleParts({ ...base, cronDegraded: true, schedulesBroken: null });
    expect(parts[0]).toMatchObject({ text: "cron state unreadable", tone: "err" });
  });

  it("distinguishes nothing assessed from zero confirmed", () => {
    expect(subtitleParts({ ...base, confirmedDeliverable: null }).map(p => p.text)).toContain("no address assessed");
    expect(subtitleParts({ ...base, confirmedDeliverable: 0 }).map(p => p.text)).toContain("0 confirmed_deliverable");
  });

  it("leads with bad news and ends with the cohort size", () => {
    const parts = subtitleParts({ ...base, confirmedDeliverable: 0, unscored: 3, schedulesBroken: 1 });
    expect(parts[0].tone).toBe("err");
    expect(parts[parts.length - 1].text).toBe("10 leads");
  });
});

describe("missingMetrics", () => {
  const base = {
    probeRan: false,
    deliverabilityRows: 0,
    sent: 0,
    cronSchedules: [] as Array<{ name: string; state: string }> | null,
    registry: [] as Array<{ label: string; available: boolean; reason?: string }>,
  };

  it("names the literal environment variable for the webhook gap", () => {
    const gap = missingMetrics(base).find(m => m.source === "Resend webhook");
    expect(gap?.reason).toContain("RESEND_WEBHOOK_SECRET");
    expect(gap?.reason).toContain("/api/webhooks/resend");
  });

  it("separates an unreachable database from an unassessed cohort", () => {
    expect(missingMetrics({ ...base, deliverabilityRows: null }).find(m => m.label === "Grade distribution")?.reason).toContain(
      "database unreachable",
    );
    expect(missingMetrics(base).find(m => m.label === "Grade distribution")?.reason).toContain("has been assessed");
  });

  it("quotes the adapter's own reason for an unreachable register", () => {
    const gap = missingMetrics({
      ...base,
      registry: [{ label: "India", available: false, reason: "DATA_GOV_IN_API_KEY is not set" }],
    }).find(m => m.label === "India register lookups");
    expect(gap?.reason).toBe("DATA_GOV_IN_API_KEY is not set");
  });

  it("drops the grade gap once addresses have actually been assessed", () => {
    const gaps = missingMetrics({ ...base, deliverabilityRows: 5, sent: 2 });
    expect(gaps.some(m => m.label === "Grade distribution")).toBe(false);
    expect(gaps.some(m => m.source === "Resend webhook")).toBe(false);
  });
});
