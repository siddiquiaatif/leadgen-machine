import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

/**
 * The Brain page is only as honest as the payload it quotes, so these tests call
 * the real procedures against the real database. They assert on *shape and
 * nullability* rather than on specific counts, because the counts belong to
 * whatever data the account happens to hold — asserting a number here would be
 * the same false-certainty the page is designed to avoid.
 */
function authContext(userId = 1): TrpcContext {
  const user = {
    id: userId,
    openId: `brain-test-${userId}`,
    email: "brain@example.com",
    name: "Brain Test",
    loginMethod: "manus",
    role: "user" as const,
    createdAt: new Date(),
    updatedAt: new Date(),
    lastSignedIn: new Date(),
  };
  return {
    user,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {}, cookie: () => {} } as unknown as TrpcContext["res"],
  } as TrpcContext;
}

describe("leadgen.brain.counts", () => {
  it("returns every block the page reads, with absences as null not zero", async () => {
    const caller = appRouter.createCaller(authContext());
    const counts = await caller.leadgen.brain.counts({});

    // Gate ladder rungs are always present and ordered.
    expect(Array.isArray(counts.rungs)).toBe(true);
    for (const rung of counts.rungs) {
      expect(typeof rung.label).toBe("string");
      expect(typeof rung.key).toBe("string");
      // Each counter is either measured or an explicit absence — never an
      // implied zero, which is the distinction the whole screen rests on.
      for (const value of [rung.entered, rung.survived, rung.refused]) {
        expect(value === null || typeof value === "number").toBe(true);
      }
      // Every rung must name where its numbers came from.
      expect(typeof rung.provenance).toBe("string");
      expect(Array.isArray(rung.outcomes)).toBe(true);
    }

    // Totals: the histograms the subtitle quotes.
    expect(typeof counts.totals.total).toBe("number");
    expect(typeof counts.totals.score).toBe("object");

    // Grades come from the deliverability store, which may legitimately be empty
    // — in which case the payload must say why rather than report zeros.
    if (counts.grades === null) {
      expect(typeof counts.gradesReason).toBe("string");
      expect((counts.gradesReason ?? "").length).toBeGreaterThan(0);
    } else {
      for (const value of Object.values(counts.grades)) {
        expect(typeof value).toBe("number");
      }
    }

    // Cron facts always carry a human statement and a degraded flag.
    expect(typeof counts.cron.statement).toBe("string");
    expect(typeof counts.cron.degraded).toBe("boolean");
    expect(counts.cron.schedules === null || Array.isArray(counts.cron.schedules)).toBe(true);

    // Queue hubs and outreach counters.
    expect(Array.isArray(counts.hubs)).toBe(true);
    expect(typeof counts.outreach.sent).toBe("number");
    expect(typeof counts.outreach.drafts).toBe("number");
    expect(typeof counts.outreach.replied).toBe("number");
    expect(typeof counts.outreach.openReplies).toBe("number");

    // Registry availability is a list of named adapters with a reason when off.
    expect(Array.isArray(counts.registry)).toBe(true);
    for (const entry of counts.registry) {
      expect(typeof entry.jurisdiction).toBe("string");
      expect(typeof entry.label).toBe("string");
      expect(typeof entry.sourceRegister).toBe("string");
      expect(typeof entry.available).toBe("boolean");
      if (!entry.available) {
        // An offline adapter must say why, so the screen can name the missing
        // credential instead of showing an unexplained dark lamp.
        expect(typeof entry.reason).toBe("string");
        expect((entry.reason ?? "").length).toBeGreaterThan(0);
      }
    }
  });

  it("never reports a probe outcome as measured, because nothing persists one", async () => {
    const caller = appRouter.createCaller(authContext());
    const counts = await caller.leadgen.brain.counts({});
    const probeRung = counts.rungs.find(
      r => r.key.toLowerCase().includes("probe") || r.label.toLowerCase().includes("mailbox"),
    );
    if (probeRung) {
      // No write path stores an SMTP probe result, so this rung must be an
      // explicit absence rather than a zero.
      expect(probeRung.survived).toBeNull();
    }
  });
});

describe("leadgen.brain.graph", () => {
  it("returns nodes, lanes and honest cap metadata", async () => {
    const caller = appRouter.createCaller(authContext());
    const graph = await caller.leadgen.brain.graph({});

    expect(Array.isArray(graph.nodes)).toBe(true);
    expect(Array.isArray(graph.lanes)).toBe(true);
    expect(typeof graph.total).toBe("number");
    expect(typeof graph.shown).toBe("number");
    expect(typeof graph.cap).toBe("number");
    expect(typeof graph.capped).toBe("boolean");

    // `capped` must be derived from the two counts, never asserted independently.
    expect(graph.capped).toBe(graph.total > graph.shown);
    expect(graph.shown).toBe(graph.nodes.length);

    for (const node of graph.nodes) {
      expect(typeof node.id).toBe("number");
      // An unscored lead must arrive as null, so the client can say "unscored"
      // rather than printing a cold score.
      expect(node.scoreValue === null || typeof node.scoreValue === "number").toBe(true);
    }
  });

  it("keeps the stall lanes drawn from the same node set as the graph", async () => {
    const caller = appRouter.createCaller(authContext());
    const graph = await caller.leadgen.brain.graph({});
    const ids = new Set(graph.nodes.map(n => n.id));
    for (const lane of graph.lanes) {
      for (const item of lane.leads) {
        // A lane must never reference a lead the graph did not load, otherwise
        // clicking a lane row would select nothing.
        expect(ids.has(item.id)).toBe(true);
      }
    }
  });
});

/**
 * The empty-database acceptance case from §10. Rather than truncating tables,
 * this scopes every procedure to a product id that owns nothing — which is the
 * same code path a brand-new account takes on its first visit. Nothing may come
 * back as a fabricated number, and every absence must carry its own reason.
 */
describe("the Brain on an empty cohort", () => {
  const EMPTY_PRODUCT_ID = 999999999;

  it("fabricates no numbers and explains what each panel is waiting for", async () => {
    const caller = appRouter.createCaller(authContext());
    const counts = await caller.leadgen.brain.counts({ productId: EMPTY_PRODUCT_ID });

    // The ladder still renders its rungs — the shape of the pipeline is a fact
    // even when no lead has entered it — but no rung may claim survivors.
    expect(counts.rungs.length).toBeGreaterThan(0);
    for (const rung of counts.rungs) {
      expect(rung.survived === null || rung.survived === 0).toBe(true);
      // A rung that reports nothing must still say where it would have looked.
      expect(typeof rung.provenance).toBe("string");
      if (rung.survived === null) {
        // An absence has to be explained by the rung itself or by an outcome.
        const explained =
          (rung.note ?? "").length > 0 || rung.outcomes.some(o => (o.reason ?? "").length > 0);
        expect(explained).toBe(true);
      }
    }

    // No lead means no score histogram entries, and no invented total.
    expect(counts.totals.total).toBe(0);

    // Grades cannot be zeroed into existence: either the store genuinely holds
    // rows, or the payload names the reason it holds none.
    if (counts.grades === null) {
      expect((counts.gradesReason ?? "").length).toBeGreaterThan(0);
    }

    // Scheduling is a property of the deployment, not of the cohort, so the
    // statement must still be present for an empty product.
    expect(counts.cron.statement.length).toBeGreaterThan(0);

    // Outreach counters are genuine measured zeroes here: the queries ran and
    // found nothing, which is different from never having run.
    expect(counts.outreach.sent).toBe(0);
    expect(counts.outreach.drafts).toBe(0);
    expect(counts.outreach.replied).toBe(0);
    expect(counts.outreach.openReplies).toBe(0);

    // Registry lamps describe adapters, not leads, so they stay populated and
    // every dark lamp keeps its reason.
    expect(counts.registry.length).toBeGreaterThan(0);
    for (const entry of counts.registry) {
      if (!entry.available) expect((entry.reason ?? "").length).toBeGreaterThan(0);
    }
  });

  it("returns an empty graph with a truthful cap rather than placeholder nodes", async () => {
    const caller = appRouter.createCaller(authContext());
    const graph = await caller.leadgen.brain.graph({ productId: EMPTY_PRODUCT_ID });

    expect(graph.nodes).toHaveLength(0);
    expect(graph.total).toBe(0);
    expect(graph.shown).toBe(0);
    // The cap is a constant of the screen and must be quoted even with no data,
    // so the denominator the page prints is never invented at render time.
    expect(graph.cap).toBeGreaterThan(0);
    expect(graph.capped).toBe(false);

    // Lanes exist as labelled containers, but none may hold a lead.
    for (const lane of graph.lanes) {
      expect(lane.leads).toHaveLength(0);
    }
  });
});
