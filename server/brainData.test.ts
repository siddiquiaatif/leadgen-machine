import { describe, expect, it } from "vitest";
import {
  buildGateRungs,
  buildQueueHubs,
  buildStallLanes,
  gateLadderTotals,
  smtpProbeNote,
  stallGravity,
  stallTone,
  STALL_ALARM_DAYS,
  type GateLadderInput,
} from "./brainData";

/**
 * A pipeline where research has run but nothing downstream ever has. This is the
 * shape that most easily produces false zeros, so most assertions below use it.
 */
function emptyDownstream(): GateLadderInput {
  return {
    totalLeads: 10,
    researchDone: 6,
    researchFailed: 1,
    researchPending: 3,
    scored: 6,
    enrichDone: 4,
    enrichFailed: 0,
    enrichNone: 6,
    extractDone: 2,
    extractFailed: 1,
    extractNone: 7,
    addressesSeen: 0,
    addressesSyntaxOk: 0,
    probe: {
      mailboxExists: null,
      mailboxRejected: null,
      catchAll: null,
      inconclusive: null,
      unsupported: null,
    },
    smtpEgressBlocked: null,
    deliverability: {
      hasRows: false,
      assessedOnly: 0,
      confirmedDeliverable: 0,
      confirmedInvalid: 0,
      suppressed: 0,
    },
    sent: 0,
    webhookEvents: null,
    bounced: null,
  };
}

const rungByKey = (input: GateLadderInput, key: string) => {
  const rung = buildGateRungs(input).find(r => r.key === key);
  if (!rung) throw new Error(`no rung ${key}`);
  return rung;
};

describe("buildGateRungs — never-ran vs measured-zero", () => {
  it("reports an unrun syntax gate as null, not zero", () => {
    const rung = rungByKey(emptyDownstream(), "syntax");
    expect(rung.entered).toBeNull();
    expect(rung.survived).toBeNull();
    expect(rung.refused).toBeNull();
    expect(rung.note).toBe("no address has been extracted yet");
  });

  it("reports a measured zero as zero once addresses exist", () => {
    const input = { ...emptyDownstream(), addressesSeen: 5, addressesSyntaxOk: 5 };
    const rung = rungByKey(input, "syntax");
    expect(rung.entered).toBe(5);
    expect(rung.survived).toBe(5);
    // Zero malformed is a real finding here, so it must NOT be null.
    expect(rung.refused).toBe(0);
    expect(rung.note).toBeUndefined();
  });

  it("marks the deep probe unknown when no probe outcome is persisted", () => {
    const rung = rungByKey(emptyDownstream(), "verifyDeep");
    expect(rung.provenance).toBe("unknown");
    expect(rung.entered).toBeNull();
    // All five outcomes must be present, and all null.
    expect(rung.outcomes).toHaveLength(5);
    expect(rung.outcomes.every(o => o.count === null)).toBe(true);
  });

  it("keeps all five probe outcomes distinct rather than collapsing to inconclusive", () => {
    const keys = rungByKey(emptyDownstream(), "verifyDeep").outcomes.map(o => o.key);
    expect(keys).toEqual([
      "mailbox_exists",
      "mailbox_rejected",
      "catch_all",
      "inconclusive",
      "unsupported",
    ]);
  });

  it("attaches a reason to every null count", () => {
    for (const rung of buildGateRungs(emptyDownstream())) {
      for (const outcome of rung.outcomes) {
        if (outcome.count === null) {
          expect(outcome.reason, `${rung.key}.${outcome.key} needs a reason`).toBeTruthy();
        }
      }
    }
  });

  it("reports assessment and suppression as unknown while the table is empty", () => {
    const assessment = rungByKey(emptyDownstream(), "assessment");
    const suppression = rungByKey(emptyDownstream(), "suppression");
    expect(assessment.entered).toBeNull();
    expect(assessment.provenance).toBe("unknown");
    expect(suppression.survived).toBeNull();
    expect(suppression.refused).toBeNull();
  });

  it("switches assessment to measured once rows exist, including a real zero", () => {
    const input: GateLadderInput = {
      ...emptyDownstream(),
      deliverability: {
        hasRows: true,
        assessedOnly: 12,
        confirmedDeliverable: 0,
        confirmedInvalid: 0,
        suppressed: 0,
      },
    };
    const rung = rungByKey(input, "assessment");
    expect(rung.provenance).toBe("measured");
    expect(rung.entered).toBe(12);
    expect(rung.refused).toBe(0);
  });

  it("never claims a webhook outcome without a send", () => {
    const rung = rungByKey(emptyDownstream(), "webhook");
    expect(rung.entered).toBeNull();
    expect(rung.provenance).toBe("unknown");
    for (const outcome of rung.outcomes) {
      expect(outcome.count).toBeNull();
      expect(outcome.reason).toBe("no send, so no webhook event");
    }
  });

  it("treats research pending as neutral, never as refused", () => {
    const rung = rungByKey(emptyDownstream(), "research");
    const pending = rung.outcomes.find(o => o.key === "pending");
    expect(pending?.tone).toBe("neutral");
    expect(pending?.count).toBe(3);
    expect(rung.refused).toBe(1);
  });

  it("marks exactly the two intended chokepoints", () => {
    const chokepoints = buildGateRungs(emptyDownstream())
      .filter(r => r.chokepoint)
      .map(r => r.key);
    expect(chokepoints).toEqual(["extract", "assessment"]);
  });

  it("marks exactly one terminal rung", () => {
    const terminal = buildGateRungs(emptyDownstream()).filter(r => r.terminal);
    expect(terminal).toHaveLength(1);
    expect(terminal[0]?.key).toBe("webhook");
  });

  it("flags the unrecoverable page-body split rather than reporting a number", () => {
    const outcome = rungByKey(emptyDownstream(), "extract").outcomes.find(o => o.key === "pagebody");
    expect(outcome?.count).toBeNull();
    expect(outcome?.reason).toContain("not persisted");
  });
});

describe("smtpProbeNote", () => {
  it("names port 25 as the cause when egress is known blocked", () => {
    expect(smtpProbeNote(true, "connect ETIMEDOUT")).toBe(
      "outbound port 25 unavailable — connect ETIMEDOUT",
    );
  });

  it("does not claim a test result before the test has run", () => {
    expect(smtpProbeNote(null)).toBe("port 25 egress not yet tested");
  });

  it("frames inconclusive as an honest answer when egress works", () => {
    expect(smtpProbeNote(false)).toContain("honest answers");
  });
});

describe("gateLadderTotals", () => {
  it("returns a null percentage when there is no denominator", () => {
    const totals = gateLadderTotals(buildGateRungs({ ...emptyDownstream(), totalLeads: 0 }));
    expect(totals.denominator).toBeNull();
    expect(totals.survivalPct).toBeNull();
  });

  it("counts rungs that never ran so the UI can disclose them", () => {
    const totals = gateLadderTotals(buildGateRungs(emptyDownstream()));
    expect(totals.neverRan).toBeGreaterThan(0);
    expect(totals.entered).toBe(10);
  });

  it("computes a percentage against the real denominator when one exists", () => {
    const input: GateLadderInput = {
      ...emptyDownstream(),
      addressesSeen: 4,
      addressesSyntaxOk: 4,
    };
    const totals = gateLadderTotals(buildGateRungs(input));
    expect(totals.denominator).toBe(10);
    expect(totals.survivalPct).not.toBeNull();
  });
});

describe("buildStallLanes", () => {
  const now = Date.UTC(2026, 7, 4);
  const day = 86_400_000;

  const lead = (over: Partial<Parameters<typeof buildStallLanes>[0]["leads"][number]>) => ({
    id: 1,
    companyName: "Acme",
    scoreValue: 50,
    scoreLabel: "warm" as const,
    researchStatus: "done",
    enrichmentStatus: "done",
    verifiedExtractStatus: "done",
    hotAlertSent: 0,
    stage: "researched",
    updatedAt: now,
    survivingAddresses: 1,
    hasOutreach: false,
    hasReply: false,
    lastSentAt: null,
    ...over,
  });

  it("returns null eligibility when no lead ever met the precondition", () => {
    const lanes = buildStallLanes({ now, leads: [] });
    expect(lanes).toHaveLength(4);
    expect(lanes.every(l => l.eligible === null)).toBe(true);
  });

  it("distinguishes an empty lane with eligible leads from one with none", () => {
    const lanes = buildStallLanes({
      now,
      leads: [lead({ id: 1, enrichmentStatus: "done" })],
    });
    const researched = lanes.find(l => l.key === "researched_not_enriched");
    // Precondition met (research done) but nobody is stuck → 1 eligible, 0 stuck.
    expect(researched?.eligible).toBe(1);
    expect(researched?.leads).toHaveLength(0);
  });

  it("catches a lead whose extract produced no surviving address", () => {
    const lanes = buildStallLanes({
      now,
      leads: [lead({ id: 7, survivingAddresses: 0 })],
    });
    const lane = lanes.find(l => l.key === "extract_no_address");
    expect(lane?.leads.map(l => l.id)).toEqual([7]);
  });

  it("only counts sent-no-reply after day 7", () => {
    const lanes = buildStallLanes({
      now,
      leads: [
        lead({ id: 1, hasOutreach: true, lastSentAt: now - 3 * day }),
        lead({ id: 2, hasOutreach: true, lastSentAt: now - 9 * day }),
      ],
    });
    const lane = lanes.find(l => l.key === "sent_no_reply");
    expect(lane?.leads.map(l => l.id)).toEqual([2]);
  });

  it("excludes a replied lead from sent-no-reply", () => {
    const lanes = buildStallLanes({
      now,
      leads: [lead({ id: 2, hasOutreach: true, hasReply: true, lastSentAt: now - 9 * day })],
    });
    expect(lanes.find(l => l.key === "sent_no_reply")?.leads).toHaveLength(0);
  });

  it("catches a hot lead that was never contacted and never alerted", () => {
    const lanes = buildStallLanes({
      now,
      leads: [
        lead({ id: 3, scoreLabel: "hot", hotAlertSent: 0, hasOutreach: false }),
        lead({ id: 4, scoreLabel: "hot", hotAlertSent: 1, hasOutreach: false }),
      ],
    });
    const lane = lanes.find(l => l.key === "hot_never_contacted");
    expect(lane?.leads.map(l => l.id)).toEqual([3]);
    expect(lane?.eligible).toBe(2);
  });
});

describe("stall gravity and tone", () => {
  const now = Date.UTC(2026, 7, 4);
  const day = 86_400_000;

  it("puts a freshly touched lead at the top", () => {
    expect(stallGravity(now, now)).toBe(0);
  });

  it("saturates rather than compressing very old leads", () => {
    expect(stallGravity(now, now - 365 * day)).toBe(1);
    expect(stallGravity(now, now - 21 * day)).toBe(1);
  });

  it("scales linearly in between", () => {
    expect(stallGravity(now, now - 7 * day)).toBeCloseTo(0.33, 2);
  });

  it("never returns a negative value for a future timestamp", () => {
    expect(stallGravity(now, now + 5 * day)).toBe(0);
  });

  it("escalates tone at the documented thresholds", () => {
    expect(stallTone(now, now)).toBe("fresh");
    expect(stallTone(now, now - 8 * day)).toBe("warn");
    expect(stallTone(now, now - STALL_ALARM_DAYS * day)).toBe("alarm");
  });
});

describe("buildQueueHubs", () => {
  const constants = {
    bulkBatch: { research: 18, enrich: 9 },
    bulkConcurrency: { research: 3, enrich: 3 },
    bulkLabels: { research: "Research & score", enrich: "Find contact info" },
    importBatch: 10,
  };
  const now = Date.parse("2026-01-01T12:00:00Z");

  it("reports never-run queues as null rather than zero", () => {
    const hubs = buildQueueHubs([], [], constants, now);
    expect(hubs).toHaveLength(3);
    for (const h of hubs) {
      expect(h.total).toBeNull();
      expect(h.done).toBeNull();
      expect(h.failed).toBeNull();
      expect(h.skipped).toBeNull();
      expect(h.pending).toBeNull();
      expect(h.draining).toBe(false);
    }
  });

  it("carries the real batch size and concurrency per queue", () => {
    const hubs = buildQueueHubs([], [], constants, now);
    const research = hubs.find(h => h.key === "bulk_research")!;
    expect(research.batchSize).toBe(18);
    expect(research.concurrency).toBe(3);
    // The import research queue has a batch but no per-lead fan-out.
    const imports = hubs.find(h => h.key === "import_research")!;
    expect(imports.batchSize).toBe(10);
    expect(imports.concurrency).toBeNull();
  });

  it("splits the four fates and never folds them into 'not done'", () => {
    const hubs = buildQueueHubs(
      [
        { kind: "research", status: "running", totalCount: 20, doneCount: 5, failedCount: 2, skippedCount: 1, lastBatchAt: new Date(now - 1000) },
      ],
      [],
      constants,
      now,
    );
    const research = hubs.find(h => h.key === "bulk_research")!;
    expect(research.total).toBe(20);
    expect(research.done).toBe(5);
    expect(research.failed).toBe(2);
    expect(research.skipped).toBe(1);
    expect(research.pending).toBe(12);
  });

  it("only calls a queue draining when a batch landed inside the window", () => {
    const recent = buildQueueHubs(
      [{ kind: "research", status: "running", totalCount: 5, doneCount: 1, failedCount: 0, skippedCount: 0, lastBatchAt: new Date(now - 30_000) }],
      [], constants, now,
    );
    expect(recent.find(h => h.key === "bulk_research")!.draining).toBe(true);
    const stale = buildQueueHubs(
      [{ kind: "research", status: "running", totalCount: 5, doneCount: 1, failedCount: 0, skippedCount: 0, lastBatchAt: new Date(now - 20 * 60_000) }],
      [], constants, now,
    );
    // A job stuck in `running` with no recent batch is stalled, not draining.
    expect(stale.find(h => h.key === "bulk_research")!.draining).toBe(false);
    const paused = buildQueueHubs(
      [{ kind: "research", status: "paused", totalCount: 5, doneCount: 1, failedCount: 0, skippedCount: 0, lastBatchAt: new Date(now - 1000) }],
      [], constants, now,
    );
    expect(paused.find(h => h.key === "bulk_research")!.draining).toBe(false);
  });

  it("excludes duplicates and junk rows from the import queue's own work", () => {
    const hubs = buildQueueHubs(
      [],
      [{ status: "researching", totalRows: 100, researchedCount: 30, failedCount: 5, skippedCount: 10, duplicateCount: 20, lastBatchAt: new Date(now - 1000) }],
      constants,
      now,
    );
    const imports = hubs.find(h => h.key === "import_research")!;
    // 100 rows minus 20 duplicates minus 10 junk = 70 actually enqueued.
    expect(imports.total).toBe(70);
    expect(imports.done).toBe(30);
    expect(imports.failed).toBe(5);
    expect(imports.skipped).toBe(30);
    expect(imports.pending).toBe(35);
  });

  it("keeps a paused job's outstanding work out of pending", () => {
    const hubs = buildQueueHubs(
      [{ kind: "research", status: "paused", totalCount: 10, doneCount: 2, failedCount: 0, skippedCount: 0, lastBatchAt: null }],
      [], constants, now,
    );
    const research = hubs.find(h => h.key === "bulk_research")!;
    expect(research.total).toBe(10);
    expect(research.done).toBe(2);
    // A job the user stopped is not waiting for a worker.
    expect(research.pending).toBe(0);
  });
});
