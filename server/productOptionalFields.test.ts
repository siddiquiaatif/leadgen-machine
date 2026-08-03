import { describe, expect, it, vi } from "vitest";

/**
 * Feature 23: Optional product basics — only Name is required.
 * Verifies products.create accepts a name-only payload and passes
 * undefined optional fields through to db.createProduct.
 */

// Declared with the argument it actually receives. Previously `vi.fn(async () => 42)`
// typed the recorded call tuple as `[]`, so `mock.calls[0][0]` was a type-level
// fiction that only worked because specs were excluded from typecheck.
const createProductMock = vi.fn(async (_input: Record<string, unknown>) => 42);
const logActivityMock = vi.fn(async () => undefined);

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return {
    ...actual,
    createProduct: createProductMock,
    logActivity: logActivityMock,
  };
});

async function makeCaller() {
  const { leadgenRouter } = await import("./leadgenRouter");
  return leadgenRouter.createCaller({
    user: { id: 7, name: "Owner", role: "user" },
  } as never);
}

describe("products.create with only a name", () => {
  it("creates a product when only name is provided", async () => {
    const caller = await makeCaller();
    const res = await caller.products.create({ name: "Grow Max India Pvt Ltd" });
    expect(res.id).toBe(42);
    expect(createProductMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Grow Max India Pvt Ltd", userId: 7 }),
    );
    const arg = createProductMock.mock.calls[0][0];
    expect(arg.description).toBeUndefined();
    expect(arg.valueProposition).toBeUndefined();
  });

  it("rejects an empty name", async () => {
    const caller = await makeCaller();
    await expect(caller.products.create({ name: "" })).rejects.toThrow();
  });
});

describe("template rendering with a name-only product", () => {
  it("renders default templates with fallbacks — no null/undefined text", async () => {
    const { DEFAULT_TEMPLATES, renderTemplate, varsFromLead } = await import("./templateEngine");
    const lead = {
      contactName: "Ravi",
      companyName: "Speedy Movers",
      jobTitle: null,
      painPoints: null,
    } as never;
    // Product created with only a name — description/valueProposition are null
    const product = { name: "Grow Max India Pvt Ltd", description: null, valueProposition: null } as never;
    const vars = varsFromLead(lead, product, "Aatif");
    for (const key of Object.keys(DEFAULT_TEMPLATES) as (keyof typeof DEFAULT_TEMPLATES)[]) {
      const out = renderTemplate(DEFAULT_TEMPLATES[key], vars);
      const full = `${out.subject}\n${out.body}`;
      expect(full).not.toMatch(/null|undefined|\{\{/);
      expect(full).toContain("Grow Max India Pvt Ltd");
    }
  });

  it("renders cleanly even with no product at all", async () => {
    const { DEFAULT_TEMPLATES, renderTemplate, varsFromLead } = await import("./templateEngine");
    const lead = { contactName: null, companyName: "Acme", jobTitle: null, painPoints: null } as never;
    const vars = varsFromLead(lead, undefined, null);
    const out = renderTemplate(DEFAULT_TEMPLATES.initial_email, vars);
    const full = `${out.subject}\n${out.body}`;
    expect(full).not.toMatch(/null|undefined|\{\{/);
  });
});
