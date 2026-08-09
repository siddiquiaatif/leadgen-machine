/**
 * Tests for the six Brain geometry modules.
 *
 * These assert the honesty invariants, not the pixel values: the point is that
 * "never ran" can never be rendered as "refused everybody", that a percentage
 * with no denominator stays null, and that layout is deterministic so a
 * re-render does not imply new data.
 */
import { describe, expect, it } from "vitest";
import { gateLadder, rungState, type LadderRungInput } from "./gateLadder";
import { dotCount, evidenceCore, evidenceShare, type SubsystemInput } from "./evidenceCore";
import { gradeDonut, rampFor, MAX_SLICES } from "./gradeDonut";
import { hubRadius, queueSpine, type QueueHubInput } from "./queueSpine";
import {
  ALARM_DAYS,
  dotRadius,
  gravity,
  stallLanes,
  toneFor,
  type StallLaneInput,
} from "./stallLanes";
import {
  brainGraph,
  cameraSettled,
  focusOn,
  glyphFor,
  HOME_CAMERA,
  leadRadius,
  stepCamera,
  tokenFor,
  type GraphEdgeInput,
  type GraphNodeInput,
} from "./brainGraph";

/* ------------------------------------------------------------------ *
 * Gate Ladder
 * ------------------------------------------------------------------ */

function rung(over: Partial<LadderRungInput> = {}): LadderRungInput {
  return {
    key: "k",
    label: "L",
    entered: 100,
    survived: 60,
    refused: 40,
    chokepoint: false,
    outcomes: [],
    provenance: "measured",
    ...over,
  };
}

describe("gateLadder / rungState", () => {
  it("separates a rung that never ran from one that refused everybody", () => {
    // The core distinction of the whole screen.
    expect(rungState({ entered: null, survived: null, refused: null })).toBe("not_run");
    expect(rungState({ entered: 50, survived: 0, refused: 50 })).toBe("wiped");
  });

  it("treats an entered-zero rung as empty, not as wiped", () => {
    expect(rungState({ entered: 0, survived: 0, refused: 0 })).toBe("empty");
  });

  it("classifies clean and partial rungs", () => {
    expect(rungState({ entered: 10, survived: 10, refused: 0 })).toBe("clean");
    expect(rungState({ entered: 10, survived: 6, refused: 4 })).toBe("partial");
  });

  it("checks not_run before any numeric branch", () => {
    // A null entry with a non-null survivor count is still "never ran".
    expect(rungState({ entered: null, survived: 5, refused: 0 })).toBe("not_run");
  });

  it("gives a never-ran rung a null width so it draws as a hatched slot", () => {
    const g = gateLadder([rung(), rung({ key: "b", entered: null, survived: null, refused: null })]);
    expect(g.rungs[0].widthPct).toBe(100);
    expect(g.rungs[1].widthPct).toBeNull();
    expect(g.neverRan).toBe(1);
  });

  it("sizes widths against the entry cohort, not the largest rung", () => {
    const g = gateLadder([rung({ entered: 1000 }), rung({ key: "b", entered: 250, survived: 250, refused: 0 })]);
    // Share-of-cohort: 25%, not 100% as share-of-largest would give.
    expect(g.cohort).toBe(1000);
    expect(g.rungs[1].widthPct).toBe(25);
  });

  it("uses the first EXECUTED rung as the cohort", () => {
    const g = gateLadder([
      rung({ key: "a", entered: null, survived: null, refused: null }),
      rung({ key: "b", entered: 400, survived: 100, refused: 300 }),
    ]);
    expect(g.cohort).toBe(400);
    expect(g.rungs[1].widthPct).toBe(100);
  });

  it("reports survivors of the last executed rung, ignoring trailing dead rungs", () => {
    const g = gateLadder([
      rung({ key: "a", entered: 100, survived: 40, refused: 60 }),
      rung({ key: "b", entered: null, survived: null, refused: null }),
    ]);
    expect(g.survived).toBe(40);
  });

  it("surfaces an anomalous rung rather than clamping it", () => {
    const g = gateLadder([rung({ entered: 10, survived: 25, refused: 0 })]);
    expect(g.rungs[0].anomalous).toBe(true);
  });

  it("keeps green off until a terminal rung has proven something", () => {
    const unproven = gateLadder([rung({ terminal: true, survived: 0, refused: 100 })]);
    expect(unproven.terminalKey).toBeNull();
    const proven = gateLadder([rung({ key: "t", terminal: true, survived: 3, refused: 1 })]);
    expect(proven.terminalKey).toBe("t");
  });

  it("keeps an unmeasured outcome branch at a null share, never zero", () => {
    const g = gateLadder([
      rung({
        outcomes: [
          { key: "x", label: "X", count: 30, tone: "refused" },
          { key: "y", label: "Y", count: null, tone: "refused", reason: "not recorded" },
        ],
      }),
    ]);
    const [x, y] = g.rungs[0].segments;
    expect(x.widthPct).toBe(100);
    expect(y.widthPct).toBeNull();
    expect(y.share).toBeNull();
  });

  it("never reorders rungs, because pipeline order is semantic", () => {
    const g = gateLadder([
      rung({ key: "first", entered: 10 }),
      rung({ key: "second", entered: 9999 }),
    ]);
    expect(g.rungs.map(r => r.key)).toEqual(["first", "second"]);
  });

  it("returns an empty geometry for no rungs without throwing", () => {
    const g = gateLadder([]);
    expect(g.empty).toBe(true);
    expect(g.cohort).toBeNull();
  });

  it("marks the ladder empty when no rung ever executed", () => {
    const g = gateLadder([rung({ entered: null, survived: null, refused: null })]);
    expect(g.empty).toBe(true);
  });

  it("collects chokepoints in ladder order", () => {
    const g = gateLadder([
      rung({ key: "a" }),
      rung({ key: "b", chokepoint: true }),
      rung({ key: "c", chokepoint: true }),
    ]);
    expect(g.chokepoints).toEqual(["b", "c"]);
  });
});

/* ------------------------------------------------------------------ *
 * Evidence Core
 * ------------------------------------------------------------------ */

function sub(over: Partial<SubsystemInput> = {}): SubsystemInput {
  return { key: "s", label: "S", status: "live", detail: "d", volume: 10, ...over };
}

describe("evidenceCore", () => {
  it("returns a null share when nothing is graded, so no false 0%", () => {
    expect(evidenceShare(0, null)).toBeNull();
    expect(evidenceShare(0, 0)).toBeNull();
  });

  it("returns a real 0 when the denominator exists but no real send does", () => {
    // The honest case for this project right now: 0% of 1,268, not "no data".
    expect(evidenceShare(0, 1268)).toBe(0);
  });

  it("computes a normal share to 2dp", () => {
    expect(evidenceShare(3, 8)).toBe(37.5);
  });

  it("prints an em dash and the right caption when there is no denominator", () => {
    const g = evidenceCore([sub()], 0, null);
    expect(g.gauge.display).toBe("\u2014");
    expect(g.gauge.caption).toBe("no real send yet");
    expect(g.gauge.dashArray.startsWith("0 ")).toBe(true);
  });

  it("prints 0% with the ratio caption when the denominator is real", () => {
    const g = evidenceCore([sub()], 0, 1268);
    expect(g.gauge.display).toBe("0%");
    expect(g.gauge.caption).toContain("real_send");
  });

  it("draws no dots for a null or zero volume, and dots once there is traffic", () => {
    expect(dotCount(null)).toBe(0);
    expect(dotCount(0)).toBe(0);
    expect(dotCount(10)).toBeGreaterThanOrEqual(3);
  });

  it("caps dots so a busy ring stays legible", () => {
    expect(dotCount(10_000_000)).toBeLessThanOrEqual(18);
  });

  it("scales dots sub-linearly so small subsystems stay visible", () => {
    // A 100x volume difference must not be a 100x dot difference.
    const small = dotCount(10);
    const large = dotCount(1000);
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThan(small * 4);
  });

  it("dashes offline and unknown rings but not live ones", () => {
    const g = evidenceCore(
      [sub({ key: "a", status: "live" }), sub({ key: "b", status: "offline" }), sub({ key: "c", status: "unknown" })],
      1,
      2,
    );
    expect(g.rings.map(r => r.dashed)).toEqual([false, true, true]);
  });

  it("orders rings outward and gives each a spin class", () => {
    const g = evidenceCore([sub({ key: "a" }), sub({ key: "b" }), sub({ key: "c" })], 1, 2);
    expect(g.rings[0].radius).toBeLessThan(g.rings[2].radius);
    expect(g.rings.map(r => r.spinClass)).toEqual(["ring-r1", "ring-r2", "ring-r3"]);
  });

  it("keeps every ring inside the viewport", () => {
    const size = 320;
    const g = evidenceCore([sub(), sub({ key: "b" }), sub({ key: "c" }), sub({ key: "d" })], 1, 2, size);
    for (const r of g.rings) expect(r.radius).toBeLessThan(size / 2);
  });

  it("is deterministic for the same input", () => {
    const a = evidenceCore([sub()], 1, 2);
    const b = evidenceCore([sub()], 1, 2);
    expect(a.rings[0].dots).toEqual(b.rings[0].dots);
  });

  it("is empty only when every subsystem status is unknown", () => {
    expect(evidenceCore([sub({ status: "unknown" })], 0, null).empty).toBe(true);
    expect(evidenceCore([sub({ status: "offline" })], 0, null).empty).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Grade Donut
 * ------------------------------------------------------------------ */

describe("gradeDonut", () => {
  it("flags an all-zero distribution as empty instead of drawing a full ring", () => {
    const g = gradeDonut([{ key: "a", label: "A", value: 0 }]);
    expect(g.empty).toBe(true);
    expect(g.slices).toHaveLength(0);
  });

  it("keeps a zero grade in the legend so it reads as zero, not missing", () => {
    const g = gradeDonut([
      { key: "plausible", label: "Plausible", value: 5 },
      { key: "risky", label: "Risky", value: 0 },
    ]);
    expect(g.legend).toHaveLength(2);
    expect(g.legend.find(l => l.key === "risky")?.drawn).toBe(false);
    expect(g.slices.map(s => s.key)).toEqual(["plausible"]);
  });

  it("holds a grade's colour fixed regardless of its rank", () => {
    // Otherwise slices change hue when the distribution shifts, implying a
    // change of meaning where none occurred.
    const a = gradeDonut([
      { key: "plausible", label: "P", value: 100 },
      { key: "risky", label: "R", value: 1 },
    ]);
    const b = gradeDonut([
      { key: "plausible", label: "P", value: 1 },
      { key: "risky", label: "R", value: 100 },
    ]);
    const rampOf = (g: typeof a, key: string) => g.slices.find(s => s.key === key)?.rampIndex;
    expect(rampOf(a, "plausible")).toBe(rampOf(b, "plausible"));
    expect(rampOf(a, "risky")).toBe(rampOf(b, "risky"));
  });

  it("assigns known grades their fixed ramp index", () => {
    expect(rampFor("confirmed_deliverable", 0)).toBe(4);
    expect(rampFor("ungraded", 0)).toBe(3);
  });

  it("keeps an unknown key inside the ramp range", () => {
    expect(rampFor("mystery", 9)).toBeGreaterThanOrEqual(0);
    expect(rampFor("mystery", 9)).toBeLessThan(7);
  });

  it("folds beyond the cap into Other and names what it folded", () => {
    const input = Array.from({ length: 9 }, (_, i) => ({
      key: `k${i}`,
      label: `L${i}`,
      value: 100 - i * 5,
    }));
    const g = gradeDonut(input);
    expect(g.slices.length).toBeLessThanOrEqual(MAX_SLICES);
    const other = g.slices.find(s => s.isOther);
    expect(other?.folded?.length).toBe(input.length - (MAX_SLICES - 1));
  });

  it("accounts for every unit when folding, losing nothing", () => {
    const input = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, label: `L${i}`, value: i + 1 }));
    const g = gradeDonut(input);
    expect(g.accounted).toBe(g.total);
  });

  it("keeps Other a genuine remainder of the smallest grades", () => {
    const g = gradeDonut([
      { key: "big", label: "Big", value: 500 },
      { key: "a", label: "A", value: 6 },
      { key: "b", label: "B", value: 5 },
      { key: "c", label: "C", value: 4 },
      { key: "d", label: "D", value: 3 },
      { key: "e", label: "E", value: 2 },
      { key: "f", label: "F", value: 1 },
    ]);
    const other = g.slices.find(s => s.isOther);
    expect(other?.value).toBe(3);
    expect(g.slices.find(s => s.key === "big")).toBeDefined();
  });

  it("reports percentages against the true total", () => {
    const g = gradeDonut([
      { key: "a", label: "A", value: 1 },
      { key: "b", label: "B", value: 3 },
    ]);
    expect(g.slices.find(s => s.key === "a")?.percent).toBe(25);
  });
});

/* ------------------------------------------------------------------ *
 * Queue Spine
 * ------------------------------------------------------------------ */

function hub(over: Partial<QueueHubInput> = {}): QueueHubInput {
  return {
    key: "q",
    label: "Q",
    batchSize: 5,
    concurrency: 3,
    total: 10,
    done: 4,
    failed: 1,
    skipped: 2,
    pending: 3,
    draining: false,
    ...over,
  };
}

describe("queueSpine", () => {
  it("never animates when nothing is draining", () => {
    // An idle system must not look busy.
    expect(queueSpine([hub()]).live).toBe(false);
    expect(queueSpine([hub({ draining: true })]).live).toBe(true);
  });

  it("marks a never-used queue rather than calling it zero-progress", () => {
    const g = queueSpine([hub({ total: null, done: null, failed: null, skipped: null, pending: null })]);
    expect(g.hubs[0].neverRan).toBe(true);
    expect(g.hubs[0].progress).toBeNull();
    expect(g.empty).toBe(true);
  });

  it("keeps failed, skipped and pending as three separate fates", () => {
    const g = queueSpine([hub({ failed: 1, skipped: 2, pending: 3 })]);
    const h = g.hubs[0];
    expect([h.failed, h.skipped, h.pending]).toEqual([1, 2, 3]);
  });

  it("proves the accounting closes and surfaces any gap", () => {
    const closed = queueSpine([hub({ total: 10, done: 4, failed: 1, skipped: 2, pending: 3 })]);
    expect(closed.hubs[0].unaccounted).toBe(0);
    const leaky = queueSpine([hub({ total: 10, done: 1, failed: 0, skipped: 0, pending: 0 })]);
    expect(leaky.hubs[0].unaccounted).toBe(9);
  });

  it("guards a zero total against a divide-by-zero progress", () => {
    const g = queueSpine([hub({ total: 0, done: 0, failed: 0, skipped: 0, pending: 0 })]);
    expect(g.hubs[0].progress).toBeNull();
    expect(g.hubs[0].neverRan).toBe(false);
  });

  it("scales hub area, not radius, with depth", () => {
    const small = hubRadius(4);
    const large = hubRadius(400);
    expect(large).toBeGreaterThan(small);
    // 100x the depth must be far less than 100x the radius.
    expect(large).toBeLessThan(small * 4);
  });

  it("floors and caps the hub radius", () => {
    expect(hubRadius(null)).toBe(12);
    expect(hubRadius(0)).toBe(12);
    expect(hubRadius(10_000_000)).toBeLessThanOrEqual(30);
  });

  it("lays hubs out left to right inside the canvas", () => {
    const g = queueSpine([hub({ key: "a" }), hub({ key: "b" }), hub({ key: "c" })], 720);
    expect(g.hubs[0].x).toBeLessThan(g.hubs[1].x);
    expect(g.hubs[2].x).toBeLessThanOrEqual(720);
    expect(g.hubs[0].x).toBeGreaterThan(0);
  });

  it("places a single hub without dividing by zero", () => {
    const g = queueSpine([hub()]);
    expect(Number.isFinite(g.hubs[0].x)).toBe(true);
    expect(g.path.startsWith("M ")).toBe(true);
  });

  it("returns an empty geometry for no queues", () => {
    const g = queueSpine([]);
    expect(g.empty).toBe(true);
    expect(g.path).toBe("");
  });
});

/* ------------------------------------------------------------------ *
 * Stall Lanes
 * ------------------------------------------------------------------ */

const NOW = 1_760_000_000_000;
const DAY = 86_400_000;

function lane(over: Partial<StallLaneInput> = {}): StallLaneInput {
  return { key: "l", label: "L", note: "n", leads: [], eligible: 0, ...over };
}

function lead(id: number, daysAgo: number, score: number | null = 50) {
  return {
    id,
    companyName: `C${id}`,
    scoreValue: score,
    scoreLabel: null,
    updatedAt: NOW - daysAgo * DAY,
  };
}

describe("stallLanes", () => {
  it("sinks a lead further as it goes quiet", () => {
    expect(gravity(NOW, NOW - DAY)).toBeLessThan(gravity(NOW, NOW - 10 * DAY));
  });

  it("saturates gravity so one ancient lead cannot crush the scale", () => {
    expect(gravity(NOW, NOW - 365 * DAY)).toBe(1);
    expect(gravity(NOW, NOW - ALARM_DAYS * DAY)).toBe(1);
  });

  it("keeps a fresh or future-dated lead at the top without going negative", () => {
    expect(gravity(NOW, NOW)).toBe(0);
    expect(gravity(NOW, NOW + DAY)).toBe(0);
  });

  it("escalates tone at the warn and alarm thresholds", () => {
    expect(toneFor(NOW, NOW - DAY)).toBe("fresh");
    expect(toneFor(NOW, NOW - 8 * DAY)).toBe("warn");
    expect(toneFor(NOW, NOW - (ALARM_DAYS + 1) * DAY)).toBe("alarm");
  });

  it("distinguishes a quiet lane from an inapplicable one", () => {
    // "nobody is stuck" and "nobody could ever qualify" are different facts.
    const g = stallLanes([lane({ key: "q", eligible: 12 }), lane({ key: "i", eligible: null })], NOW);
    expect(g.lanes[0].quiet).toBe(true);
    expect(g.lanes[0].inapplicable).toBe(false);
    expect(g.lanes[1].quiet).toBe(false);
    expect(g.lanes[1].inapplicable).toBe(true);
  });

  it("sizes dots by score and floors unscored leads", () => {
    expect(dotRadius(null)).toBe(3.5);
    expect(dotRadius(100)).toBe(9);
    expect(dotRadius(50)).toBeGreaterThan(dotRadius(0));
  });

  it("clamps an out-of-range score instead of drawing a huge dot", () => {
    expect(dotRadius(9999)).toBe(9);
    expect(dotRadius(-50)).toBe(3.5);
  });

  it("is deterministic, so a re-render does not reshuffle the lane", () => {
    const input = [lane({ leads: [lead(1, 3), lead(2, 9)] })];
    expect(stallLanes(input, NOW)).toEqual(stallLanes(input, NOW));
  });

  it("keeps every dot inside its lane", () => {
    const g = stallLanes([lane({ leads: [lead(1, 0), lead(2, 400, 100)] })], NOW, 210, 260);
    for (const d of g.lanes[0].dots) {
      expect(d.x).toBeGreaterThanOrEqual(d.radius);
      expect(d.x).toBeLessThanOrEqual(210 - d.radius);
      expect(d.y).toBeGreaterThanOrEqual(d.radius);
      expect(d.y).toBeLessThanOrEqual(260 - d.radius);
    }
  });

  it("reports the worst gravity per lane and whole days quiet", () => {
    const g = stallLanes([lane({ leads: [lead(1, 2), lead(2, 14)] })], NOW);
    expect(g.lanes[0].worst).toBe(gravity(NOW, NOW - 14 * DAY));
    expect(g.lanes[0].dots[1].days).toBe(14);
  });

  it("leaves worst null for a lane with no dots", () => {
    expect(stallLanes([lane()], NOW).lanes[0].worst).toBeNull();
  });

  it("states its encoding in the legend", () => {
    const g = stallLanes([lane()], NOW);
    expect(g.legend).toContain("updatedAt");
    expect(g.legend).toContain("scoreValue");
  });
});

/* ------------------------------------------------------------------ *
 * Pipeline Graph
 * ------------------------------------------------------------------ */

function node(over: Partial<GraphNodeInput> = {}): GraphNodeInput {
  return { id: "n1", kind: "lead", label: "N", ...over };
}

describe("brainGraph", () => {
  it("is deterministic, so the graph does not reshuffle on re-render", () => {
    const nodes = [node({ id: "a" }), node({ id: "b" }), node({ id: "c", kind: "source" })];
    expect(brainGraph(nodes, [])).toEqual(brainGraph(nodes, []));
  });

  it("rounds every coordinate to 2dp for stable SSR output", () => {
    const g = brainGraph([node({ id: "a", kind: "source" }), node({ id: "b" })], []);
    for (const n of g.nodes) {
      expect(n.x).toBe(Math.round(n.x * 100) / 100);
      expect(n.y).toBe(Math.round(n.y * 100) / 100);
    }
  });

  it("shows an unscored lead as an unfilled dashed ring", () => {
    // Absence of judgement must not look like a low score.
    const unscored = brainGraph([node({ scoreLabel: null })], []).nodes[0];
    expect(unscored.dashed).toBe(true);
    expect(unscored.token).toBe("transparent");
    const scored = brainGraph([node({ scoreLabel: "cold", scoreValue: 10 })], []).nodes[0];
    expect(scored.dashed).toBe(false);
    expect(scored.token).not.toBe("transparent");
  });

  it("uses only CSS tokens, never literal colours", () => {
    const g = brainGraph(
      [
        node({ id: "p", kind: "product" }),
        node({ id: "s", kind: "source", sourceKey: "places" }),
        node({ id: "st", kind: "stage" }),
        node({ id: "gd", kind: "grade", gradeKey: "confirmed_deliverable" }),
      ],
      [],
    );
    for (const n of g.nodes) {
      expect(n.token === "transparent" || n.token.startsWith("var(--")).toBe(true);
      expect(n.token).not.toMatch(/#|rgb|hsl/);
    }
  });

  it("gives each node kind a distinct glyph that survives greyscale", () => {
    const glyphs = new Set(
      [
        glyphFor(node({ kind: "product" })),
        glyphFor(node({ kind: "source", sourceKey: "places" })),
        glyphFor(node({ kind: "stage" })),
        glyphFor(node({ kind: "lead" })),
        glyphFor(node({ kind: "grade", gradeKey: "confirmed_deliverable" })),
      ],
    );
    expect(glyphs.size).toBe(5);
  });

  it("falls back to a glyph and token for unknown source and grade keys", () => {
    expect(glyphFor(node({ kind: "source", sourceKey: "??" }))).toBeTruthy();
    expect(tokenFor(node({ kind: "grade", gradeKey: "??" }))).toContain("var(--");
  });

  it("scales lead radius with score and floors the unscored", () => {
    expect(leadRadius(null)).toBe(4);
    expect(leadRadius(undefined)).toBe(4);
    expect(leadRadius(100)).toBe(8);
    expect(leadRadius(NaN)).toBe(4);
  });

  it("orders tiers outward from the centre", () => {
    const g = brainGraph(
      [
        node({ id: "p", kind: "product" }),
        node({ id: "s", kind: "source" }),
        node({ id: "l", kind: "lead" }),
        node({ id: "gd", kind: "grade" }),
      ],
      [],
    );
    const ring = (id: string) => g.nodes.find(n => n.id === id)!.ringRadius;
    expect(ring("p")).toBeLessThan(ring("s"));
    expect(ring("s")).toBeLessThan(ring("l"));
    expect(ring("l")).toBeLessThan(ring("gd"));
  });

  it("centres a single product at the hub", () => {
    const g = brainGraph([node({ id: "p", kind: "product" })], []);
    expect(g.nodes[0].ringRadius).toBe(0);
    expect(g.nodes[0].x).toBe(g.centre.x);
  });

  it("spreads multiple products off the hub so they do not overlap", () => {
    const g = brainGraph([node({ id: "p1", kind: "product" }), node({ id: "p2", kind: "product" })], []);
    expect(g.nodes[0].ringRadius).toBeGreaterThan(0);
  });

  it("counts dropped edges instead of silently swallowing them", () => {
    const edges: GraphEdgeInput[] = [
      { from: "a", to: "missing", kind: "source_lead" },
      { from: "a", to: "b", kind: "source_lead" },
    ];
    const g = brainGraph([node({ id: "a" }), node({ id: "b" })], edges);
    expect(g.droppedEdges).toBe(1);
    expect(g.edges).toHaveLength(1);
  });

  it("draws suppression edges in the error token", () => {
    const g = brainGraph([node({ id: "a" }), node({ id: "b" })], [{ from: "a", to: "b", kind: "suppression" }]);
    expect(g.edges[0].token).toBe("var(--err)");
  });

  it("bows edges as quadratic curves", () => {
    const g = brainGraph([node({ id: "a" }), node({ id: "b" })], [{ from: "a", to: "b", kind: "lead_grade" }]);
    expect(g.edges[0].path).toContain("Q");
  });

  it("keeps every node inside the viewport", () => {
    const nodes = Array.from({ length: 60 }, (_, i) => node({ id: `l${i}`, kind: "grade" }));
    const g = brainGraph(nodes, [], 880, 600);
    for (const n of g.nodes) {
      expect(n.x).toBeGreaterThan(0);
      expect(n.x).toBeLessThan(880);
      expect(n.y).toBeGreaterThan(0);
      expect(n.y).toBeLessThan(600);
    }
  });

  it("reports an empty graph rather than throwing", () => {
    const g = brainGraph([], []);
    expect(g.empty).toBe(true);
    expect(g.nodes).toHaveLength(0);
  });

  it("states its encoding in the legend", () => {
    const g = brainGraph([node()], []);
    expect(g.legend).toContain("dashed ring = unscored");
  });
});

describe("brainGraph camera", () => {
  it("moves toward the target without overshooting", () => {
    const target = { x: 100, y: 100, scale: 2 };
    const next = stepCamera(HOME_CAMERA, target, 0.5);
    expect(next.x).toBe(50);
    expect(next.x).toBeLessThan(target.x);
  });

  it("jumps straight to the target at factor 1, for reduced motion", () => {
    const target = { x: 100, y: -40, scale: 1.9 };
    expect(stepCamera(HOME_CAMERA, target, 1)).toEqual(target);
  });

  it("never moves at factor 0 and clamps out-of-range factors", () => {
    const target = { x: 100, y: 100, scale: 2 };
    expect(stepCamera(HOME_CAMERA, target, 0)).toEqual(HOME_CAMERA);
    expect(stepCamera(HOME_CAMERA, target, 5)).toEqual(target);
  });

  it("converges when stepped repeatedly", () => {
    const target = { x: 220, y: -80, scale: 1.9 };
    let cam = HOME_CAMERA;
    for (let i = 0; i < 300; i += 1) cam = stepCamera(cam, target, 0.075);
    expect(cameraSettled(cam, target)).toBe(true);
  });

  it("reaches the target exactly, rather than stalling a rounding step short", () => {
    // Regression: 2dp rounding created a fixed point ~0.06 short of the target,
    // parking the camera off-centre with the zoom stalled at 1.84 of 1.9 and
    // leaving any settle-check loop spinning forever.
    const target = { x: 220, y: -80, scale: 1.9 };
    let cam = HOME_CAMERA;
    for (let i = 0; i < 400; i += 1) cam = stepCamera(cam, target, 0.075);
    expect(cam).toEqual(target);
  });

  it("keeps making progress on a sub-quantum delta instead of freezing", () => {
    const target = { x: 0.004, y: 0, scale: 1 };
    // A delta this small must resolve, not repeat forever.
    expect(stepCamera(HOME_CAMERA, target, 0.075).x).toBe(target.x);
  });

  it("approaches from either direction", () => {
    const from = { x: 500, y: 500, scale: 3 };
    let cam = from;
    for (let i = 0; i < 400; i += 1) cam = stepCamera(cam, HOME_CAMERA, 0.075);
    expect(cam).toEqual(HOME_CAMERA);
  });

  it("reports an unsettled camera as unsettled", () => {
    expect(cameraSettled(HOME_CAMERA, { x: 200, y: 0, scale: 1 })).toBe(false);
  });

  it("centres the focused node under the given scale", () => {
    const centre = { x: 440, y: 300 };
    const cam = focusOn({ x: 200, y: 150 }, centre, 2);
    // The node must land on the centre once the transform is applied.
    expect(200 * cam.scale + cam.x).toBe(centre.x);
    expect(150 * cam.scale + cam.y).toBe(centre.y);
  });
});
