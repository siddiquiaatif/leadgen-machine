import { describe, it, expect } from "vitest";
import {
  forecastImport,
  formatDuration,
  QUEUE_SHAPE,
  MEASURED_SECONDS_PER_LEAD,
  CRON_INTERVAL_S,
} from "../shared/importForecast";

/* ------------------------------------------------------------------ *
 * The up-front import forecast. These tests exist mainly so the queue
 * settings and the user-facing promise cannot silently drift apart: if
 * someone retunes batch size or concurrency, the forecast must move too.
 * ------------------------------------------------------------------ */

describe("forecastImport", () => {
  it("forecasts a 200-lead import at well under two hours", () => {
    const f = forecastImport(200, true);
    expect(f.totalOpenS / 60).toBeGreaterThan(30);   // sanity: not absurdly optimistic
    expect(f.totalOpenS / 60).toBeLessThan(75);
  });

  it("puts extraction, not research, as the dominant cost", () => {
    const f = forecastImport(200, true);
    expect(f.extract.openS).toBeGreaterThan((f.research?.openS ?? 0) * 3);
  });

  it("skips the research stage entirely when auto-research is off", () => {
    const f = forecastImport(200, false);
    expect(f.research).toBeNull();
    expect(f.totalOpenS).toBe(f.extract.openS);
  });

  it("is never faster with the tab closed than with it open", () => {
    for (const n of [1, 9, 50, 200, 1000]) {
      const f = forecastImport(n, true);
      expect(f.totalClosedS, `${n} leads`).toBeGreaterThanOrEqual(f.totalOpenS);
    }
  });

  it("scales roughly linearly with lead count", () => {
    const a = forecastImport(100, true).totalOpenS;
    const b = forecastImport(200, true).totalOpenS;
    expect(b / a).toBeGreaterThan(1.7);
    expect(b / a).toBeLessThan(2.3);
  });

  it("returns zero work for an empty import", () => {
    const f = forecastImport(0, true);
    expect(f.totalOpenS).toBe(0);
    expect(f.totalClosedS).toBe(0);
  });

  it("charges a single lead one wave, not one whole batch", () => {
    // 1 lead must not be forecast as if all 9 extraction slots were busy.
    const f = forecastImport(1, false);
    expect(f.extract.openS).toBeCloseTo(
      Math.ceil(QUEUE_SHAPE.extract.batch / QUEUE_SHAPE.extract.concurrency) * MEASURED_SECONDS_PER_LEAD.extract,
      1,
    );
  });

  it("reflects concurrency: parallel waves beat one-at-a-time", () => {
    const f = forecastImport(200, false);
    const sequential = 200 * MEASURED_SECONDS_PER_LEAD.extract;
    expect(f.extract.openS).toBeLessThan(sequential / 2);
  });

  it("uses the 60s cron cadence for the closed-tab path", () => {
    expect(CRON_INTERVAL_S).toBe(60);
    // With research at ~4.6s/lead a batch finishes fast, so closed-tab research
    // is cron-bound: one interval per batch.
    const f = forecastImport(180, true);
    const batches = Math.ceil(180 / QUEUE_SHAPE.research.batch);
    expect(f.research!.closedS).toBe(batches * CRON_INTERVAL_S);
  });
});

describe("formatDuration", () => {
  it("uses coarse, non-false-precision wording", () => {
    expect(formatDuration(0)).toBe("under a minute");
    expect(formatDuration(30)).toBe("under a minute");
    expect(formatDuration(65)).toBe("about a minute");
    expect(formatDuration(5 * 60)).toBe("about 5 min");
  });

  it("rounds to 5-minute steps above 20 minutes", () => {
    expect(formatDuration(47 * 60)).toBe("about 45 min");
    expect(formatDuration(51 * 60)).toBe("about 50 min");
  });

  it("switches to hours past 60 minutes", () => {
    expect(formatDuration(60 * 60)).toBe("about an hour");
    expect(formatDuration(150 * 60)).toBe("about 2.5 hrs");
    expect(formatDuration(240 * 60)).toBe("about 4 hrs");
  });

  it("never emits a negative or NaN duration", () => {
    expect(formatDuration(-100)).toBe("under a minute");
    expect(formatDuration(NaN)).toBe("under a minute");
  });
});
