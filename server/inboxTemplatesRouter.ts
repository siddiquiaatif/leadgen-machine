/**
 * Router extensions: Reply Inbox, Email Template Manager, Bulk lead actions.
 * Merged into leadgenRouter in leadgenRouter.ts.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { protectedProcedure, router } from "./_core/trpc";
import * as db from "./db";
import { getDb, logActivity } from "./db";
import { leads, products, replies } from "../drizzle/schema";
import { generateReplySuggestion } from "./aiEngine";
import {
  DEFAULT_TEMPLATES,
  TEMPLATE_VARIABLES,
  listTemplatesForUser,
  renderTemplate,
  resetTemplateForUser,
  saveTemplateForUser,
  varsFromLead,
  type TemplateKey,
} from "./templateEngine";

async function requireDb() {
  const d = await getDb();
  if (!d) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
  return d;
}

async function ownedLead(userId: number, leadId: number) {
  const lead = await db.getLead(leadId, userId);
  if (!lead) throw new TRPCError({ code: "NOT_FOUND", message: "Lead not found" });
  return lead;
}

const templateKeySchema = z.enum(["initial_email", "followup_day3", "followup_day7"]);

/* ---------------- Reply Inbox ---------------- */
export const inboxRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          status: z.enum(["open", "handled", "all"]).default("all"),
          sentiment: z.enum(["positive", "neutral", "negative", "objection", "all"]).default("all").optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const d = await requireDb();
      const status = input?.status ?? "all";
      const sentiment = input?.sentiment ?? "all";
      const conditions = [eq(replies.userId, ctx.user.id)];
      if (status !== "all") conditions.push(eq(replies.status, status));
      if (sentiment !== "all") conditions.push(eq(replies.sentiment, sentiment));
      const rows = await d
        .select({
          reply: replies,
          leadCompany: leads.companyName,
          leadContact: leads.contactName,
          leadScore: leads.scoreLabel,
          leadStage: leads.stage,
          productId: leads.productId,
        })
        .from(replies)
        .innerJoin(leads, eq(replies.leadId, leads.id))
        .where(and(...conditions))
        .orderBy(desc(replies.receivedAt));
      return rows;
    }),

  /** Counts of replies per sentiment (for filter badges), respecting the status filter */
  sentimentCounts: protectedProcedure
    .input(z.object({ status: z.enum(["open", "handled", "all"]).default("all") }).optional())
    .query(async ({ ctx, input }) => {
      const d = await requireDb();
      const status = input?.status ?? "all";
      const conditions = [eq(replies.userId, ctx.user.id)];
      if (status !== "all") conditions.push(eq(replies.status, status));
      const rows = await d
        .select({ sentiment: replies.sentiment })
        .from(replies)
        .where(and(...conditions));
      const counts: Record<string, number> = { all: rows.length, positive: 0, neutral: 0, negative: 0, objection: 0 };
      for (const r of rows) {
        if (r.sentiment && r.sentiment in counts) counts[r.sentiment]++;
      }
      return counts;
    }),

  /** Capture a lead's reply; generates the AI suggestion synchronously */
  capture: protectedProcedure
    .input(
      z.object({
        leadId: z.number(),
        channel: z.enum(["email", "linkedin", "sms", "phone", "other"]).default("email"),
        body: z.string().min(1).max(10000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const d = await requireDb();
      const lead = await ownedLead(ctx.user.id, input.leadId);

      const [ins] = await d.insert(replies).values({
        userId: ctx.user.id,
        leadId: lead.id,
        channel: input.channel,
        body: input.body,
        suggestionStatus: "generating",
      });
      const replyId = ins.insertId as number;

      await logActivity({
        userId: ctx.user.id,
        leadId: lead.id,
        type: "reply_received",
        detail: `Reply captured from ${lead.companyName} via ${input.channel}`,
      });

      let suggestion: { sentiment: "positive" | "neutral" | "negative" | "objection"; suggestedResponse: string } | null = null;
      try {
        const prodRows = await d.select().from(products).where(eq(products.id, lead.productId)).limit(1);
        const product = prodRows[0];
        if (!product) throw new Error("Product not found for lead");
        suggestion = await generateReplySuggestion(product, lead, input.body, input.channel);
        await d
          .update(replies)
          .set({ sentiment: suggestion.sentiment, aiSuggestion: suggestion.suggestedResponse, suggestionStatus: "ready" })
          .where(eq(replies.id, replyId));
      } catch {
        await d.update(replies).set({ suggestionStatus: "failed" }).where(eq(replies.id, replyId));
      }

      return { replyId, suggestion };
    }),

  regenerate: protectedProcedure
    .input(z.object({ replyId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const d = await requireDb();
      const rows = await d
        .select()
        .from(replies)
        .where(and(eq(replies.id, input.replyId), eq(replies.userId, ctx.user.id)))
        .limit(1);
      const reply = rows[0];
      if (!reply) throw new TRPCError({ code: "NOT_FOUND", message: "Reply not found" });
      const lead = await ownedLead(ctx.user.id, reply.leadId);
      const prodRows = await d.select().from(products).where(eq(products.id, lead.productId)).limit(1);
      if (!prodRows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Product not found" });
      await d.update(replies).set({ suggestionStatus: "generating" }).where(eq(replies.id, reply.id));
      try {
        const suggestion = await generateReplySuggestion(prodRows[0], lead, reply.body, reply.channel);
        await d
          .update(replies)
          .set({ sentiment: suggestion.sentiment, aiSuggestion: suggestion.suggestedResponse, suggestionStatus: "ready" })
          .where(eq(replies.id, reply.id));
        return { suggestion };
      } catch {
        await d.update(replies).set({ suggestionStatus: "failed" }).where(eq(replies.id, reply.id));
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "AI suggestion failed — try again" });
      }
    }),

  setStatus: protectedProcedure
    .input(z.object({ replyId: z.number(), status: z.enum(["open", "handled"]) }))
    .mutation(async ({ ctx, input }) => {
      const d = await requireDb();
      const rows = await d
        .select()
        .from(replies)
        .where(and(eq(replies.id, input.replyId), eq(replies.userId, ctx.user.id)))
        .limit(1);
      if (!rows[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Reply not found" });
      await d.update(replies).set({ status: input.status }).where(eq(replies.id, input.replyId));
      return { ok: true };
    }),

  openCount: protectedProcedure.query(async ({ ctx }) => {
    const d = await requireDb();
    const rows = await d
      .select({ id: replies.id })
      .from(replies)
      .where(and(eq(replies.userId, ctx.user.id), eq(replies.status, "open")));
    return { count: rows.length };
  }),
});

/* ---------------- Email Template Manager ---------------- */
export const templatesRouter = router({
  list: protectedProcedure
    .input(z.object({ productId: z.number().nullable().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const list = await listTemplatesForUser(ctx.user.id, input?.productId ?? null);
      return { templates: list, variables: [...TEMPLATE_VARIABLES] };
    }),

  save: protectedProcedure
    .input(
      z.object({
        templateKey: templateKeySchema,
        name: z.string().min(1).max(255).optional(),
        subject: z.string().max(500).optional(),
        body: z.string().min(1).max(10000),
        productId: z.number().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.productId != null) {
        const prod = await db.getProduct(input.productId, ctx.user.id);
        if (!prod) throw new TRPCError({ code: "NOT_FOUND", message: "Product not found" });
      }
      await saveTemplateForUser(ctx.user.id, input.templateKey as TemplateKey, {
        name: input.name,
        subject: input.subject,
        body: input.body,
      }, input.productId ?? null);
      await logActivity({
        userId: ctx.user.id,
        type: "template_updated",
        detail: `Template customized: ${input.templateKey}${input.productId != null ? ` (product #${input.productId})` : ""}`,
      });
      return { ok: true };
    }),

  reset: protectedProcedure
    .input(z.object({ templateKey: templateKeySchema, productId: z.number().nullable().optional() }))
    .mutation(async ({ ctx, input }) => {
      await resetTemplateForUser(ctx.user.id, input.templateKey as TemplateKey, input.productId ?? null);
      return { ok: true, default: DEFAULT_TEMPLATES[input.templateKey as TemplateKey] };
    }),

  /** Live preview rendered against a real lead (or sample values) */
  preview: protectedProcedure
    .input(
      z.object({
        subject: z.string().max(500).optional(),
        body: z.string().max(10000),
        leadId: z.number().optional(),
        productId: z.number().nullable().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      let vars: ReturnType<typeof varsFromLead> = {
        contactName: "Priya Sharma",
        companyName: "Acme Distributors",
        productName: "Your Product",
        valueProp: "faster deliveries at lower cost",
        senderName: ctx.user.name ?? "The Team",
        painPoint: "unreliable last-mile logistics",
      };
      // When previewing a product-scoped template, use that product's real name/value prop in sample vars.
      if (input.productId != null) {
        const prod = await db.getProduct(input.productId, ctx.user.id);
        if (prod) {
          vars.productName = prod.name;
          vars.valueProp = prod.valueProposition ?? vars.valueProp;
        }
      }
      if (input.leadId) {
        const lead = await db.getLead(input.leadId, ctx.user.id);
        if (lead) {
          const product = await db.getProduct(lead.productId, ctx.user.id);
          vars = varsFromLead(lead, product ?? undefined, ctx.user.name);
        }
      }
      return renderTemplate({ subject: input.subject, body: input.body }, vars);
    }),
});

/* ---------------- Bulk lead actions ---------------- */
export const bulkRouter = router({
  moveStage: protectedProcedure
    .input(
      z.object({
        leadIds: z.array(z.number()).min(1).max(100),
        stage: z.enum(["new", "researched", "outreach_sent", "follow_up", "meeting_booked", "closed"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const d = await requireDb();
      await d
        .update(leads)
        .set({ stage: input.stage })
        .where(and(eq(leads.userId, ctx.user.id), inArray(leads.id, input.leadIds)));
      await logActivity({ userId: ctx.user.id, type: "bulk_stage_moved", detail: `${input.leadIds.length} leads moved to stage ${input.stage}` });
      return { done: input.leadIds.length };
    }),

  remove: protectedProcedure
    .input(z.object({ leadIds: z.array(z.number()).min(1).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const d = await requireDb();
      await d.delete(leads).where(and(eq(leads.userId, ctx.user.id), inArray(leads.id, input.leadIds)));
      await logActivity({ userId: ctx.user.id, type: "bulk_deleted", detail: `${input.leadIds.length} leads deleted` });
      return { done: input.leadIds.length };
    }),
});
