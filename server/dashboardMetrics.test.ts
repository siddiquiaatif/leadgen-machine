/**
 * The dashboard replaced a mockup full of invented figures. These tests pin the
 * derivations so a panel can never silently drift back to a decorative number.
 */
import { describe, expect, it } from "vitest";
import {
  activityTitle,
  compactCount,
  contactRoutes,
  enrichmentFunnel,
  hotNotContacted,
  isNotableActivity,
  momentum,
  pad2,
  pctOf,
  sourceMix,
  staleLeads,
  topIndustries,
  topLocations,
  type DashboardLead,
} from "../client/src/lib/dashboardMetrics";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-08-02T12:00:00Z").getTime();

function lead(over: Partial<DashboardLead> = {}): DashboardLead {
  return {
    id: 1,
    companyName: "Acme",
    email: null,
    phone: null,
    industry: null,
    location: null,
    source: "manual",
    stage: "new",
    scoreLabel: null,
    researchStatus: "pending",
    enrichmentStatus: "none",
    verifiedExtractStatus: "none",
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
    ...over,
  };
}

describe("contactRoutes", () => {
  it("counts email as the route whenever an address exists", () => {
    const r = contactRoutes([
      lead({ email: "a@b.com", phone: "+91 90000 00000" }),
      lead({ email: "c@d.com" }),
      lead({ phone: "+91 90000 11111" }),
      lead(),
    ]);
    expect(r).toEqual({ emailRoute: 2, phoneOnly: 1, noRoute: 1, total: 4 });
  });

  it("treats whitespace-only contact fields as missing", () => {
    const r = contactRoutes([lead({ email: "   ", phone: "  " })]);
    expect(r.noRoute).toBe(1);
    expect(r.emailRoute).toBe(0);
  });
});

describe("enrichmentFunnel", () => {
  it("counts each stage independently from its own status column", () => {
    const f = enrichmentFunnel([
      lead({ researchStatus: "done", enrichmentStatus: "done", verifiedExtractStatus: "done" }),
      lead({ researchStatus: "done", enrichmentStatus: "done" }),
      lead({ researchStatus: "done" }),
      lead({ researchStatus: "failed" }),
    ]);
    expect(f).toEqual({ researched: 3, enriched: 2, verified: 1, total: 4 });
  });
});

describe("sourceMix", () => {
  it("returns real source labels, ordered, with percentages, omitting empties", () => {
    const mix = sourceMix([
      lead({ source: "places" }),
      lead({ source: "places" }),
      lead({ source: "csv_import" }),
      lead({ source: "web_search" }),
    ]);
    expect(mix.map(s => s.key)).toEqual(["places", "csv_import", "web_search"]);
    expect(mix[0]).toMatchObject({ label: "Places", count: 2, pct: 50 });
    expect(mix.some(s => s.key === "manual")).toBe(false);
  });
});

describe("rankings", () => {
  it("ranks industries by frequency and ignores blanks", () => {
    const top = topIndustries([
      lead({ industry: "Logistics" }),
      lead({ industry: "Logistics" }),
      lead({ industry: "Chemicals" }),
      lead({ industry: null }),
      lead({ industry: "  " }),
    ]);
    expect(top).toHaveLength(2);
    expect(top[0]).toMatchObject({ label: "Logistics", count: 2, pct: 67 });
  });

  it("ranks real location strings and respects the limit", () => {
    const top = topLocations(
      [
        lead({ location: "Delhi" }),
        lead({ location: "Delhi" }),
        lead({ location: "Mumbai" }),
        lead({ location: "Pune" }),
      ],
      2,
    );
    expect(top.map(t => t.label)).toEqual(["Delhi", "Mumbai"]);
  });
});

describe("momentum", () => {
  it("returns seven chronological buckets ending today", () => {
    const days = momentum([], NOW);
    expect(days).toHaveLength(7);
    expect(days[6].isToday).toBe(true);
    expect(days.filter(d => d.isToday)).toHaveLength(1);
  });

  it("buckets leads into the correct day and scales to the busiest day", () => {
    const days = momentum(
      [
        lead({ createdAt: new Date(NOW) }),
        lead({ createdAt: new Date(NOW - 60 * 1000) }),
        lead({ createdAt: new Date(NOW - 2 * DAY) }),
      ],
      NOW,
    );
    expect(days[6].count).toBe(2);
    expect(days[4].count).toBe(1);
    expect(days[6].heightPct).toBe(100);
    expect(days[4].heightPct).toBe(50);
  });

  it("ignores leads older than the window", () => {
    const days = momentum([lead({ createdAt: new Date(NOW - 30 * DAY) })], NOW);
    expect(days.reduce((a, d) => a + d.count, 0)).toBe(0);
  });

  it("gives an empty day a hairline instead of an invisible bar", () => {
    expect(momentum([], NOW)[0].heightPct).toBe(2);
  });
});

describe("needs attention derivations", () => {
  it("counts only hot leads that have not been contacted yet", () => {
    const n = hotNotContacted([
      lead({ scoreLabel: "hot", stage: "new" }),
      lead({ scoreLabel: "hot", stage: "researched" }),
      lead({ scoreLabel: "hot", stage: "outreach_sent" }),
      lead({ scoreLabel: "warm", stage: "new" }),
    ]);
    expect(n).toBe(2);
  });

  it("counts leads untouched for more than fourteen days as stale", () => {
    const n = staleLeads(
      [
        lead({ updatedAt: new Date(NOW - 20 * DAY) }),
        lead({ updatedAt: new Date(NOW - 15 * DAY) }),
        lead({ updatedAt: new Date(NOW - 3 * DAY) }),
      ],
      NOW,
    );
    expect(n).toBe(2);
  });
});

describe("formatting helpers", () => {
  it("pads single digits the way the layout expects", () => {
    expect(pad2(0)).toBe("00");
    expect(pad2(9)).toBe("09");
    expect(pad2(64)).toBe("64");
  });

  it("compacts large register counts", () => {
    expect(compactCount(940)).toBe("940");
    expect(compactCount(7_200_000)).toBe("7.2M");
    expect(compactCount(14_000_000)).toBe("14M");
    expect(compactCount(5_400)).toBe("5.4K");
  });

  it("never divides by zero", () => {
    expect(pctOf(5, 0)).toBe(0);
    expect(pctOf(1, 4)).toBe(25);
  });

  it("humanises activity types and flags the notable ones", () => {
    expect(activityTitle("reply_received")).toBe("REPLY RECEIVED");
    expect(isNotableActivity("reply_received")).toBe(true);
    expect(isNotableActivity("lead_created")).toBe(false);
  });
});
