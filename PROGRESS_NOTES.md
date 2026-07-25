# Leadline — internal progress notes (agent scratch, not user-facing)

## State as of frontend build complete
- Backend done: drizzle schema (products, leads, outreachMessages, sequenceSteps, activities),
  server/leadgenDb.ts helpers, server/leadgenRouter.ts (products/leads/research/outreach/sequences/meetings/analytics),
  server/leadgenAi.ts (LLM discovery/research/outreach/meeting via invokeLLM structured output),
  cron follow-up endpoint registered in server/_core/index.ts at POST /api/cron/followups (calls processDueFollowUps).
  Heartbeat SDK present. notifyOwner alerts on: hot lead found, lead reply, follow-ups sent.
- Frontend done: DashboardLayout (Leadline brand, 6 nav items, Swiss landing page for logged-out),
  ProductContext (active product persisted in localStorage), SwissBits shared components,
  pages: Home (dashboard), ProductsPage, LeadsPage (AI discover, CSV import, manual add, research-all),
  LeadDetailPage (research, outreach 3 channels w/ edit+sent+replied, day 1/3/7 sequence, meeting req+status, stage select, delete),
  PipelinePage (drag-drop kanban w/ optimistic update), AnalyticsPage (funnel, score/stage dist), ActivityPage.
- Screenshots verified: all 6 routes render, empty states correct, Swiss red/black/white style, mono labels.
- TypeScript: 0 errors.

## Key naming (do not drift)
- Router ns: trpc.leadgen.{products,leads,research,outreach,sequences,meetings,analytics}
- leads.list input { productId }, research.run { leadId }, research.runAll { productId } → { done, remaining }
- outreach.generate { leadId }; outreach list per lead: channels email/linkedin/sms; markSent/markReplied { id }
- sequences.start { leadId }; sequences.list { leadId }; markStepReplied { id }
- meetings.generateRequest { leadId }; meetings.setStatus { leadId, status }
- analytics.overview { productId? } → { totalLeads, scoreDist{hot,warm,cold,unscored}, stageDist, outreachSent, replies, meetingsBooked }
- analytics.activities → 30 recent, fields: id, type, detail, leadId, createdAt
- Lead fields: scoreLabel (hot|warm|cold|null), scoreValue, scoreReasoning, companyBackground, painPoints,
  icpRelevance, researchStatus (pending|researching|done|failed), stage, meetingStatus, meetingMessage, source
- Shared consts in shared/leadgen.ts. Styles: swiss-square, swiss-heading, swiss-rule, swiss-grid-bg, font-mono-label in index.css

## Remaining before delivery
1. Vitest for leadgen router (products CRUD, leads create/import, sequence stop-on-reply, analytics shape) — server/leadgen.test.ts
2. pnpm test run green
3. Update todo.md marks
4. Save checkpoint, deliver. User will then test with LoadGo as first product (product-agnostic per user request).
