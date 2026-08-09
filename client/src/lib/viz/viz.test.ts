/**
 * Geometry-module tests.
 *
 * The interesting cases are all degenerate: empty series, single points, all
 * zeros, division by a zero denominator, a funnel that widens. Each of those is
 * a place a chart can silently assert something false, so each is pinned here.
 */
import { describe, expect, it } from "vitest";
import { barSeries } from "./barSeries";
import { donut } from "./donut";
import { hashString, r2, seededRandom, seededRange } from "./seed";
import { sparkline } from "./sparkline";
import { stageSpine } from "./stageSpine";

describe("seed", () => {
  it("is deterministic for the same seed", () => {
    const a = seededRandom("lead-42");
    const b = seededRandom("lead-42");
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it("differs across seeds", () => {
    expect(seededRandom("a")()).not.toBe(seededRandom("b")());
  });

  it("stays within [0,1)", () => {
    const rng = seededRandom("range-check");
    for (let i = 0; i < 200; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("maps into an explicit range", () => {
    for (const s of ["x", "y", "zz", "lead-1"]) {
      const v = seededRange(s, 10, 20);
      expect(v).toBeGreaterThanOrEqual(10);
      expect(v).toBeLessThanOrEqual(20);
    }
  });

  it("hashes stably and non-negatively", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("")).toBeGreaterThanOrEqual(0);
  });

  it("rounds to 2dp", () => {
    expect(r2(1.23456)).toBe(1.23);
    expect(r2(1.005)).toBe(1.0);
  });
});

describe("sparkline", () => {
  it("returns an empty geometry for no data", () => {
    const g = sparkline([]);
    expect(g.line).toBe("");
    expect(g.last).toBeNull();
    expect(g.flat).toBe(true);
  });

  it("draws a baseline rule for a single point rather than a slope", () => {
    const g = sparkline([5]);
    expect(g.flat).toBe(true);
    expect(g.line.split(" ")).toHaveLength(2);
    expect(g.area).toBe("");
  });

  it("flags an all-equal series as flat and centres it", () => {
    const g = sparkline([4, 4, 4, 4]);
    expect(g.flat).toBe(true);
    const ys = g.line.split(" ").map(p => Number(p.split(",")[1]));
    expect(new Set(ys).size).toBe(1);
  });

  it("puts the maximum at the top and the minimum at the bottom", () => {
    const g = sparkline([0, 10], 72, 22, 2);
    const [p0, p1] = g.line.split(" ").map(p => p.split(",").map(Number));
    expect(p0[1]).toBeGreaterThan(p1[1]); // SVG y grows downward
    expect(g.flat).toBe(false);
  });

  it("closes the area polygon on the baseline", () => {
    const g = sparkline([1, 5, 3], 72, 22, 2);
    expect(g.area.startsWith("2,20")).toBe(true);
    expect(g.area.endsWith("70,20")).toBe(true);
  });

  it("stays inside its box", () => {
    const g = sparkline([3, 99, 1, 40], 72, 22, 2);
    for (const pt of g.line.split(" ")) {
      const [x, y] = pt.split(",").map(Number);
      expect(x).toBeGreaterThanOrEqual(2);
      expect(x).toBeLessThanOrEqual(70);
      expect(y).toBeGreaterThanOrEqual(2);
      expect(y).toBeLessThanOrEqual(20);
    }
  });
});

describe("barSeries", () => {
  it("reports an empty series", () => {
    const g = barSeries([]);
    expect(g.bars).toEqual([]);
    expect(g.allZero).toBe(true);
  });

  it("gives a zero bucket zero height, never a stub", () => {
    // A 1px stub would read as "a little happened" on a day nothing happened.
    const g = barSeries([{ label: "Mon", value: 0 }, { label: "Tue", value: 4 }]);
    const mon = g.bars[0];
    expect(mon.height).toBe(0);
    expect(mon.zero).toBe(true);
    expect(mon.y).toBe(g.height);
  });

  it("flags an all-zero series as present but empty", () => {
    const g = barSeries([{ label: "a", value: 0 }, { label: "b", value: 0 }]);
    expect(g.allZero).toBe(true);
    expect(g.max).toBe(0);
    expect(g.bars.every(b => b.height === 0)).toBe(true);
  });

  it("scales the tallest bar to the full height", () => {
    const g = barSeries([{ label: "a", value: 2 }, { label: "b", value: 8 }], 240, 64);
    expect(g.bars[1].height).toBe(64);
    expect(g.bars[1].intensity).toBe(1);
    expect(g.bars[0].intensity).toBe(0.25);
  });

  it("keeps bars inside the width and reports the total", () => {
    const data = [1, 2, 3, 4, 5, 6, 7].map((v, i) => ({ label: String(i), value: v }));
    const g = barSeries(data, 240, 64);
    expect(g.total).toBe(28);
    const rightmost = g.bars[g.bars.length - 1];
    expect(rightmost.x + rightmost.width).toBeLessThanOrEqual(240);
  });
});

describe("donut", () => {
  it("reports empty when the total is zero", () => {
    const g = donut([{ label: "a", value: 0 }]);
    expect(g.empty).toBe(true);
    expect(g.arcs).toEqual([]);
  });

  it("accounts for the full total across drawn arcs", () => {
    const g = donut([
      { label: "a", value: 3 },
      { label: "b", value: 7 },
    ]);
    expect(g.total).toBe(10);
    expect(g.accounted).toBe(10);
    expect(r2(g.arcs.reduce((s, a) => s + a.share, 0))).toBe(1);
  });

  it("omits zero rows from the ring but keeps the total honest", () => {
    const g = donut([
      { label: "a", value: 5 },
      { label: "zero", value: 0 },
      { label: "b", value: 5 },
    ]);
    expect(g.arcs.map(a => a.label)).toEqual(["a", "b"]);
    expect(g.accounted).toBe(g.total);
  });

  it("splits a single full-circle segment into two arcs", () => {
    // One 360° arc collapses to a point in SVG and renders nothing.
    const g = donut([{ label: "only", value: 9 }]);
    expect(g.arcs).toHaveLength(1);
    expect(g.arcs[0].path.match(/A /g)?.length).toBeGreaterThanOrEqual(4);
  });

  it("advances angles monotonically to 360", () => {
    const g = donut([
      { label: "a", value: 1 },
      { label: "b", value: 2 },
      { label: "c", value: 3 },
    ]);
    expect(g.arcs[0].startAngle).toBe(0);
    for (let i = 1; i < g.arcs.length; i++) {
      expect(g.arcs[i].startAngle).toBeCloseTo(g.arcs[i - 1].endAngle, 1);
    }
    expect(g.arcs[g.arcs.length - 1].endAngle).toBeCloseTo(360, 1);
  });

  it("cycles the categorical ramp within 7 steps", () => {
    const data = Array.from({ length: 9 }, (_, i) => ({ label: `s${i}`, value: 1 }));
    const g = donut(data);
    expect(g.arcs.map(a => a.rampIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 0, 1]);
  });

  it("emits finite coordinates only", () => {
    const g = donut([{ label: "a", value: 1 }, { label: "b", value: 1 }]);
    for (const arc of g.arcs) {
      expect(arc.path).not.toMatch(/NaN|Infinity/);
    }
  });
});

describe("stageSpine", () => {
  const funnel = [
    { key: "new", label: "New", value: 100 },
    { key: "contacted", label: "Contacted", value: 60 },
    { key: "replied", label: "Replied", value: 15 },
  ];

  it("reports an empty spine", () => {
    const g = stageSpine([]);
    expect(g.empty).toBe(true);
    expect(g.endToEnd).toBeNull();
  });

  it("computes stage-over-stage and end-to-end conversion", () => {
    const g = stageSpine(funnel);
    expect(g.nodes[1].conversion).toBe(0.6);
    expect(g.nodes[2].conversion).toBe(0.25);
    expect(g.endToEnd).toBe(0.15);
    expect(g.nodes[2].ofFirst).toBe(0.15);
  });

  it("leaves the first stage's conversion null rather than 100%", () => {
    // The first stage has nothing to convert from; 1.0 would be an invention.
    expect(stageSpine(funnel).nodes[0].conversion).toBeNull();
  });

  it("returns null conversion instead of 0 when the denominator is zero", () => {
    const g = stageSpine([
      { key: "a", label: "A", value: 0 },
      { key: "b", label: "B", value: 5 },
    ]);
    expect(g.nodes[1].conversion).toBeNull();
    expect(g.nodes[1].ofFirst).toBeNull();
    expect(g.endToEnd).toBeNull();
  });

  it("flags a widening funnel instead of drawing one", () => {
    const g = stageSpine([
      { key: "a", label: "A", value: 10 },
      { key: "b", label: "B", value: 25 },
    ]);
    expect(g.hasAnomaly).toBe(true);
    expect(g.nodes[1].anomalous).toBe(true);
    expect(g.nodes[1].drop).toBe(-15);
  });

  it("reports absolute drop per stage", () => {
    const g = stageSpine(funnel);
    expect(g.nodes[1].drop).toBe(40);
    expect(g.nodes[2].drop).toBe(45);
  });

  it("scales widths against the largest stage", () => {
    const g = stageSpine(funnel);
    expect(g.nodes[0].width).toBe(1);
    expect(g.nodes[1].width).toBe(0.6);
  });

  it("treats an all-zero funnel as empty without dividing by zero", () => {
    const g = stageSpine([
      { key: "a", label: "A", value: 0 },
      { key: "b", label: "B", value: 0 },
    ]);
    expect(g.empty).toBe(true);
    expect(g.nodes.every(n => n.width === 0)).toBe(true);
    expect(g.hasAnomaly).toBe(false);
  });
});
