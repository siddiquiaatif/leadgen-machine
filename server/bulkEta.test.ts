import { describe, expect, it } from "vitest";
import { estimateRemaining } from "../client/src/components/leadline/BulkJobProgress";

/**
 * The ETA is deliberately coarse and must stay silent when it would be a guess.
 * These cases pin the "say nothing rather than mislead" behaviour.
 */
describe("estimateRemaining", () => {
  const base = (over: Partial<Parameters<typeof estimateRemaining>[0]> = {}) => ({
    processed: 10,
    remaining: 10,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    lastBatchAt: new Date("2026-01-01T00:05:00Z"),
    ...over,
  });

  it("projects the remaining time from measured throughput", () => {
    // 10 leads in 5 min → 30s/lead → 10 remaining ≈ 5 min.
    expect(estimateRemaining(base())).toBe("about 5 min left");
  });

  it("stays silent until at least two leads have been processed", () => {
    expect(estimateRemaining(base({ processed: 1 }))).toBeNull();
    expect(estimateRemaining(base({ processed: 0 }))).toBeNull();
  });

  it("stays silent when nothing is left to do", () => {
    expect(estimateRemaining(base({ remaining: 0 }))).toBeNull();
  });

  it("stays silent when no batch has been recorded yet", () => {
    expect(estimateRemaining(base({ lastBatchAt: null }))).toBeNull();
  });

  it("stays silent when the elapsed window is not positive", () => {
    expect(estimateRemaining(base({ lastBatchAt: new Date("2026-01-01T00:00:00Z") }))).toBeNull();
  });

  it("uses coarse wording for sub-minute and hour-scale estimates", () => {
    // 10 leads in 10s → 1s/lead → 10 remaining = 10s.
    expect(estimateRemaining(base({ lastBatchAt: new Date("2026-01-01T00:00:10Z") }))).toBe("under a minute left");
    // 10 leads in 60 min → 6 min/lead → 10 remaining = 60 min.
    expect(estimateRemaining(base({ lastBatchAt: new Date("2026-01-01T01:00:00Z") }))).toBe("about an hour left");
    // 10 leads in 120 min → 10 remaining = 120 min.
    expect(estimateRemaining(base({ lastBatchAt: new Date("2026-01-01T02:00:00Z") }))).toBe("about 2 hrs left");
  });

  it("says 'about a minute' rather than '1 min'", () => {
    // 10 leads in 60s → 10 remaining = 60s.
    expect(estimateRemaining(base({ lastBatchAt: new Date("2026-01-01T00:01:00Z") }))).toBe("about a minute left");
  });
});
