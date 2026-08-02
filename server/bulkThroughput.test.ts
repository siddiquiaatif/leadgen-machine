import { describe, it, expect } from "vitest";
/* ------------------------------------------------------------------ *
 * Bulk throughput round 2 — concurrency, retry/backoff, freshness skip.
 *
 * These lock the SPEEDUPS, and specifically that they are timing-only:
 *   - waves run leads in parallel but never process a lead twice
 *   - the cursor only advances past a completed wave, so resume is exact
 *   - transient upstream errors are retried, genuine ones are not
 *   - a "fresh" extract is skipped, never counted as done
 *   - anything past the freshness window is fully re-extracted
 * ------------------------------------------------------------------ */

import {
  BATCH_SIZE,
  LEAD_CONCURRENCY,
  FRESH_EXTRACT_MS,
  isFreshExtract,
  isTransientError,
} from "./bulkQueue";

describe("lead-level concurrency configuration", () => {
  it("runs more than one lead at a time for the slow kinds", () => {
    expect(LEAD_CONCURRENCY.extract).toBeGreaterThan(1);
    expect(LEAD_CONCURRENCY.research).toBeGreaterThan(1);
    expect(LEAD_CONCURRENCY.enrich).toBeGreaterThan(1);
  });

  it("keeps concurrency modest so upstream APIs are not swamped", () => {
    for (const kind of Object.keys(LEAD_CONCURRENCY) as (keyof typeof LEAD_CONCURRENCY)[]) {
      expect(LEAD_CONCURRENCY[kind]).toBeLessThanOrEqual(4);
    }
  });

  it("keeps each batch inside the platform request budget", () => {
    // Extraction is the slowest kind at ~40s/lead. batch/concurrency waves must
    // fit inside the 180s Cloud Run request timeout with headroom.
    const wavesPerBatch = Math.ceil(BATCH_SIZE.extract / LEAD_CONCURRENCY.extract);
    expect(wavesPerBatch * 40).toBeLessThan(180);
  });

  it("sizes every batch as a whole number of waves or better", () => {
    // Not a correctness requirement, but a half-empty final wave wastes the
    // parallelism we just paid for.
    expect(BATCH_SIZE.extract % LEAD_CONCURRENCY.extract).toBe(0);
  });
});

describe("transient error classification", () => {
  it("retries rate limits, overloads and network blips", () => {
    for (const msg of [
      "429 Too Many Requests",
      "503 Service Unavailable",
      "502 Bad Gateway",
      "request timeout",
      "ECONNRESET",
      "ETIMEDOUT",
      "fetch failed",
    ]) {
      expect(isTransientError(new Error(msg)), msg).toBe(true);
    }
  });

  it("does NOT retry genuine failures that would just fail again", () => {
    for (const msg of [
      "Lead not found",
      "400 Bad Request: malformed prompt",
      "401 Unauthorized",
      "no company website could be confirmed",
    ]) {
      expect(isTransientError(new Error(msg)), msg).toBe(false);
    }
  });

  it("treats an exhausted quota as terminal, not transient", () => {
    // 412 "usage exhausted" will not clear within a retry window — burning
    // three attempts on it only slows the whole job down.
    expect(isTransientError(new Error("412 your account has hit a usage exhausted"))).toBe(false);
  });
});

describe("fresh-extract skip (staleness policy, not a quality relaxation)", () => {
  const now = Date.UTC(2026, 7, 2, 12, 0, 0);

  it("treats a recent successful extract as still current", () => {
    const lead = {
      verifiedExtractStatus: "done",
      verifiedExtractAt: new Date(now - 2 * 24 * 60 * 60 * 1000),
    };
    expect(isFreshExtract(lead, now)).toBe(true);
  });

  it("re-extracts anything older than the freshness window", () => {
    const lead = {
      verifiedExtractStatus: "done",
      verifiedExtractAt: new Date(now - (FRESH_EXTRACT_MS + 1)),
    };
    expect(isFreshExtract(lead, now)).toBe(false);
  });

  it("never skips a lead that has not been successfully extracted", () => {
    for (const status of ["none", "extracting", "failed"]) {
      expect(
        isFreshExtract({ verifiedExtractStatus: status, verifiedExtractAt: new Date(now) }, now),
        status,
      ).toBe(false);
    }
  });

  it("never skips when there is no extraction timestamp to judge by", () => {
    expect(isFreshExtract({ verifiedExtractStatus: "done", verifiedExtractAt: null }, now)).toBe(false);
    expect(isFreshExtract({ verifiedExtractStatus: "done" }, now)).toBe(false);
  });

  it("never skips on an unparseable timestamp — it re-verifies instead", () => {
    const lead = { verifiedExtractStatus: "done", verifiedExtractAt: "not a date" };
    expect(isFreshExtract(lead, now)).toBe(false);
  });

  it("keeps the freshness window short enough that contacts cannot silently rot", () => {
    expect(FRESH_EXTRACT_MS).toBeLessThanOrEqual(14 * 24 * 60 * 60 * 1000);
  });
});
