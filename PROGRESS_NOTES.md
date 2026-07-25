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
1. DONE: 21 vitest passing (server/leadgen.test.ts + auth). Checkpoint 5890d58b saved.
2. DONE: E2E LoadGo run via scripts/e2e-loadgo.ts — all 12 steps pass. Product id 1 "LoadGo", 8 leads (5 AI, 1 manual id 6, 2 CSV), all researched HOT, outreach 3 channels, sequence Day1 sent/3/7 pending, meeting confirmed → stage meeting_booked, analytics/activity correct.
3. DONE: cron simulation scripts/e2e-cron.ts — backdated Day 3 step, processed, idempotent (0 due after).
4. Screenshot findings AFTER e2e run:
   - Dashboard/Products/Leads/Analytics render real LoadGo data correctly.
   - PIPELINE page still shows "CREATE A PRODUCT FIRST" — likely ProductContext activeProductId stale in that captured session (localStorage empty in screenshot browser)... but Dashboard shows LOADGO selector fine on `/`. Investigate: PipelinePage may read products differently or require activeProductId set. Check PipelinePage guard logic.
   - ACTIVITY page shows only skeletons — activities query may be stuck loading or erroring in screenshot; verify trpc analytics.activities call and loading condition in ActivityPage.
   - Lead detail /leads/6 shows skeletons — check route param parsing (wouter useParams) and query enabled flag.
5. After fixes: re-screenshot, update todo, checkpoint, deliver.
## Post-fix verification (07/25 08:05)
- Pipeline: renders LoadGo Kanban with real cards (7 researched, 1 meeting_booked). Fixed empty-state flash by adding productsLoading skeleton guard.
- Activity: renders all 24 entries. Minor cosmetic: long type badges (HOT_LEAD_ALERT, MEETING_CONFIRMED) overflow their box slightly — fix by truncating/shortening labels.
- Lead detail /leads/6: renders research, 3-channel outreach, Day 1/3/7 sequence, meeting request. Working.
## Feature 13: Google Places verified discovery (in progress, 07/25)
- User asked: (a) add Google Places-backed discovery for verified leads, (b) explain product-level geography setup afterwards.
- Maps proxy: use `makeRequest<T>(endpoint, params)` from `server/_core/map.ts`. No API key needed (auto-injected via BUILT_IN_FORGE env).
  - Text Search: endpoint `/maps/api/place/textsearch/json`, params { query }, returns PlacesSearchResult (results[].place_id, name, formatted_address, rating, user_ratings_total, business_status, types).
  - Place Details: endpoint `/maps/api/place/details/json`, params { place_id, fields: "name,formatted_address,formatted_phone_number,international_phone_number,website,rating,user_ratings_total" }, returns PlaceDetailsResult.
- Plan: new server module server/placesDiscovery.ts with `discoverVerifiedLeads(query, location, count)`:
  1. textsearch with `${query} in ${location}`
  2. for top N results (filter business_status OPERATIONAL), fetch details for phone+website
  3. dedupe by company name (case-insensitive) against existing leads for the product
  4. insert leads with source="places", website, phone, location=formatted_address (city part)
- Schema: leads.source enum currently includes? CHECK drizzle/schema.ts leadSourceEnum — need "places" value; if enum is mysql enum, add via ALTER. (leads table name: leads)
- UI: LeadsPage AI Discover modal → add mode toggle: "Verified (Google Places)" vs "AI Suggestions"; location text input for Places mode. Show source badge "VERIFIED" (or PLACES) in table.
- Also add jobTitle: leave contactName blank for Places leads (real businesses, no contact person) — research step can still run; outreach addresses company.
- Delivered site domain: leadgenai-mwv8hwrs.manus.space (already published earlier by user).
- Existing discover procedure: leadgen.leads.discover({productId, query, count}). Router file: server/leadgenRouter.ts; db helpers in server/db.ts (createLead, listLeads...). Activity types include leads_discovered; add "leads_verified" or reuse.
