import { describe, expect, it, vi, beforeEach } from "vitest";
import type { inferProcedureInput } from "@trpc/server";

/**
 * Tests for the Inbox sentiment filter (Feature 22):
 * - inbox.list accepts a sentiment filter and only returns matching replies
 * - inbox.sentimentCounts returns per-sentiment counts respecting the status filter
 *
 * We mock getDb with an in-memory reply store and a fluent query builder that
 * records the drizzle conditions, then applies them via a simple evaluator.
 */

type ReplyRow = {
  id: number;
  userId: number;
  leadId: number;
  status: "open" | "handled";
  sentiment: "positive" | "neutral" | "negative" | "objection" | null;
  receivedAt: Date;
  channel: string;
  body: string;
};

const replyRows: ReplyRow[] = [];
const leadRows = [{ id: 1, userId: 7, companyName: "Acme", contactName: "Priya", scoreLabel: "hot", stage: "follow_up", productId: 1 }];

import { and, eq, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { replies } from "../drizzle/schema";

const dialect = new MySqlDialect();
const ser = (c: SQL) => {
  const q = dialect.sqlToQuery(c);
  return q.sql + "|" + JSON.stringify(q.params);
};

function rowMatches(row: ReplyRow, cond: SQL | undefined): boolean {
  if (!cond) return true;
  const target = ser(cond);
  // Build every condition combination the router can produce for this row
  const userEq = eq(replies.userId, row.userId);
  const statusEq = eq(replies.status, row.status);
  const sentimentEq = row.sentiment ? eq(replies.sentiment, row.sentiment) : null;
  const combos: SQL[] = [userEq, and(userEq)!, and(userEq, statusEq)!];
  if (sentimentEq) {
    combos.push(and(userEq, sentimentEq)!, and(userEq, statusEq, sentimentEq)!);
  }
  return combos.some(c => ser(c) === target);
}

function buildQuery(cond: SQL | undefined) {
  const filtered = replyRows.filter(r => rowMatches(r, cond));
  const joined = filtered.map(r => ({
    reply: r,
    leadCompany: leadRows[0].companyName,
    leadContact: leadRows[0].contactName,
    leadScore: leadRows[0].scoreLabel,
    leadStage: leadRows[0].stage,
    productId: leadRows[0].productId,
  }));
  return { filtered, joined };
}

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  const fakeDb = {
    select: (proj?: Record<string, unknown>) => ({
      from: () => {
        const isJoined = proj && "leadCompany" in proj;
        const chain = {
          innerJoin: () => chain,
          where: (cond: SQL | undefined) => {
            const { filtered, joined } = buildQuery(cond);
            const rowsOut = isJoined ? joined : filtered.map(r => ({ sentiment: r.sentiment, id: r.id }));
            return Object.assign(Promise.resolve(rowsOut), {
              orderBy: () => Promise.resolve(rowsOut),
            });
          },
        };
        return chain;
      },
    }),
  };
  return { ...actual, getDb: vi.fn(async () => fakeDb) };
});

async function makeCaller() {
  const { inboxRouter } = await import("./inboxTemplatesRouter");
  return inboxRouter.createCaller({
    user: { id: 7, name: "Owner", role: "user" },
  } as never);
}

function seed() {
  replyRows.length = 0;
  const base = { userId: 7, leadId: 1, channel: "email", body: "hi", receivedAt: new Date() };
  replyRows.push(
    { id: 1, status: "open", sentiment: "positive", ...base },
    { id: 2, status: "open", sentiment: "negative", ...base },
    { id: 3, status: "handled", sentiment: "positive", ...base },
    { id: 4, status: "open", sentiment: "objection", ...base },
    { id: 5, status: "handled", sentiment: "neutral", ...base },
  );
}

describe("inbox.list sentiment filter", () => {
  beforeEach(seed);

  it("returns only replies matching the sentiment", async () => {
    const caller = await makeCaller();
    type Input = inferProcedureInput<typeof import("./inboxTemplatesRouter").inboxRouter.list>;
    const rows = await caller.list({ status: "all", sentiment: "positive" } as Input);
    expect(rows).toHaveLength(2);
    expect(rows.every(r => r.reply.sentiment === "positive")).toBe(true);
  });

  it("combines status and sentiment filters", async () => {
    const caller = await makeCaller();
    const rows = await caller.list({ status: "open", sentiment: "positive" });
    expect(rows).toHaveLength(1);
    expect(rows[0].reply.id).toBe(1);
  });

  it("sentiment 'all' returns everything for the status", async () => {
    const caller = await makeCaller();
    const rows = await caller.list({ status: "open", sentiment: "all" });
    expect(rows).toHaveLength(3);
  });
});

describe("inbox.sentimentCounts", () => {
  beforeEach(seed);

  it("counts per sentiment across all statuses", async () => {
    const caller = await makeCaller();
    const counts = await caller.sentimentCounts({ status: "all" });
    expect(counts.all).toBe(5);
    expect(counts.positive).toBe(2);
    expect(counts.negative).toBe(1);
    expect(counts.objection).toBe(1);
    expect(counts.neutral).toBe(1);
  });

  it("respects the status filter", async () => {
    const caller = await makeCaller();
    const counts = await caller.sentimentCounts({ status: "open" });
    expect(counts.all).toBe(3);
    expect(counts.positive).toBe(1);
    expect(counts.neutral).toBe(0);
  });
});
