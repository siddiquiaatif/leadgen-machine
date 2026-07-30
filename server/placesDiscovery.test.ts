import { describe, it, expect, vi, beforeEach } from "vitest";
import { appRouter } from "./routers";
import * as db from "./db";

// Mock the places module so tests don't hit the live Maps proxy
const placesFixture = [
    {
      placeId: "p1",
      companyName: "Acme Building Supplies",
      address: "12 MG Road, Andheri, Mumbai, Maharashtra 400053, India",
      location: "Andheri, Mumbai, Maharashtra",
      phone: "+91 98765 43210",
      website: "https://acme.example.com",
      rating: 4.6,
      ratingsTotal: 120,
      types: ["store"],
    },
    {
      placeId: "p2",
      companyName: "Existing Corp",
      address: "5 Link Rd, Mumbai, Maharashtra, India",
      location: "Mumbai, Maharashtra",
      phone: null,
      website: null,
      rating: null,
      ratingsTotal: null,
      types: [],
    },
];
vi.mock("./placesDiscovery", () => ({
  searchVerifiedBusinesses: vi.fn().mockResolvedValue(placesFixture),
  searchVerifiedBusinessesMulti: vi.fn().mockResolvedValue(placesFixture),
}));

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return {
    ...actual,
    getProduct: vi.fn(),
    listLeads: vi.fn(),
    createLeadsBulk: vi.fn().mockResolvedValue(undefined),
    logActivity: vi.fn().mockResolvedValue(undefined),
  };
});

const mockUser = { id: 1, openId: "owner", role: "admin" as const };

function createCaller() {
  return appRouter.createCaller({ user: mockUser } as never);
}

describe("leads.discoverVerified", () => {
  beforeEach(() => {
    vi.mocked(db.getProduct).mockResolvedValue({ id: 10, userId: 1, name: "LoadGo" } as never);
  });

  it("inserts verified businesses as places-sourced leads", async () => {
    vi.mocked(db.listLeads).mockResolvedValue([] as never);
    const caller = createCaller();
    const res = await caller.leadgen.leads.discoverVerified({
      productId: 10,
      query: "building material suppliers",
      location: "Mumbai",
      count: 5,
    });
    expect(res.count).toBe(2);
    expect(res.skipped).toBe(0);
    const rows = vi.mocked(db.createLeadsBulk).mock.calls[0][0];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      companyName: "Acme Building Supplies",
      source: "places",
      phone: "+91 98765 43210",
      website: "https://acme.example.com",
    });
    expect(rows[0].sourceDetail).toContain("Google Places (verified)");
    expect(rows[0].sourceDetail).toContain("rating 4.6");
  });

  it("dedupes against existing leads case-insensitively", async () => {
    vi.mocked(db.createLeadsBulk).mockClear();
    vi.mocked(db.listLeads).mockResolvedValue([
      { companyName: "existing corp" },
    ] as never);
    const caller = createCaller();
    const res = await caller.leadgen.leads.discoverVerified({
      productId: 10,
      query: "building material suppliers",
      location: "Mumbai",
      count: 5,
    });
    expect(res.count).toBe(1);
    expect(res.skipped).toBe(1);
    const rows = vi.mocked(db.createLeadsBulk).mock.calls[0][0];
    expect(rows.map((r: { companyName: string }) => r.companyName)).toEqual(["Acme Building Supplies"]);
  });
});
