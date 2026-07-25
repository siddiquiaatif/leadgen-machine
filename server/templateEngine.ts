/**
 * Email/message template engine.
 * Templates support variables: {{contact_name}}, {{company_name}}, {{product_name}},
 * {{value_prop}}, {{sender_name}}, {{pain_point}}
 */
import { and, eq, isNull } from "drizzle-orm";
import { emailTemplates, type EmailTemplate, type Lead, type Product } from "../drizzle/schema";
import { getDb } from "./db";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db;
}

export type TemplateKey = "initial_email" | "followup_day3" | "followup_day7";

export const TEMPLATE_VARIABLES = [
  "{{contact_name}}",
  "{{company_name}}",
  "{{product_name}}",
  "{{value_prop}}",
  "{{sender_name}}",
  "{{pain_point}}",
] as const;

export const DEFAULT_TEMPLATES: Record<TemplateKey, { name: string; subject: string; body: string }> = {
  initial_email: {
    name: "Initial Outreach Email",
    subject: "Quick idea for {{company_name}}",
    body: `Hi {{contact_name}},

I came across {{company_name}} and noticed {{pain_point}}.

{{product_name}} helps companies like yours: {{value_prop}}

Would you be open to a quick 15-minute call this week to see if it's a fit?

Best regards,
{{sender_name}}`,
  },
  followup_day3: {
    name: "Day 3 Follow-Up",
    subject: "Re: Quick idea for {{company_name}}",
    body: `Hi {{contact_name}},

Just floating this back to the top of your inbox. Many teams like {{company_name}} deal with {{pain_point}} — and that's exactly what {{product_name}} solves.

Happy to share a quick example of how it works. Would a short call this week suit you?

Best,
{{sender_name}}`,
  },
  followup_day7: {
    name: "Day 7 Final Follow-Up",
    subject: "Last note — {{product_name}} for {{company_name}}",
    body: `Hi {{contact_name}},

I'll keep this short — if reducing the impact of {{pain_point}} is on your radar this quarter, I'd love to show you what {{product_name}} can do: {{value_prop}}

If now isn't the right time, no problem at all. Just reply "later" and I'll check back in a few months.

Thanks,
{{sender_name}}`,
  },
};

export function renderTemplate(
  tpl: { subject?: string | null; body: string },
  vars: { contactName?: string | null; companyName?: string | null; productName?: string | null; valueProp?: string | null; senderName?: string | null; painPoint?: string | null },
): { subject: string; body: string } {
  const map: Record<string, string> = {
    contact_name: vars.contactName?.trim() || "there",
    company_name: vars.companyName?.trim() || "your company",
    product_name: vars.productName?.trim() || "our product",
    value_prop: vars.valueProp?.trim() || "saving time and reducing operational costs",
    sender_name: vars.senderName?.trim() || "The Team",
    pain_point: vars.painPoint?.trim() || "the day-to-day operational challenges in your industry",
  };
  const render = (s: string) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, key) => (key in map ? map[key] : m));
  return { subject: render(tpl.subject ?? ""), body: render(tpl.body) };
}

/**
 * Get the effective template for a key.
 * Resolution order: product-specific override → account-level custom → built-in default.
 */
export async function getTemplateForUser(
  userId: number,
  key: TemplateKey,
  productId?: number | null,
): Promise<{ subject: string; body: string; isCustomized: boolean; level: "product" | "account" | "builtin" }> {
  const db = await requireDb();
  if (productId != null) {
    const productRows = await db
      .select()
      .from(emailTemplates)
      .where(and(eq(emailTemplates.userId, userId), eq(emailTemplates.templateKey, key), eq(emailTemplates.productId, productId)))
      .limit(1);
    const p: EmailTemplate | undefined = productRows[0];
    if (p) return { subject: p.subject ?? "", body: p.body, isCustomized: true, level: "product" };
  }
  const accountRows = await db
    .select()
    .from(emailTemplates)
    .where(and(eq(emailTemplates.userId, userId), eq(emailTemplates.templateKey, key), isNull(emailTemplates.productId)))
    .limit(1);
  const row: EmailTemplate | undefined = accountRows[0];
  if (row) return { subject: row.subject ?? "", body: row.body, isCustomized: row.isCustomized === 1, level: "account" };
  const d = DEFAULT_TEMPLATES[key];
  return { subject: d.subject, body: d.body, isCustomized: false, level: "builtin" };
}

/**
 * List all three templates for a user at a given scope.
 * When productId is set, each entry reports its effective source level so the UI
 * can show whether the copy is product-specific, inherited from the account, or built-in.
 */
export async function listTemplatesForUser(userId: number, productId?: number | null) {
  const db = await requireDb();
  const rows = await db.select().from(emailTemplates).where(eq(emailTemplates.userId, userId));
  const accountByKey = new Map(rows.filter(r => r.productId == null).map(r => [r.templateKey, r]));
  const productByKey = new Map(
    productId != null ? rows.filter(r => r.productId === productId).map(r => [r.templateKey, r]) : [],
  );
  return (Object.keys(DEFAULT_TEMPLATES) as TemplateKey[]).map(key => {
    const productRow = productId != null ? productByKey.get(key) : undefined;
    const accountRow = accountByKey.get(key);
    const row = productRow ?? accountRow;
    const d = DEFAULT_TEMPLATES[key];
    const level: "product" | "account" | "builtin" = productRow ? "product" : accountRow ? "account" : "builtin";
    return {
      templateKey: key,
      name: row?.name ?? d.name,
      subject: row?.subject ?? d.subject,
      body: row?.body ?? d.body,
      isCustomized: productId != null ? !!productRow : accountRow ? accountRow.isCustomized === 1 : false,
      level,
      updatedAt: row?.updatedAt ?? null,
    };
  });
}

/** Upsert a user's template customization at account (productId null) or product scope. */
export async function saveTemplateForUser(
  userId: number,
  key: TemplateKey,
  data: { name?: string; subject?: string; body: string },
  productId?: number | null,
) {
  const db = await requireDb();
  const scope = productId != null ? eq(emailTemplates.productId, productId) : isNull(emailTemplates.productId);
  const existing = await db
    .select()
    .from(emailTemplates)
    .where(and(eq(emailTemplates.userId, userId), eq(emailTemplates.templateKey, key), scope))
    .limit(1);
  if (existing[0]) {
    await db
      .update(emailTemplates)
      .set({ name: data.name ?? existing[0].name, subject: data.subject ?? existing[0].subject, body: data.body, isCustomized: 1 })
      .where(eq(emailTemplates.id, existing[0].id));
  } else {
    await db.insert(emailTemplates).values({
      userId,
      productId: productId ?? null,
      templateKey: key,
      name: data.name ?? DEFAULT_TEMPLATES[key].name,
      subject: data.subject ?? DEFAULT_TEMPLATES[key].subject,
      body: data.body,
      isCustomized: 1,
    });
  }
}

/** Delete customization at the given scope → reverts to the next level down. */
export async function resetTemplateForUser(userId: number, key: TemplateKey, productId?: number | null) {
  const db = await requireDb();
  const scope = productId != null ? eq(emailTemplates.productId, productId) : isNull(emailTemplates.productId);
  await db.delete(emailTemplates).where(and(eq(emailTemplates.userId, userId), eq(emailTemplates.templateKey, key), scope));
}

/** Build render variables from a lead + product pair. */
export function varsFromLead(lead: Lead, product: Product | undefined, senderName?: string | null) {
  const firstPain = (lead.painPoints ?? "").split(/\n|;|\./).map(s => s.trim()).filter(Boolean)[0];
  return {
    contactName: lead.contactName || (lead.jobTitle ? `${lead.jobTitle}` : null),
    companyName: lead.companyName,
    productName: product?.name ?? null,
    valueProp: product?.valueProposition ?? null,
    senderName: senderName ?? null,
    painPoint: firstPain ?? null,
  };
}
