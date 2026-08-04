import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * The diagnostics panel is the only place a silent provider fallback becomes visible,
 * so its two failure modes both matter more than the happy path:
 *
 *  1. Reporting zero usage because the day key it queries does not match the day key
 *     `recordLlmUsage` wrote. That looks like "nothing ran", which is indistinguishable
 *     from a healthy idle app and would hide exactly the degradation being hunted.
 *  2. Throwing, and taking the whole Settings page down with it — the page the user
 *     needs in order to switch provider when things are already broken.
 */

const getLlmUsageForDay = vi.fn();
const getRecentLlmUsage = vi.fn();

vi.mock("./db", async () => {
  const actual = await vi.importActual<typeof import("./db")>("./db");
  return {
    ...actual,
    getLlmUsageForDay: (...args: unknown[]) => getLlmUsageForDay(...args),
    getRecentLlmUsage: (...args: unknown[]) => getRecentLlmUsage(...args),
  };
});

/** Calls the procedure directly with a stub authed context. */
async function callDiagnostics() {
  const { appRouter } = await import("./routers");
  const caller = appRouter.createCaller({
    user: { id: 1, openId: "test", name: "Test", role: "admin" },
    req: {} as never,
    res: {} as never,
  } as never);
  return (caller as any).leadgen.settings.getAiDiagnostics();
}

describe("settings.getAiDiagnostics", () => {
  beforeEach(() => {
    getLlmUsageForDay.mockReset();
    getRecentLlmUsage.mockReset();
    getLlmUsageForDay.mockResolvedValue([]);
    getRecentLlmUsage.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes the procedure on the app router", async () => {
    const { appRouter } = await import("./routers");
    const names = Object.keys((appRouter as any)._def.procedures ?? {});
    expect(names).toContain("leadgen.settings.getAiDiagnostics");
  });

  // The bug this pins: a mismatched key silently returns [] instead of failing.
  it("queries the same YYYY-MM-DD local day key that recordLlmUsage writes", async () => {
    const result = await callDiagnostics();

    const now = new Date();
    const expected = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    expect(getLlmUsageForDay).toHaveBeenCalledWith(expected);
    expect(result.day).toBe(expected);
    expect(expected).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("returns the counters and recent attempts it was given, flagged available", async () => {
    getLlmUsageForDay.mockResolvedValue([
      { provider: "groq", attempts: 3, successes: 3, quotaRefusals: 0, unreachable: 0, avgMs: 3002 },
    ]);
    getRecentLlmUsage.mockResolvedValue([
      { id: 1, provider: "groq", model: "llama-3.3-70b-versatile", ok: true, ms: 3002 },
    ]);

    const result = await callDiagnostics();

    expect(result.available).toBe(true);
    expect(result.totals).toHaveLength(1);
    expect(result.totals[0].provider).toBe("groq");
    expect(result.recent[0].model).toBe("llama-3.3-70b-versatile");
  });

  it("caps the recent list rather than streaming the whole audit table", async () => {
    await callDiagnostics();
    expect(getRecentLlmUsage).toHaveBeenCalledWith(20);
  });

  // A diagnostics read must never be able to break the page that fixes the problem.
  it("degrades to unavailable instead of throwing when the audit read fails", async () => {
    getLlmUsageForDay.mockRejectedValue(new Error("table missing"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await callDiagnostics();

    expect(result.available).toBe(false);
    expect(result.totals).toEqual([]);
    expect(result.recent).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });

  it("degrades the same way when only the recent-attempts read fails", async () => {
    getRecentLlmUsage.mockRejectedValue(new Error("connection reset"));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await callDiagnostics();

    expect(result.available).toBe(false);
  });
});
