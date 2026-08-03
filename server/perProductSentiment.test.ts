import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * Tests for Feature 21 (per-product templates) and Feature 22 (inbox sentiment filter).
 * templateEngine queries the DB via drizzle; we mock getDb with an in-memory row store
 * that understands the where-conditions used by getTemplateForUser/listTemplatesForUser.
 */

import type { InferSelectModel } from "drizzle-orm";
import { emailTemplates as emailTemplatesTable } from "../drizzle/schema";

type Row = {
  id: number;
  userId: number;
  productId: number | null;
  // Mirrors the schema enum instead of a loose `string`: the column is an enum, so
  // widening it here lets fixtures use keys the real table would reject.
  templateKey: InferSelectModel<typeof emailTemplatesTable>["templateKey"];
  subject: string | null;
  body: string;
  name: string | null;
  isCustomized: number;
  updatedAt: Date | null;
};

const rows: Row[] = [];
let nextId = 1;

function addRow(r: Omit<Row, "id" | "updatedAt" | "isCustomized" | "name"> & Partial<Pick<Row, "name" | "isCustomized">>) {
  rows.push({ id: nextId++, name: r.name ?? null, isCustomized: r.isCustomized ?? 1, updatedAt: new Date(), ...r });
}

/**
 * Minimal condition evaluator: drizzle `eq`/`isNull`/`and` produce objects; instead of
 * interpreting them we filter by capturing the query calls. Simpler approach: mock the
 * drizzle db with a fluent select().from().where().limit() that we resolve by inspecting
 * the SQL chunks of the condition. To stay robust, we serialize conditions via their
 * queryChunks and match against our known filters.
 */
import { and, eq, isNull, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { emailTemplates } from "../drizzle/schema";

const dialect = new MySqlDialect();
const serialize = (c: SQL) => {
  const q = dialect.sqlToQuery(c);
  return q.sql + "|" + JSON.stringify(q.params);
};

function matchesCondition(row: Row, cond: SQL | undefined): boolean {
  if (!cond) return true;
  // Rebuild candidate conditions and compare their serialized form.
  const candidates: Array<{ sql: string; ok: boolean }> = [];
  const target = serialize(cond);
  const combos: Array<[SQL, boolean]> = [];
  // All condition shapes used by templateEngine:
  const userEq = eq(emailTemplates.userId, row.userId);
  const keyEq = eq(emailTemplates.templateKey, row.templateKey);
  combos.push([userEq, true]);
  combos.push([and(userEq, keyEq, isNull(emailTemplates.productId))!, row.productId === null]);
  if (row.productId !== null) {
    combos.push([and(userEq, keyEq, eq(emailTemplates.productId, row.productId))!, true]);
  }
  for (const [c, ok] of combos) candidates.push({ sql: serialize(c), ok });
  const hit = candidates.find(c => c.sql === target);
  if (hit) return hit.ok;
  // Condition doesn't correspond to this row's identity (different user/key/product) → no match
  return false;
}

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  const fakeDb = {
    select: () => ({
      from: () => ({
        where: (cond: SQL | undefined) => {
          const filtered = rows.filter(r => matchesCondition(r, cond));
          const result = Object.assign(Promise.resolve(filtered), {
            limit: (n: number) => Promise.resolve(filtered.slice(0, n)),
          });
          return result;
        },
      }),
    }),
  };
  return { ...actual, getDb: vi.fn(async () => fakeDb) };
});

describe("per-product template resolution (getTemplateForUser)", () => {
  beforeEach(() => {
    rows.length = 0;
    nextId = 1;
  });

  it("falls back to built-in default when nothing is customized", async () => {
    const { getTemplateForUser, DEFAULT_TEMPLATES } = await import("./templateEngine");
    const tpl = await getTemplateForUser(1, "initial_email", 42);
    expect(tpl.isCustomized).toBe(false);
    expect(tpl.level).toBe("builtin");
    expect(tpl.body).toBe(DEFAULT_TEMPLATES.initial_email.body);
  });

  it("uses account-level template when no product override exists", async () => {
    addRow({ userId: 1, productId: null, templateKey: "initial_email", subject: "Acct subject", body: "Acct body" });
    const { getTemplateForUser } = await import("./templateEngine");
    const tpl = await getTemplateForUser(1, "initial_email", 42);
    expect(tpl.isCustomized).toBe(true);
    expect(tpl.level).toBe("account");
    expect(tpl.body).toBe("Acct body");
  });

  it("prefers product-specific override over account-level", async () => {
    addRow({ userId: 1, productId: null, templateKey: "initial_email", subject: "Acct", body: "Acct body" });
    addRow({ userId: 1, productId: 42, templateKey: "initial_email", subject: "Prod", body: "Prod body" });
    const { getTemplateForUser } = await import("./templateEngine");
    const tpl = await getTemplateForUser(1, "initial_email", 42);
    expect(tpl.level).toBe("product");
    expect(tpl.body).toBe("Prod body");
    const other = await getTemplateForUser(1, "initial_email", 7);
    expect(other.level).toBe("account");
    expect(other.body).toBe("Acct body");
  });

  it("ignores product templates when no productId is given (account scope)", async () => {
    addRow({ userId: 1, productId: 42, templateKey: "initial_email", subject: "Prod", body: "Prod body" });
    const { getTemplateForUser } = await import("./templateEngine");
    const tpl = await getTemplateForUser(1, "initial_email", null);
    expect(tpl.level).toBe("builtin");
  });
});

describe("listTemplatesForUser scope levels", () => {
  beforeEach(() => {
    rows.length = 0;
    nextId = 1;
  });

  it("reports product/account/builtin levels correctly at product scope", async () => {
    addRow({ userId: 1, productId: null, templateKey: "initial_email", subject: "Acct", body: "Acct body" });
    addRow({ userId: 1, productId: 42, templateKey: "followup_day3", subject: "Prod", body: "Prod body" });
    const { listTemplatesForUser } = await import("./templateEngine");
    const list = await listTemplatesForUser(1, 42);
    const byKey = Object.fromEntries(list.map(t => [t.templateKey, t]));
    expect(byKey.initial_email.level).toBe("account");
    expect(byKey.followup_day3.level).toBe("product");
    expect(byKey.followup_day3.body).toBe("Prod body");
    expect(byKey.followup_day7.level).toBe("builtin");
  });

  it("account scope ignores product overrides", async () => {
    addRow({ userId: 1, productId: 42, templateKey: "initial_email", subject: "Prod", body: "Prod body" });
    const { listTemplatesForUser } = await import("./templateEngine");
    const list = await listTemplatesForUser(1, null);
    const initial = list.find(t => t.templateKey === "initial_email")!;
    expect(initial.level).toBe("builtin");
    expect(initial.isCustomized).toBe(false);
  });
});
