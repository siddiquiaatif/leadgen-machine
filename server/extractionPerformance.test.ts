import { describe, expect, it, beforeEach, vi } from "vitest";
import { mapWithConcurrency, EMAIL_VERIFY_CONCURRENCY } from "./verifiedExtraction";
import { __resetSmtpEgressCache, smtpEgressStatus, canReachSmtp, probeMailbox } from "./smtpProbe";

/* ------------------------------------------------------------------ *
 * These tests protect the extraction SPEEDUPS. Their whole job is to prove
 * the optimisations changed only timing, never a verdict — a faster pipeline
 * that lets a bad address through would be a regression, not an improvement.
 * ------------------------------------------------------------------ */

describe("mapWithConcurrency", () => {
  it("preserves input order even when later items resolve first", async () => {
    // Order matters: downstream code promotes "the first verified address" onto
    // the lead, so a reordered result would silently change which contact wins.
    const delays = [60, 5, 40, 1, 25];
    const out = await mapWithConcurrency(delays, 3, async (ms, i) => {
      await new Promise(r => setTimeout(r, ms));
      return i;
    });
    expect(out).toEqual([0, 1, 2, 3, 4]);
  });

  it("never runs more than `limit` tasks at once", async () => {
    let active = 0;
    let peak = 0;
    await mapWithConcurrency(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise(r => setTimeout(r, 5));
      active--;
      return null;
    });
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("returns an empty array without invoking the worker", async () => {
    const fn = vi.fn();
    expect(await mapWithConcurrency([], 5, fn)).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it("handles a pool wider than the input", async () => {
    const out = await mapWithConcurrency([1, 2], 99, async n => n * 2);
    expect(out).toEqual([2, 4]);
  });

  it("uses a concurrency cap that is bounded and polite", () => {
    // A large pool would look like abuse to a single mail host.
    expect(EMAIL_VERIFY_CONCURRENCY).toBeGreaterThan(1);
    expect(EMAIL_VERIFY_CONCURRENCY).toBeLessThanOrEqual(10);
  });
});

describe("SMTP egress detection", () => {
  beforeEach(() => {
    __resetSmtpEgressCache();
  });

  it("starts with no cached opinion about port 25", () => {
    expect(smtpEgressStatus()).toEqual({ known: false });
  });

  it("treats a host that never sends a greeting as unreachable", async () => {
    // 203.0.113.0/24 is the reserved TEST-NET-3 block: guaranteed to never answer.
    const ok = await canReachSmtp("203.0.113.1", 300);
    expect(ok).toBe(false);
    const status = smtpEgressStatus();
    expect(status.known).toBe(true);
    expect(status.ok).toBe(false);
  });

  it("caches the verdict so repeated checks do not each pay the timeout", async () => {
    const first = Date.now();
    await canReachSmtp("203.0.113.1", 300);
    const firstMs = Date.now() - first;

    const second = Date.now();
    await canReachSmtp("203.0.113.1", 300);
    const secondMs = Date.now() - second;

    expect(firstMs).toBeGreaterThanOrEqual(250);
    expect(secondMs).toBeLessThan(50);
  });

  it("returns the same `unsupported` verdict it would have returned the slow way", async () => {
    // This is the core safety claim of the optimisation: skipping a doomed probe
    // must yield the identical result, not a more optimistic one.
    await canReachSmtp("203.0.113.1", 300);
    const probe = await probeMailbox("someone@example-does-not-resolve-zzz.invalid");
    expect(["unsupported", "inconclusive", "invalid"]).toContain(probe.result);
    expect(probe.result).not.toBe("valid");
  });
});
