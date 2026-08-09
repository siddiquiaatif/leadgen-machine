/**
 * funnelModel.test.ts — unit tests for the extraction pipeline funnel model.
 */
import { describe, it, expect } from "vitest";
import {
  buildJourneys,
  funnelSummary,
  pushNow,
  saveNow,
  archivedJourneys,
  activeJourneys,
  HUB_LABELS,
} from "./funnelModel";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const NOW = Date.now();
const DAY = 86_400_000;

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    companyName: "Acme Corp",
    source: "manual" as const,
    sourceDetail: null,
    researchStatus: "none" as const,
    enrichmentStatus: "none" as const,
    verifiedExtractStatus: "none" as const,
    scoreLabel: null,
    scoreValue: null,
    createdAt: new Date(NOW - 5 * DAY),
    researchStartedAt: null,
    enrichmentStartedAt: null,
    verifiedExtractAt: null,
    updatedAt: new Date(NOW - 5 * DAY),
    ...overrides,
  };
}

// ─── buildJourneys ────────────────────────────────────────────────────────────

describe("buildJourneys", () => {
  it("maps a brand-new lead to hub 0 (Imported)", () => {
    const journeys = buildJourneys([makeLead()], NOW);
    expect(journeys).toHaveLength(1);
    expect(journeys[0].hub).toBe(0);
    expect(journeys[0].label).toBe("Acme Corp");
  });

  it("maps a researched lead to hub 1 (Researched)", () => {
    const journeys = buildJourneys(
      [makeLead({ researchStatus: "done" })],
      NOW,
    );
    expect(journeys[0].hub).toBe(1);
  });

  it("maps an enriched lead to hub 2 (Contacts Found)", () => {
    const journeys = buildJourneys(
      [makeLead({ researchStatus: "done", enrichmentStatus: "done" })],
      NOW,
    );
    expect(journeys[0].hub).toBe(2);
  });

  it("maps a verified lead to hub 3 (Verified)", () => {
    const journeys = buildJourneys(
      [
        makeLead({
          researchStatus: "done",
          enrichmentStatus: "done",
          verifiedExtractStatus: "done",
        }),
      ],
      NOW,
    );
    expect(journeys[0].hub).toBe(3);
  });

  it("maps a hot verified lead to hub 4 (Hot Lead)", () => {
    const journeys = buildJourneys(
      [
        makeLead({
          researchStatus: "done",
          enrichmentStatus: "done",
          verifiedExtractStatus: "done",
          scoreLabel: "hot",
          scoreValue: 85,
        }),
      ],
      NOW,
    );
    expect(journeys[0].hub).toBe(4);
    expect(journeys[0].relationship).toBe("hot");
  });

  it("assigns warm relationship for score 60-79", () => {
    const journeys = buildJourneys(
      [makeLead({ researchStatus: "done", scoreLabel: "warm", scoreValue: 65 })],
      NOW,
    );
    expect(journeys[0].relationship).toBe("warm");
  });

  it("marks a lead as stalled when last touch > 7 days ago", () => {
    const journeys = buildJourneys(
      [makeLead({ createdAt: new Date(NOW - 10 * DAY), updatedAt: new Date(NOW - 10 * DAY) })],
      NOW,
    );
    expect(journeys[0].stalled).toBe(true);
  });

  it("does not mark a recently updated lead as stalled", () => {
    const journeys = buildJourneys(
      [makeLead({ createdAt: new Date(NOW - 2 * DAY), updatedAt: new Date(NOW - 2 * DAY) })],
      NOW,
    );
    expect(journeys[0].stalled).toBe(false);
  });

  it("synthesises at least one touch per lead", () => {
    const journeys = buildJourneys([makeLead()], NOW);
    expect(journeys[0].touches.length).toBeGreaterThanOrEqual(1);
  });
});

// ─── funnelSummary ────────────────────────────────────────────────────────────

describe("funnelSummary", () => {
  it("returns zero counts for an empty list", () => {
    const s = funnelSummary([]);
    expect(s.total).toBe(0);
    expect(s.converted).toBe(0);
    expect(s.conversionRate).toBe(0);
  });

  it("counts hub populations correctly", () => {
    const journeys = buildJourneys(
      [
        makeLead({ id: 1 }),
        makeLead({ id: 2, researchStatus: "done" }),
        makeLead({ id: 3, researchStatus: "done", enrichmentStatus: "done", verifiedExtractStatus: "done", scoreLabel: "hot", scoreValue: 90 }),
      ],
      NOW,
    );
    const s = funnelSummary(journeys);
    expect(s.total).toBe(3);
    expect(s.converted).toBe(1);
    expect(s.hubs).toHaveLength(HUB_LABELS.length);
  });

  it("calculates conversion rate correctly", () => {
    const journeys = buildJourneys(
      [
        makeLead({ id: 1, researchStatus: "done", enrichmentStatus: "done", verifiedExtractStatus: "done", scoreLabel: "hot", scoreValue: 90 }),
        makeLead({ id: 2 }),
        makeLead({ id: 3 }),
        makeLead({ id: 4 }),
      ],
      NOW,
    );
    const s = funnelSummary(journeys);
    expect(s.conversionRate).toBeCloseTo(0.25, 2);
  });
});

// ─── Attention queues ─────────────────────────────────────────────────────────

describe("pushNow", () => {
  it("returns hot leads that have not yet reached hub 4", () => {
    const journeys = buildJourneys(
      [
        // Hot score but only researched (hub 1) — should appear in push queue
        makeLead({ id: 1, researchStatus: "done", scoreLabel: "hot", scoreValue: 88 }),
        // Already at hub 4 — should NOT appear
        makeLead({ id: 2, researchStatus: "done", enrichmentStatus: "done", verifiedExtractStatus: "done", scoreLabel: "hot", scoreValue: 92 }),
      ],
      NOW,
    );
    const push = pushNow(journeys);
    expect(push.some(j => j.id === 1)).toBe(true);
    expect(push.some(j => j.id === 2)).toBe(false);
  });
});

describe("saveNow", () => {
  it("returns stalled leads that are not yet hot", () => {
    const journeys = buildJourneys(
      [
        // Stalled, warm — should appear
        makeLead({ id: 1, researchStatus: "done", scoreLabel: "warm", scoreValue: 65, createdAt: new Date(NOW - 10 * DAY), updatedAt: new Date(NOW - 10 * DAY) }),
        // Stalled but hot — should NOT appear (push queue handles it)
        makeLead({ id: 2, researchStatus: "done", scoreLabel: "hot", scoreValue: 88, createdAt: new Date(NOW - 10 * DAY), updatedAt: new Date(NOW - 10 * DAY) }),
        // Not stalled — should NOT appear
        makeLead({ id: 3, researchStatus: "done", scoreLabel: "warm", scoreValue: 65, createdAt: new Date(NOW - 2 * DAY), updatedAt: new Date(NOW - 2 * DAY) }),
      ],
      NOW,
    );
    const save = saveNow(journeys);
    expect(save.some(j => j.id === 1)).toBe(true);
    expect(save.some(j => j.id === 2)).toBe(false);
    expect(save.some(j => j.id === 3)).toBe(false);
  });
});

// ─── Archive ──────────────────────────────────────────────────────────────────

describe("archivedJourneys", () => {
  it("archives leads quiet for 90+ days", () => {
    const journeys = buildJourneys(
      [
        // Must be > DECAY_DAYS (90) days silent — use 95 days for both createdAt and updatedAt
        makeLead({ id: 1, createdAt: new Date(NOW - 95 * DAY), updatedAt: new Date(NOW - 95 * DAY) }),
        makeLead({ id: 2, createdAt: new Date(NOW - 2 * DAY), updatedAt: new Date(NOW - 2 * DAY) }),
      ],
      NOW,
    );
    const archived = archivedJourneys(journeys);
    expect(archived.some(j => j.id === 1)).toBe(true);
    expect(archived.some(j => j.id === 2)).toBe(false);
  });
});

describe("activeJourneys", () => {
  it("excludes archived leads", () => {
    const journeys = buildJourneys(
      [
        makeLead({ id: 1, createdAt: new Date(NOW - 95 * DAY), updatedAt: new Date(NOW - 95 * DAY) }),
        makeLead({ id: 2, createdAt: new Date(NOW - 2 * DAY), updatedAt: new Date(NOW - 2 * DAY) }),
      ],
      NOW,
    );
    const active = activeJourneys(journeys);
    expect(active.some(j => j.id === 1)).toBe(false);
    expect(active.some(j => j.id === 2)).toBe(true);
  });
});
