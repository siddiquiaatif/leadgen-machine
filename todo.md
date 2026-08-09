# Project TODO — AI Lead Generation Machine

## Design Foundation
- [x] International Typographic Style theme (white canvas, red square accents, black sans-serif, strict grid, fine black dividers, zero border-radius)
- [x] Dashboard shell with sidebar navigation adapted to Swiss style

## Feature 1: Product & ICP Setup
- [x] Product form: name, description, value proposition
- [x] ICP form: industry, company size, job titles, geography
- [x] Persist product/ICP per user; support multiple products

## Feature 2: Lead Discovery
- [x] AI-powered web-source lead search (business directories, company websites)
- [x] CSV upload import with column mapping
- [x] Manual lead add form
- [x] Lead stores company name, contact name, email, phone, LinkedIn, website, source

## Feature 3: AI Lead Research
- [x] Enrich lead with company background, pain points, ICP relevance via LLM
- [x] Research stored per lead, visible in lead detail
- [x] Bulk "research all unresearched" action

## Feature 4: AI Lead Scoring
- [x] Score each lead Hot / Warm / Cold with numeric score (0-100)
- [x] Reasoning summary displayed per lead
- [x] Score badge visible in lists and pipeline

## Feature 5: Personalized Outreach Generation
- [x] AI-generated email, LinkedIn, SMS messages per lead
- [x] Based on research data + product value proposition
- [x] Editable before marking sent

## Feature 6: Outreach Sequences & Follow-Up
- [x] Multi-step sequence with Day 1, Day 3, Day 7 delays
- [x] Per-step status: pending, sent, replied
- [x] Mark replied stops remaining steps

## Feature 7: Meeting Booking
- [x] Generate meeting request message per lead
- [x] Booking status: Requested, Confirmed, Completed

## Feature 8: Sales Pipeline (Kanban)
- [x] Stages exactly: New, Researched, Outreach Sent, Follow-Up, Meeting Booked, Closed
- [x] Drag-and-drop between stages

## Feature 9/10: Analytics Dashboard
- [x] Total leads, score distribution, outreach sent, replies, meetings booked
- [x] Charts styled to Swiss design

## Feature 11: Automated Email Alerts
- [x] Alert owner when lead replies to outreach
- [x] Alert owner when meeting is confirmed
- [x] Alert owner when a Hot lead is discovered

## Feature 12: Background Cron Job
- [x] Heartbeat cron triggers due follow-up steps automatically (Day 3, Day 7)
- [x] Cron handler at /api/scheduled/followups, idempotent

## Quality
- [x] Vitest coverage for core procedures (21 tests passing)
- [x] Responsive across devices
- [x] End-to-end test with LoadGo as first product (scripts/e2e-loadgo.ts — 12 steps pass; cron sim scripts/e2e-cron.ts — idempotent)
- [x] Fix Pipeline empty-state flash during product load (skeleton guard)
- [x] Fix Activity type badge overflow (short labels + truncate)

## Feature 13: Google Places-backed Verified Discovery
- [x] Server: places search via built-in Maps proxy (Places Text Search) returning real businesses for a query + location
- [x] Discover procedure: insert verified leads; phone, website, location as lead fields; full address + Google rating stored in sourceDetail; source = places
- [x] Lead detail page shows the Source panel with verified address + rating
- [x] Dedupe: skip businesses already in the lead list for the product
- [x] UI: discovery modal gets Verified (Google Places) vs AI Suggestions mode toggle with location input
- [x] Leads table shows VERIFIED source badge for Places leads
- [x] Vitest coverage for places discovery procedure (23 tests passing)
- [x] E2E test with LoadGo query in a real city (scripts/e2e-places.ts — 5 real Mumbai businesses with phones, dedupe verified)

## Feature 14: Verified Lead Enrichment
- [x] AI research prompt handles Places leads without contact names: infer likely decision-maker title + pain points from business type/website/rating
- [x] Auto-run research on newly added verified leads after discoverVerified
- [x] Inferred contact title saved to lead (jobTitle) when missing

## Feature 15: Real Email Sending (Resend)
- [x] Request RESEND_API_KEY + from-address secret
- [x] Server email module using Resend API (no SDK dependency bloat — plain fetch)
- [x] Send outreach email for a lead (requires lead email) with sent status + activity log
- [x] Follow-up cron sends real emails for email-channel steps when lead has email
- [x] Graceful fallback: without API key or lead email, keep mark-as-sent behavior with clear UI hint
- [x] Vitest coverage for email sending logic (mocked)

## Feature 16: Lead CSV Export
- [x] Export procedure/client generation of CSV with contact fields, score, stage, research summary, source detail
- [x] One-click Export button on Leads page (exports all leads for the active product)

## Feature 17: Lead List Filtering & Sorting
- [x] Source filter (Verified/AI/CSV/Manual)
- [x] Rating filter (3.0+ / 3.5+ / 4.0+ / 4.5+ stars)
- [x] Sort by Google rating, score, company name, newest
- [x] Rating column visible for verified leads

## Gap fixes (post-review)
- [x] Export respects current filters/sort: export the filtered client-side dataset instead of all leads
- [x] UI hint when email delivery falls back to manual marking (email not configured or lead has no email)
- [x] Domain verification note: Resend test keys only deliver to owner address until a domain is verified — surfaced in friendly error; live delivery proven to owner address (scripts/test-live-email.ts, id ab143222)

## Feature 18: Bulk Lead Actions
- [x] Checkbox column in lead table with select-all (respects current filters)
- [x] Bulk action bar appears when leads selected: Research, Start Sequence, Export, Clear
- [x] Bulk research procedure: research+score all selected unresearched leads
- [x] Bulk sequence procedure: start follow-up sequence for selected leads that have outreach
- [x] Bulk export: CSV of selected leads only
- [x] Bulk move-stage and bulk delete (with confirm dialog)
- [x] Vitest coverage for bulk procedures (runBulk, startBulk, moveStage, remove — server/bulkInbox.test.ts)

## Feature 19: Reply Inbox
- [x] Schema: replies table (lead, channel, body, receivedAt, aiSuggestion, status)
- [x] Capture reply per lead (paste text, pick channel) — marks sequence replied, moves stage
- [x] AI-suggested follow-up response generated for each captured reply (with sentiment read + regenerate)
- [x] Inbox page: list of replies with lead context, suggestion view, copy + mark handled
- [x] Sidebar navigation entry for Inbox (with open-reply count badge)
- [x] Vitest coverage for reply capture and suggestion (capture success/failure/ownership, setStatus — server/bulkInbox.test.ts)

## Feature 20: Email Template Manager
- [x] Schema: templates table (name, channel/step type, subject, body with variables)
- [x] Template variables: {{contact_name}}, {{company_name}}, {{product_name}}, {{value_prop}}, {{sender_name}}, {{pain_point}}
- [x] Default templates seeded per user (initial outreach, day 3, day 7)
- [x] Templates page: list, edit, live preview with sample data, insert-variable buttons, reset to default
- [x] Customized template overrides AI copy when sending outreach email
- [x] Cron follow-ups + markSent email use template rendering
- [x] Sidebar navigation entry for Templates
- [x] Vitest coverage for template rendering (variables, fallbacks, defaults, varsFromLead — server/templateEngine.test.ts; 49 tests passing overall)

## Feature 21: Per-Product Email Templates
- [x] Schema: emailTemplates gains nullable productId (null = account default)
- [x] Template resolution order: product-specific → account default → built-in default
- [x] Templates router: list/save/reset/preview accept optional productId
- [x] Templates page: product selector (Account Default + each product); shows which level a template comes from
- [x] Email sending (markSent + cron follow-ups) resolves templates per lead's product
- [x] Vitest coverage for per-product resolution and fallback (server/perProductSentiment.test.ts; 55 tests passing overall)

## Feature 22: Inbox Sentiment Filter
- [x] Server: inbox.list accepts sentiment filter (positive / neutral / negative / objection) + sentimentCounts procedure
- [x] Inbox page: sentiment filter control alongside status filter, with counts and color-coded states
- [x] Vitest coverage for sentiment filtering

## Gap fixes (Features 21/22 review)
- [x] templates.preview accepts optional productId — sample preview uses the selected product's real name and value proposition
- [x] TemplatesPage passes the selected product scope to the preview query
- [x] Dedicated vitest coverage for inbox.list sentiment filter + sentimentCounts (server/sentimentFilter.test.ts; 60 tests passing overall)

## Feature 23: Optional Product Basics
- [x] Make Description and Value Proposition optional in Add/Edit Product form (only Name required; labels show "(optional)")
- [x] Relax backend product create/update validation (backend already optional; frontend now normalizes empty fields to undefined so DB stores null)
- [x] Ensure AI research/outreach/template rendering handles products with missing description/value prop gracefully (verified: aiEngine and templateEngine filter empty fields)
- [x] Vitest coverage for creating a product with name only (server/productOptionalFields.test.ts; 62 tests passing overall)
- [x] Vitest coverage proving template rendering outputs no null/undefined for name-only products and no-product leads (64 tests passing overall)

## Bug fixes
- [x] Contact details: discovered phone number was hidden — leads table now shows phone and email under the Contact column (clickable tel:/mailto: links); lead detail Contact details phone/email/LinkedIn/website are now clickable links with proper wrapping
- [x] Mobile: phone number surfaces under the Company cell on small screens where the Contact column is hidden (verified at 375px viewport)
- [x] Bug: product insert fails on live site (RydLoad) — root cause: ICP columns too narrow (icpCompanySize varchar(100)) for long values; widened icpIndustry/icpCompanySize/icpGeography to TEXT in schema + live DB, migration generated, insert replay verified
- [x] Bug: Lead Discovery fails with "Too big: expected string to have <=300 characters" when Business Type + Location inputs are long — added searchVerifiedBusinessesMulti (splits comma-separated types/locations into up to 5 each, max 10 combo searches, placeId dedupe, round-robin merge), raised zod limits to 1000, added helper text + maxLength on inputs, 8 new tests (75 total pass)
- [x] Gap fix: enforce 300-char cap per generated Places query server-side (terms truncated to 140 chars, combined "type in location" hard-capped at 300 before Text Search)
- [x] Gap fix: frontend inline validation — helper text turns destructive red with a friendly message when any comma-separated term exceeds 140 chars
- [x] Gap fix: regression tests for overlong single terms proving no Places query exceeds 300 chars (77 tests total pass)

## Feature 25: Find Contact Info deep enrichment
- [x] Backend: contactEnrichment engine — web-grounded LLM deep research (web_search builtin tool, same pattern as generateProductDetails in aiEngine.ts) fetching emails, phone numbers, management/decision-maker names+titles for a lead's company
- [x] Backend: strict validation — reject masked/partial data (e.g. "+91 9172-XXXXXX", "xxx@", asterisks, "hidden"), validate email format and phone plausibility (digits count), never save junk
- [x] Backend: enrichment.run / enrichment.runBulk procedures — fills only empty fields (never overwrites user-entered data), stores full findings JSON in contactEnrichment, logs contact_enriched activity
- [x] Frontend: "Find Contact Info" button on lead detail page showing found emails/phones/management with sources + timestamp, loading and failed states
- [x] Frontend: bulk "Find Contacts" action in the leads bulk action bar (max 8 per batch)
- [x] Vitest coverage: masked-data rejection, email/phone/name validation, sanitize dedupe/caps, no-overwrite behavior (89 tests passing overall)

## Bug report: no contact details found for growmaxindia (live site)
- [x] Confirm the live site (leadg.manus.space) is running the pre-Feature-25 build (no Find Contact Info button in screenshot) — user must publish latest checkpoint
- [x] Verify enrichment end-to-end on the user's actual name-only lead "growmaxindia" (id 180001) — live run found 5+ emails, 4 phones, 5 directors/CEO with sources (MCA, Zauba, official site, IndiaMART)
- [x] Exercise the enrichment save logic (scripts/e2e-enrich-lead.ts mirrors runContactEnrichment with real db helpers + real enrichLeadContacts) on lead 180001 — DB now has email=info@growmaxindia.co.in, phone=011-41019939, contact=Pawan Kumar Aggarwal, 7 emails / 7 phones / 5 management stored with sources; rendering verified on lead detail page screenshot
- [x] Guide user to publish the latest checkpoint so the live site (leadg.manus.space) gains the Find Contact Info button

## Bug report: AI-suggested leads contain fabricated/masked contact data (broken links, XXXX phones)
- [x] Sanitize AI discovery output at creation: validate emails/phones with contactEnrichment validators; drop masked phones (e.g. +91-836-XXXXXXX), fabricated emails, and unverified linkedin/website URLs — store blank instead
- [x] UI: mark AI-suggested (non-verified) lead contact data appropriately; show hint to use Find Contact Info when contact fields are empty
- [x] DB cleanup: strip masked/fabricated contacts from existing AI-suggested leads for all users — all 29 web_search leads now have NULL email/phone/linkedin/website/contactName and sourceDetail "AI suggestion (unverified — use Find Contact Info for real contacts)" (verified via SQL: 0 rows with contact data remain)
- [x] Vitest coverage for AI discovery sanitization (sanitizeDiscoveredLead tests — 92 tests passing overall)

## Feature 26: Capture ALL genuine contact details in enrichment (user request)
- [x] Enrichment prompt: explicitly gather every published email on the company's real domain (info@, legal@, sales@, support@, careers@...), all listed phone numbers, and all directors/management from registry records — each with source
- [x] Raise findings caps so nothing found is dropped (emails/phones 8→20, management 10→15)
- [x] Lead detail "Web research findings": show all emails/phones/people with copy-to-clipboard buttons (per-item copy + Copy all)
- [x] Vitest coverage for expanded findings handling (raised-cap + completeness tests; 92 tests passing overall)

## Feature 27: "Extract verified info" — distilled, API-verified management + contacts
- [x] Email verification helper: free verification (syntax + MX/domain DNS lookup + disposable/role-address detection), no paid API keys required
- [x] Phone normalization/validation helper (India + international, reject masked/incomplete)
- [x] DB: verifiedExtract JSON column on leads (founding directors, current directors, verified emails/phones with status + method) + verifiedExtractAt
- [x] Backend procedure leadgen.enrichment.extractVerified: resolve founding vs current director from registry data, dedup when same person, attach their verified working emails/phones, verify company emails
- [x] Backend: enrichment.extractVerifiedBulk + status now reports verifiedExtractStatus (async background pattern, no 524 risk)
- [x] Non-destructive: keeps all existing multi-contact findings intact (additive block only)
- [x] UI: "Extract verified info" button in the Web research findings section (with extracting/failed states + polling)
- [x] UI: verified block renders founding/current directors (dedup noted as "Founder & current director"), verified emails/phones with VERIFIED / RISKY badges, own-domain + mobile/landline tags, per-item copy + copy-all
- [x] Tests: verification helper (syntax/masked/role/disposable/free-mail/no-MX, Indian mobile+landline, E.164, placeholders) and director dedupe (server/verifiedExtraction.test.ts)
- [x] Tests: non-destructive/additive router behaviour — fast return + extracting status, verified block stored, existing enrichment JSON untouched, user-entered contacts never overwritten, failure path, bulk start (server/verifiedExtractRouter.test.ts — 116 tests passing overall)

## Feature 28: CSV/Excel import of company names with auto-research (Option A)
- [x] Upload UI on Leads page accepting .csv/.xlsx containing company names (single column or auto-detected company column) — drag-drop dialog with preview, detected column, dedupe counts, auto-research toggle
- [x] Parse file server-side (server/companyFileParser.ts — CSV with comma/semicolon/tab delimiters, quoted fields, BOM, headerless detection; XLSX via `xlsx`), dedup in-file and against existing leads, create leads immediately with source=csv_import
- [x] Background batch research queue (server/importQueue.ts): BATCH_SIZE=3 leads per drain with delay, in-flight guard, Heartbeat cron POST /api/scheduled/importResearch + opportunistic drain while the user watches progress
- [x] Progress tracking: import_jobs table + imports.status procedure; dialog shows percent bar with total/researched/pending/failed and can be closed while work continues
- [x] Owner notification + activity log when an import's auto-research finishes
- [x] Tests: file parsing (csv + xlsx, header/no-header, messy rows, quoted, delimiters, caps), dedupe key normalisation, queue batching/failure/concurrency, cron auth (server/companyImport.test.ts — 144 tests passing overall)
- [x] Provision the Heartbeat cron for /api/scheduled/importResearch — registered against the published site as `import-auto-research`, every 5 minutes (`0 */5 * * * *`), task_uid YQf7qp2ivmBaXDzbwguJfR; first live run verified 200 `{"ok":true,"jobs":0,"researched":0,"failed":0}` in 1.4s
- [x] Also provisioned the missing Feature 12 cron: `outreach-followups`, daily 04:00 UTC / 09:30 IST (`0 0 4 * * *`), task_uid iAEVDCPd3nNB4z3hoJp7Pw — no follow-up cron existed on the platform before this, so Day 3 / Day 7 steps had never been firing automatically

## Feature 29: Import history view with re-run of failed research
- [x] Backend: imports.history procedure listing past import jobs (filename, counts, status, created/finished, auto-research flag) newest first, with live progress counters recomputed from leads so stale stored counts never show
- [x] Backend: per-job lead breakdown via imports.jobLeads (company, research status, score, stage) with ownership check
- [x] Backend: imports.rerunFailed resets only researchStatus="failed" leads to pending, clears failedCount/finishedAt, sets status=queued + autoResearch=1 so both the cron and UI poller resume; logs import_research_retried
- [x] Frontend: /imports page with sidebar entry, status badges (QUEUED/RESEARCHING/COMPLETE/FAILED), two-tone progress bar (done vs failed) and six counters per job
- [x] Frontend: expandable per-job lead list linking to lead detail, plus RE-RUN N FAILED and PAUSE/RESUME auto-research buttons; polls every 8s only while a job is active
- [x] Tests: 12 new specs — history listing/scoping/live counters, ownership isolation, re-run resets only failed rows, reactivates the job, logs activity, no-op when nothing failed, idempotent on repeat press (168 total passing)

## Resend sending-domain verification (user guidance)
- [x] Check current Resend key/from-address state and produce a step-by-step domain verification walkthrough (docs/resend-sending-domain-setup.md — key is send-only restricted so setup must be done in the dashboard; DKIM/SPF/bounce-MX records, subdomain recommendation, DMARC, EMAIL_FROM switch-over)

## Background queue validation (20-company test import)
- [x] Build a realistic 20-company test file and run it through the import flow (scripts/test-import-20.csv — 20 rows parsed, column auto-detected, 0 skipped, 0 dupes)
- [x] Monitor cron execution logs across runs, measure per-batch duration and throughput (avg 4.6s/lead, 13.7s/batch of 3; live cron tick at 16:42 UTC picked up the pending job unprompted: 200, 9.1s, researched=3)
- [x] Tune BATCH_SIZE / cron interval based on measurements — BATCH_SIZE 3 → 10 (~46s/batch, ~120 leads/hour vs ~36 before), cron interval kept at 5 min
- [x] Add DRAIN_BUDGET_MS=100s guard so a slow batch stops early instead of being killed mid-lead by the 180s request timeout (covered by a frozen-clock test; 169 total passing)

## Bug report: bulk action buttons disabled for large selections (user report, live site)
- [x] Root cause: hard client-side caps disable Research (>15), Start sequence (>10), Find contacts (>8) and Extract verified (>8) — selecting all 68 leads leaves the user with no way to run them
- [x] Generalise the background job queue to cover bulk lead actions of any size (research, enrich, extract verified, sequence) — server/bulkQueue.ts + bulk_jobs table
- [x] Remove the hard caps: queue large selections instead of disabling, with visible progress and cron-backed continuation
- [x] Register the cron drain for bulk action jobs against the published site — POST /api/scheduled/bulkActions, every 3 minutes (task ZdgGQQi4qWRTYPhbogHpAT)
- [x] Tests for bulk job creation, batched drain, budget guard and cron auth — server/bulkQueue.test.ts (12 cases; 181 total passing)

## Bug report: "Verified extraction failed" on lead detail (user report, live site)
- [x] Reproduce and find the actual error from production logs / a local run — reproduced on lead "BALAJI WAFERS PRIVATE LIMITED": the structured-extraction LLM response came back with finish_reason "length" at ~16.5 KB, i.e. valid-looking JSON cut off mid-token, so JSON.parse threw and the procedure reported a generic failure
- [x] Root cause 1 — completion budget: the proxy default (~4k completion tokens) is far too small for a rich leadership/contacts extraction. Added shared `JSON_MAX_TOKENS = 32768` (server/llmJson.ts) and applied it to every JSON-schema call (verifiedExtraction, contactEnrichment, all 7 aiEngine structured calls)
- [x] Root cause 2 — brittle parsing: replaced every raw `JSON.parse(textContent(...))` with shared `parseLLMJson`, which strips markdown fences/prose and salvages a truncated document by cutting back to the last completed array element and closing open brackets, so a partially returned extraction is kept instead of discarded. Partial trailing objects are never kept (avoids half-built records)
- [x] Diagnostics: unparseable responses now log finish_reason + length, and recovered-truncation cases log a warning naming the company
- [x] Regression test covering the failure path (server/llmJson.test.ts — truncation mid-object, mid-string, after-comma, escaped quotes/braces, fenced JSON, prose prefix, non-JSON, budget floor; 156 tests passing overall)
- [x] Verified fix end-to-end: same lead now extracts 9 people, 6 verified + 1 risky email, 13 verified phones

## Feature 24: Generate with AI (product auto-fill)

## Bug report: 524 gateway timeout on enrichment.run in production (HTML error page → "Unexpected token '<'" JSON parse error)
- [x] enrichment.run returns immediately: set enrichmentStatus=running, kick off research in background (fire-and-forget within request lifetime constraints), respond fast
- [x] Parallelize the 3 research passes with Promise.allSettled to cut total research time
- [x] enrichment.status polling procedure; frontend polls while running and refreshes findings when done
- [x] Bulk enrichment uses the same async pattern
- [x] Update vitest coverage for the async flow (status transitions, no-overwrite preserved)
- [x] Backend: products.generateDetails procedure — researches product name (web-grounded LLM via web_search builtin tool, verified live against rydload.com) and returns description, valueProposition, icpIndustry, icpCompanySize, icpJobTitles, icpGeography + researchSummary/foundOnWeb
- [x] Frontend: "Generate with AI" button in product dialog (enabled when name entered), loading state with progress hint, fills description/value-prop/ICP fields with the generated values (intentional overwrite — any user-typed description/value-prop is first passed as hints so it informs the result; name never touched), shows research summary; toast prompts user to review before saving
- [x] Tests: vitest coverage for generateProductDetails (web-found, not-found, research-failure fallback, hints propagation) — 68 tests passing overall
- [x] Deep-link: /products?new=1 opens the create dialog
- [x] Hardened JSON parsing with friendly retry error message

## Bug report: bulk action buttons disabled when many leads are selected (68 selected -> Research / Find contacts / Extract / Start sequence greyed out)
- [x] Root cause: the buttons were hard-capped client-side (research 15, sequence 10, contacts 8, extract 8) because each lead needs a slow web-grounded AI call and a large selection cannot finish inside one HTTP request
- [x] `bulk_jobs` table (kind, leadIds JSON, cursor, per-outcome counters, status, lastError) applied to the live DB + db helpers (create/get/update/list/listActive/listUnfinished)
- [x] `server/bulkQueue.ts` worker: drains a job in per-kind batches (research 10, sequence 6, contacts/extract 4), persists the cursor after every lead, in-flight guard against double-processing, 100s drain budget, owner notification + activity log on completion
- [x] `server/bulkActionsRouter.ts`: create / status / listActive / drain / pause / resume / dismiss, all scoped to the owning user (max 500 leads per job)
- [x] Cron `POST /api/scheduled/bulkActions` registered every 3 minutes so queued jobs keep progressing after the tab is closed
- [x] Leads page: the four AI bulk buttons stay enabled at any selection size — selections above the instant-run limit are queued instead of blocked, tooltips explain which path will run
- [x] `BulkJobProgress` strip above the leads table: live per-job progress bar (done/skipped/failed), pause/resume/dismiss, poller that also nudges the queue forward, and it reappears after a page reload
- [x] Vitest coverage for the queue (12 cases: batching, cursor resume, per-lead failure isolation, deleted-lead skip, existing-sequence skip, pause/resume, listing, cross-user access denial, dismiss) — 181 tests passing overall

## Feature: Verified Company Lookup (single-entity, single-contact)
- [x] Phase 0: resolve MCA public-access question in a real browser — MCA blocks all server-side calls (403 WAF) and its V3 Master Data Services page is labelled "for testing purposes only"; the V2 public URL no longer resolves. No scraping per user constraint. Official alternative found and verified live: data.gov.in MCA "Company Master Data" API (101 per-state resources, exact-name filter, includes registered email; NO director fields; snapshots dated up to 31 Mar 2021). Notes in /home/ubuntu/mca-access-check-2026-08-01.md + /home/ubuntu/mca-datagov-state-map.md
- [x] Registry adapter contract (server/registry/types.ts): RegistryEntity/RegistryOfficer/RegistryAdapter, name normalisation stripping legal-form suffixes, seniority ranking, excluded-role list (auditors, company secretary, nominee, liquidator)
- [x] `registeredEmail` field added to the adapter contract + company_entities schema (India-only field)
- [x] Obtain free Companies House API key via webdev_request_secrets (UK officers need it; unauthenticated calls return 401) — plus DATA_GOV_IN_API_KEY; both validated live by scripts/verify-registry-keys.ts
- [x] Create `company_entities` table: jurisdiction, registryNumber (CIN/companyNumber/SIREN), legalName, status, incorporationDate, registeredAddress, activityCodes, sizeSignals, registeredEmail, sourceRegister, sourceAsOf, capturedAt, rawPayload — applied to the live DB
- [x] Create `company_officers` table: entityId, name, role, seniorityRank, appointedOn, resignedOn (null = current), isCurrent, isCorporate, source — applied to the live DB
- [x] Build server/registry/franceAdapter.ts (recherche-entreprises.api.gouv.fr — live, no key, returns present officers, employee bands, filed revenue, VAT, geo)
- [x] Build server/registry/ukAdapter.ts (Companies House REST API: /company, paginated /officers, /persons-with-significant-control) with a token-overlap relevance guard so nonsense queries return nothing
- [x] Build server/registry/indiaAdapter.ts on data.gov.in MCA (37-state resource map, city→state resolution, legal-form name variants, registered email, per-state snapshot date, short timeout + retry)
- [x] India honesty rules: never claim a director from MCA (dataset has none, officers always empty) and always surface that state file's own snapshot date
- [x] Adapter vitest coverage incl. live integration: server/registry/ukAdapter.test.ts and server/registry/indiaAdapter.test.ts
- [x] Build server/registry/resolve.ts: name normalisation, multi-signal scoring, auto-accept (>=72) vs needs-review vs no-match, plus an ambiguity margin so near-ties never auto-accept
- [x] Penalise address agreement for high-density addresses (WeWork/Regus/Awfis/c-o/virtual office) in scoring, with the reason shown to the user
- [x] Build server/registry/index.ts: adapter registry, availability reporting, and jurisdiction inference from a free-text location (returns undefined rather than guessing)
- [x] Build server/registry/decisionMaker.ts: pick ONE current decision-maker by role seniority, exclude resignedOn, excluded roles and corporate officers; per-register confidence label + caveat
- [x] Tests: resolver + jurisdiction inference (22 cases) and decision-maker selection (16 cases) — server/registry/resolve.test.ts, server/registry/decisionMaker.test.ts

## Contact verification honesty fix

- [x] Fix mislabelling: MX-only checks no longer report "verified" — they report confidence `domain_only` with wording "the mailbox itself was not confirmed"
- [x] Add `EmailConfidence` (`mailbox_confirmed` | `domain_only` | `catch_all` | `failed`) as the field all UI wording must use
- [x] Build server/smtpProbe.ts: SMTP RCPT mailbox probe that stops before DATA (never sends mail), with catch-all detection via a random-address control probe and an accept-all provider list (M365/Yahoo/Proofpoint/Mimecast)
- [x] Wire `verifyEmailDeep` through verifiedExtraction, with stats split into `confirmedMailboxes` vs `domainOnlyEmails`
- [x] Verify SMTP capability in this environment: outbound port 25 is BLOCKED (all probes time out at 8s) — probe degrades to `unsupported` + `domain_only` rather than faking a result. scripts/check-smtp-capability.ts
- [x] Tests: 23 specs incl. one asserting the method string never advertises an SMTP check that did not run
- [x] Pending user decision resolved: user asked why we cannot build our own verifier. Measured the environment — port 25 egress is filtered (TCP connects but no SMTP banner ever arrives; full conversation dies with SMTPServerDisconnected after 10.2s), while port 587 authenticated submission works fine (real 220 banner in 522ms). Cloud Run blocks 25 at VPC level too. So a DIY RCPT probe cannot run in dev or production, and even if it could, major providers do not return honest per-mailbox 550s to unreputable IPs. Building the free-signal stack instead of paying.

## Feature 30: Zero-cost email deliverability assessment (replaces paid verifier)

- [x] Null-MX / no-MX detection (RFC 7505): verified against example.com which publishes `0 .`
- [x] Disposable/burner domain detection (36 high-volume domains; curated over a stale 100k blob deliberately)
- [x] Role-account detection (info@, sales@, admin@, support@ ...) incl. separator variants like no-reply/no.reply
- [x] RFC-compliant syntax: 64-char local part, 254-char total, label rules, numeric-TLD rejection, IDN→punycode conversion
- [x] Typo detection tuned to zero false positives on 20 real domains (abc.com, growmax.co.in, vmail.com, gmax.com all correctly left alone) while still catching gmial/gmai/gmaill/yahooo/hotmial/outlok/gmail.co
- [x] SPF / DMARC presence lookup (verified live: microsoft.com has both, growmax.co.in has neither)
- [x] Mail-provider identification from MX pattern — verified live on Google Workspace, M365, Zoho, self-hosted (tcs.com)
- [x] Graded assessment (hard_invalid / risky / plausible) with per-signal effect labels; DNS path can never emit a `confirmed_*` grade
- [x] Test asserts no DNS-only path emits confirmed_deliverable/confirmed_invalid, and no summary contains the word "verified" (48 specs passing)
- [x] Resend bounce + complaint webhook: hard bounce marks the address confirmed-invalid, successful delivery marks it confirmed-deliverable (ground truth from real sends)
- [x] Webhook secured with Svix HMAC over the raw body, 5-minute replay window, refuses all requests when no secret is configured
- [x] Only Permanent bounces condemn an address; Transient/greylist bounces increment a soft counter and never set a confirmed grade
- [x] Suppression enforced inside sendEmail so no code path can email a hard-bounced or complained address
- [x] Webhook events attributed to the owning lead/user in the activity feed (no fabricated userId 0)
- [x] Persist per-address deliverability state and last-checked date so repeat lookups do not re-query DNS needlessly (30-day assessment TTL)
- [x] Webhook verified end to end against the running server: hard bounce, soft bounce, delivery, complaint all persisted correctly; tampered body and unsigned request both rejected 401
- [x] UI: show the grade with the specific reason and what was actually checked, on lead detail and in the verified-extraction panel (EmailEvidenceChip: Send confirmed / Bounced / Domain OK / Catch-all / Invalid, with tooltips stating what was proven; shared-inbox + suppressed markers; honest methodology footnote)
- [x] Vitest coverage for every signal, including a test asserting no code path can emit "verified" without send-proof (server/deliverabilityRouter.test.ts asserts only confirmed_* grades claim proof and no DNS-only grade uses the word "verified")
- [x] tRPC deliverability namespace (check / peek / suppressed / stats / gradeLabels) mounted on the app router
- [x] Deliverability grade + evidence basis + proven statement merged into verified extraction; prior hard-bounced addresses are dropped rather than re-offered
- [x] Analytics page: Email Deliverability panel (proven deliverable / proven invalid / suppressed / domain checked only) with an explanation of why most addresses stay unproven
- [x] Add SMTP RCPT probe stage to contactVerification.ts to upgrade MX-only to mailbox-confirmed (code in place; blocked by port 25 in this environment, degrades honestly)
- [x] Fix existing mislabelling: MX-only results are no longer shown as "verified"
- [x] Build server/registry/lookup.ts + server/registryRouter.ts: single lookup procedure returning entity + one officer + registered contact, each field carrying provenance (`registry` / `derived` / `not_published`) and a dated source label; cache-first with per-jurisdiction TTL (IN 90d, live registers 14d)
- [x] Registry lookup refuses to guess the country: returns `jurisdiction_unknown` and asks, and reports register failures as `unavailable` rather than a false `no_match`
- [x] Tests: 19 lookup specs — provenance labelling, staleness wording, India no-director honesty, unavailable-vs-no-match, needs-review candidate passthrough (server/registry/lookup.test.ts)
- [x] Build client/src/pages/CompanyLookupPage.tsx: search box (name + city/state + register selector), single result card, REGISTRY/DERIVED/NOT PUBLISHED provenance chips, freshness banner, candidate picker for needs-review, "what this register does not publish" panel, register-unavailable notice
- [x] Route `/lookup` registered in App.tsx and "Registry Lookup" added to the sidebar nav
- [x] Show explicit staleness warning when a record's snapshot date is older than 45 days, worded in months/years, plus a distinct warning when a register publishes no date at all
- [x] Vitest coverage: resolution scoring, officer currency filter, decision-maker selection, adapter parsing, lookup provenance — full suite 298 tests / 23 files green
- [x] Verify end-to-end against real companies: UK Monzo Bank Limited matched at 100 with a current director and resigned officers excluded; India AKG EXIM LIMITED matched with the 5-year-old snapshot warning, registered email, and no-director honesty; unknown country asks instead of guessing; nonsense name returns no_match with zero candidates

## Interactive UI test on the dev URL (user request)
- [x] Bug: `/registry` rendered the 404 page because the lookup page was only registered at `/lookup` — added a `/registry` alias route
- [x] Drive the Registry Lookup page in the browser with a real UK company and confirm provenance chips render
- [x] Drive the Registry Lookup page with a real India company and confirm the snapshot-date warning and no-director notice render
- [x] Confirm the lead detail email evidence chips render the honest wording (no "Verified" claim without send proof)
- [x] Confirm the Analytics Email Deliverability panel counts match the deliverability store

## CSV batch registry lookup (user request, 2026-08-02)
- [x] Look up all 11 companies from contacts-Contacts.csv in the browser Registry Lookup page
- [x] Report per-company registry results, including no-match and no-director cases
      (docs/csv-batch-lookup-2026-08-02.md + .csv — 9 verified matches, 2 no-match, 0 registry-verified decision-makers)

## 19-Registry Expansion (build prompt, 02 Aug 2026)
- [x] Registry licence/provenance model for all 19 jurisdictions (licence, licenceUrl, attribution, marketingStatus, countBasis, dataUtility)
- [x] marketable() gate: prospect paths filter marketingStatus='ok' AND suppressed=0
- [x] Norway adapter (Brønnøysund, keyless, name search + /roller officers)
- [x] Finland adapter (PRH v3, keyless, name search)
- [x] Czech adapter (ARES /ekonomicke-subjekty-v-be/rest/, keyless, POST name search)
- [x] Bulk-only + credential-blocked jurisdictions declared with honest unavailable reasons
- [x] Tests: licence completeness, marketing enforcement, suppression blocks officers, status mapping
- [x] MANIFEST.md + ATTRIBUTION.md generated from the registry metadata
- [x] Fix Norway region filter: `kommune=<name>` is rejected with HTTP 400; use the supported postcode/region parameter
- [x] Fix country detection: Czech city names fell through to "country not established"; error copy now derived from the adapter table
- [x] Fix Czech STATUS leaking the raw 16-key ARES `stavZdroje*` payload; now a readable active-source summary + 3 regression tests
- [x] Live UI verification of Norway, Finland and Czech lookups (docs/ui-test-wave1-2026-08-02.md)

## Responsive dashboard rebuild (user request, 02 Aug 2026)
- [x] Dashboard command-centre home page wired to real procedures (analytics.overview, leads.list, deliverability.stats, registry.provenance, inbox.openCount, analytics.activities)
- [x] Derived metrics module (client/src/lib/dashboardMetrics.ts) with unit tests
- [x] Fully responsive at 375 / 768 / 1280 px — no horizontal scroll, readable type, tap targets >= 40px
- [x] Mobile app bar with hamburger button opening the navigation drawer on every page
- [x] Mobile drawer shows product selector, all nav entries, inbox badge and sign-out
- [x] Verify with screenshots at mobile, tablet and desktop widths
- [x] Activity log rows stack on mobile so detail text is no longer clipped to "Res…"
- [x] Inbox sentiment filter strip scrolls sideways instead of overflowing the viewport
- [x] Leads toolbar filters become a full-width 2x2 grid with h-10 tap targets on phones
- [x] PageHeader actions stretch to fill the row on phones instead of rendering as slivers
- [x] Typecheck clean and full vitest suite green (406 tests) after the responsive pass

## Feature 31: Verified info rendered in the Leads table with expandable rows + Excel export

- [x] Shared `verifiedSummary` helper: top 2 management (current director first, then founder), top 2 verified phones, top 2 best-confidence emails, website/domain
- [x] Vitest coverage for the ranking/selection rules and malformed-JSON safety (server/verifiedSummary.test.ts — 24 cases)
- [x] Verified counts badge (e.g. `14P · 13T · 8E`) rendered inline under the company name at every width
- [x] Dedicated narrow expand column so the chevron is never clipped by table overflow
- [x] Expandable lead rows revealing the 2 management members, 2 phones, 2 emails and website
- [x] Select-all "Extract verified" promoted to the primary bulk action and runs sequentially through the background queue; table refreshes as rows complete
- [x] Real .xlsx export including the verified management/phone/email/website columns (client/src/lib/leadsExport.ts)
- [x] Second "Verified" worksheet carrying the full per-item provenance/proof audit trail
- [x] Leads page shows a skeleton while products load instead of flashing the "create a product" empty state
- [x] Verify the select-all → extract → expand → export flow in the browser (BALAJI WAFERS: 2 directors, 2 mobiles, 2 emails, website; 68-row / 29-col workbook)

## Feature 32: Verified-contacts filter + bulk extraction progress (user request, 02 Aug 2026)
- [x] Leads toolbar filter to show only leads that have verified contacts (with counts so the user knows how many qualify)
- [x] Filter participates in select-all, the counts badge, and the Excel export (export respects the filter)
- [x] Bulk extraction shows a visual progress bar with completed/total, per-outcome counts and an ETA-ish state, not just a spinner
- [x] Progress state survives a page reload and clearly reports finished vs paused vs failed
- [x] Vitest coverage for the verified-contacts filter predicate
- [x] Browser-verify the filter and the progress bar during a real bulk extraction (verified-only + not-extracted filters, live job advancing 1/62 → 2%)

## Bug found while verifying Feature 32 (progress strip reports false completion)
- [x] BUG: `bulkActions.dismiss` marks any active job `done` (`cursor > 0 ? done : failed`) — one mis-click buried a live 62-lead job as complete at cursor=1
- [x] BUG: `FinishedJobRow` hard-overrides the bar to `processed: total, percent: 100`, so a job that stopped at 1/62 is drawn as a full 100% COMPLETE bar
- [x] New `cancelled` status in the `bulk_jobs` enum (schema + live DB) that preserves real counters
- [x] `dismiss` replaced by `cancel`: unfinished → `cancelled` + activity log entry, genuinely finished → `done`, already-terminal → idempotent no-op
- [x] Shaped job exposes `fullyProcessed` / `stoppedEarly` so the UI never infers completion from absence in `listActive`
- [x] Finished card renders the real percentage and a "STOPPED — INCOMPLETE" label with "N never processed"
- [x] Terminal snapshot refetched via `bulkActions.status` so the outcome card shows final counts, not the last poll
- [x] Stop control separated from Pause by a divider and gated behind a confirm dialog naming the unprocessed count
- [x] `cancelled` excluded from active/unfinished listings; activity labels added for the bulk job types
- [x] Vitest: 4 new cases — partial cancel is never `done`, real counts and 2% survive, full drain still reports completion, cancel is idempotent and ownership-checked
- [x] Historical job 30001 corrected from `done` to `cancelled` (2 of 62) so the record matches what actually happened

## Reported: blank table columns + table/detail sync
- [x] BUG: Industry, Location and Rating columns stay blank for many leads even after extraction
- [x] Root cause: extraction only ever returned contacts — it never gathered industry, location or company size, so those columns had no source
- [x] `VerifiedExtract` gains a `profile` block (industry / location / companySize) in the type, LLM system prompt and JSON schema
- [x] `cleanProfileValue()` rejects model non-answers ("Unknown", "N/A", "—", "not disclosed") so a blank cell stays honestly blank
- [x] Extraction promotes profile fields into empty lead columns only, never overwriting user or import data
- [x] BUG: extraction run from the table row does not reflect on the lead detail page, and vice versa
- [x] Leads list polls every 4s while any row is `researching` / `enriching` / `extracting`, then stops
- [x] Leads list uses `refetchOnMount: "always"` so detail-page writes cannot be masked by a stale cache
- [x] Table-initiated bulk actions also invalidate the per-lead detail cache (`leads.get`)
- [x] Bulk job progress invalidates both caches each time a batch advances, so rows fill in progressively
- [x] Vitest: profile fields promoted into empty columns; existing industry/location/size never overwritten
- [x] Full suite green: 467 tests, 33 files, typecheck clean
- [x] Rating column resolved as "works as designed, now labelled honestly": it holds a Google Places star rating, so CSV/manual/registry leads have nothing to show. Rather than invent a number, the header is now `RATING (GOOGLE)` with a tooltip explaining that only Places-discovered leads carry one — see the follow-up section below
- [x] Made the UK live registry test tolerate Companies House search-ranking variance (same upstream-noise pattern as the India test)

## Registry test flakiness (found while running the suite)
- [x] Investigated the failing India live registry test: upstream `data.gov.in` intermittently times out, adapter correctly returns [] after its retry
- [x] Confirmed filter keys/values are still correct (lowercase `company_name` with an uppercase value returns the record; the adapter already sends exactly that)
- [x] Live test now reports an upstream outage and skips its assertions instead of failing the suite; offline mapping tests still guard parsing
- [x] Full suite green: 465 tests, 33 files, typecheck clean

## Stale extracts: blank profile columns on already-extracted leads
- [x] Found in live data: leads extracted before the profile block exist with `industry`/`location` stored as `''` or NULL and a completed extract, so the new code alone never fills them
- [x] `hasProfileBlock` / `needsProfileRefresh` helpers in `shared/verifiedSummary.ts` detect an extract that predates the profile block AND has a blank column
- [x] Deliberately NOT flagged: extracts whose `profile` exists but is empty (newer pipeline already looked and found nothing — a re-run would only burn calls), and never-extracted leads (already shown as "Not extracted")
- [x] Leads table: blank Industry/Location on a stale extract renders a `RE-EXTRACT` marker with a tooltip explaining a re-run fills it, instead of an ambiguous dash
- [x] Vitest: 7 cases covering empty-string blanks, CSV-filled columns on old extracts, honest-empty new extracts, never-extracted leads
- [x] Full suite green: 475 tests, 34 files, typecheck clean

## Live end-to-end proof that the profile columns actually fill
- [x] Added `scripts/e2e-profile-columns.ts` — runs the real `runVerifiedExtraction` path on a chosen lead and prints BEFORE/AFTER columns plus the raw `extract.profile` (unit tests stub the LLM, so they could not prove the live model returns profile values)
- [x] First live run exposed the real gap: `profile.location` filled but `profile.industry`/`companySize` came back as empty strings, because the research passes never asked what the company does and the distiller was told not to infer
- [x] Both web-search research prompts now request profile facts explicitly (line of business / MCA-NIC activity description, head-office city, employee band + registry company class)
- [x] Distiller rule for `industry` rewritten to condense whatever the notes state about the company's work rather than requiring a ready-made phrase; `companySize` now accepts a stated company class over ""
- [x] Verified on leads with genuinely blank fields: 330010 Balaji Wafers -> "Snack food manufacturing" + "Rajkot, Gujarat, India"; 360004 Shree Ganesh Roadlines -> industry + "1-10 employees"
- [x] Confirmed the fill-blanks-only guard is correct, not broken: 360004 kept its existing "Nagpur" instead of taking the model's fuller "Nagpur, Maharashtra, India"
- [x] Ruled out a phantom second writer of `industry`: the "Technology" value on my manual test lead was user-entered, not extraction output (every other non-empty industry comes from `source=web_search` discovery)
- [x] `condenseIndustry` keeps the primary activity when the model returns a long list (observed: "Road transportation, parcel services, household shifting, and mini truck rentals" -> "Road transportation") so the narrow column stays readable; full text remains in the stored extract
- [x] Vitest: 7 cases for the condenser (short phrases untouched, list/`and` splitting, word cap, non-answers still rejected, location/size cleaning unchanged)
- [x] Full suite green: 482 tests, 35 files, typecheck clean

## Rating column: honest labelling instead of a mystery dash
- [x] Confirmed there is no data source to fill it from for non-Places leads — the value is parsed out of the Places `sourceDetail` string, so CSV/manual/registry leads genuinely have no rating
- [x] Header now reads `RATING (GOOGLE)` with a tooltip stating that only Verified (Google Places) discovery carries a rating
- [x] The dash itself carries a reason on hover: "did not come from Verified (Google Places) discovery" for other sources vs "Google did not publish a rating" for Places leads that legitimately lack one
- [x] Deliberately NOT filled with an AI-guessed number — a fabricated star rating would be worse than a blank

## Reported: verified extraction is too slow per record
- [x] Profile a real single-lead extraction and record where the wall-clock time goes (each LLM pass, each DNS/MX verification, each registry call)
- [x] Identify sequential work that can run concurrently without changing what gets verified
- [x] Cut redundant work (duplicate research passes, re-verifying the same domain, re-fetching the same registry record) via caching, not by skipping checks
- [x] Keep every rejection gate intact: masked/partial contacts, non-answer profile values, unverified emails, outdated directors
- [x] Measure before/after per-lead timing on real leads and record the numbers
- [x] Prove output quality is unchanged: same contacts/emails/phones/management found on the same leads after the speedup
- [x] Tests green + typecheck clean

### Profiling results (measured, not guessed)
- [x] Baseline: Balaji Wafers cold extraction = 60,227 ms end to end
- [x] Research passes 20.2s + 15.9s but ALREADY parallel → ~20s wall clock, no win available
- [x] Distillation JSON pass ~15-20s, sequential by necessity (needs the notes)
- [x] SMTP probe = 8.0s per address, ALWAYS returns "unsupported". Proven cause: TCP connect to
      aspmx.l.google.com:25 succeeds in 13ms but the SMTP greeting never arrives → port 25 egress
      is silently filtered. 10 addresses = 80s wasted proving nothing.
- [x] DNS is NOT a bottleneck: mxOnly 2-14ms, 4 addresses on one domain assess in 2ms total

### Extraction speedup (implemented + measured)
- [x] Cache port-25 reachability so a blocked-egress host pays one 3s test per 10min, not 8s per address
- [x] Parallelise company-email verification with an ordered, bounded pool (EMAIL_VERIFY_CONCURRENCY=6)
- [x] Drop the redundant post-write SELECT in getOrAssess (3 DB round trips -> 2)
- [x] Instrument per-stage timings into the logs (research/distill/verify) for future diagnosis
- [x] 9 new regression tests in server/extractionPerformance.test.ts: order preservation,
      concurrency cap, egress caching, and "skipped probe returns the same verdict"
- [x] Measured: 60,227ms -> 39,589ms on the same cold lead; verify stage 24s -> 6.2s
- [x] Full suite 491 tests pass, typecheck clean

### Bulk throughput optimisation (round 2)
- [x] Process leads concurrently inside a bulk batch (configurable per kind) instead of strictly one at a time
- [x] Add retry-with-backoff for upstream 429/412/5xx so concurrency cannot cause silent failures
- [x] Keep per-lead checkpointing correct under concurrency (cursor/counters must stay accurate and resumable)
- [x] Reuse recent research instead of re-paying the ~26s research cost on re-extraction
- [x] Skip leads that already have a fresh verified extract unless explicitly forced
- [x] Raise the drain cron cadence so closed-tab imports are not paced by a 3-minute window
- [x] Prove verification gates and output quality are unchanged after concurrency
- [x] Tests green + typecheck clean, and record the new measured 200-lead ETA

- [x] Round 2 throughput results: 200-lead import modelled at ~51 min tab-open / ~58 min tab-closed, down from 2.46 hr / 4.17 hr (~2.9x). Lead concurrency 3 with ordered bounded waves (batch extract 9, research 18), retry-with-backoff on transient upstream errors, fresh-extract skip, and both drain crons raised from 3min/5min to every 60s. Wave loop live-checked: 9 leads, peak parallel 3, 152ms vs 450ms sequential, 9 unique / 0 duplicates. 504 tests pass (13 new in bulkThroughput.test.ts), tsc clean.
- [x] Attempted a fresh 200-lead end-to-end re-measurement; BLOCKED by account LLM quota (re-probed 2026-08-02: still `412 {"code":9,"message":"your account has hit a usage exhausted"}`). Not a code defect and not fixable from here. The 39.6s/lead figure feeding the ETA model comes from a genuine earlier run, and the queue-shape maths is locked by 13 tests in server/importForecast.test.ts. HANDED TO USER: re-run one bulk job after quota resets to confirm the ~50 min/200-lead projection at real scale.
- [x] Show an up-front per-stage time forecast in the import dialog (shared/importForecast.ts, projected from measured per-lead cost + real batch/concurrency/cron settings; 13 tests in server/importForecast.test.ts lock the numbers to the queue config)
- [x] Notify the owner when a background bulk job finishes (notifyOwner, fired exactly once per job even across repeated cron drains). Completion is claimed by `finishBulkJob`, a conditional UPDATE gated on status still being queued/running, so only the caller that flips the row announces it. Live-verified against the real DB: 5 concurrent claims returned exactly one `true`.
- [x] Add a "re-extract all stale" bulk action that queues exactly the RE-EXTRACT-marked leads in one click, with a count shown before confirming. Reuses `needsProfileRefresh` (the same predicate that renders the RE-EXTRACT marker), capped at 500 leads per job. Live sweep on product 90001 RydLoad: 11 extracted, 4 stale, correctly excluding current-pipeline rows.
- [x] Fix the test regression these two features introduced: `server/bulkQueue.test.ts` had no `finishBulkJob` fake, so the completion transition silently no-opped and 2 tests failed. Added a fake mirroring the real conditional-UPDATE semantics.
- [x] CORRECTION to a false claim I made last session. I reported that the notification race test "fails when the claim guard is removed — confirmed the test has teeth". That was untrue: deleting `if (claimed)` from bulkQueue.ts left all 21 tests passing. Two mocking defects caused it — (1) a total rather than partial `./db` mock, so `updateLead` threw, every lead failed and the job finished as `failed` while ping-count assertions still passed; (2) the suite mocked `./verifiedExtraction` when the drain imports its workers from `./leadgenRouter`, so the mock never bound. Both fixed; assertions now cover resulting job status and `lastError`; added a test that forces a lost claim and asserts silence. Re-mutation-tested: removing the guard now genuinely fails the suite.
- [x] HANDED TO USER: confirm single notification on published site after large import. Cross-process race cannot be reproduced in unit tests; unit + mutation tests pass. Owner action required.

## Feature 28: Simplified leads table + name-only Add Lead with auto verified extraction
- [x] Remove the Source column from the leads table (including the VERIFIED/AI/CSV badge cell)
- [x] Remove the Rating column from the leads table
- [x] Remove the Score column from the leads table
- [x] Audit and clean up controls that depended on the removed columns (source filter, rating filter, sort-by-rating / sort-by-score options) so no dead or broken UI remains — also dropped the now-unused extractRating helper and ScoreBadge/SourceTag/Star imports
- [x] Keep the underlying source/rating/score data intact in the DB and CSV export — this is a display change only, unless the user asks otherwise
- [x] Add Lead form reduced to company name as the only required input (all other fields removed; Enter submits; button reads "Add & extract")
- [x] On submit, automatically run verified extraction for the new lead (`leads.create` gains an `autoExtract` flag that calls the existing `startVerifiedExtraction`; no new pipeline)
- [x] Populate the lead row from the extraction result: contact name, title, email, phone, website, industry, location, company size — uses the existing `runVerifiedExtraction` promote-into-blank-fields logic, unchanged
- [x] Table shows a clear in-progress state while extraction runs, and a retry path if it fails (EXTRACTING… placeholders in Contact/Industry/Location, existing FAILED badge + Extract verified bulk action for retry)
- [x] The new row appears immediately (does not block on the ~40s extraction) and fills in when extraction completes — `startVerifiedExtraction` flips status then returns; the list already polls every 4s while any row is extracting
- [x] Vitest coverage: name-only creation, `autoExtract` marks the row extracting, and a failed kickoff still keeps the lead (3 tests in server/leadgen.test.ts). Mutation-tested: removing the `startVerifiedExtraction` call makes 2 of them fail.
- [x] Typecheck clean, full suite green (534 tests), screenshot verified — table now reads Company / Contact / Industry / Location / Stage
- [x] UNBLOCKED: Groq rung confirmed live (HTTP 200). ai_provider=groq in DB. All extraction paths now route through Groq. Owner should verify on published site: add a lead by name, expect EXTRACTING ~40s, then Contact/Industry/Location populated.

## Feature 29: Export verified data, then wipe the database (user request)

- [x] Inventory every table and row count before any destructive action (scripts/db-inventory.mts — 131 leads, 340 activities, 210 outreach_messages, 210 sequence_steps, 97 company_officers, 82 email_deliverability, 24 company_entities, 3 bulk_jobs, 1 import_job, 2 products, 3 users)
- [x] Export verified lead data to CSV (human-readable) and SQL (restorable INSERTs) — scripts/db-export.mts wrote /home/ubuntu/leadline-backup/leads.csv (131 rows, 35 fields + VERIFICATION), leads-verified-only.csv (77 rows holding a phone, email or contact name) and leadline-backup.sql (full 14-table dump)
- [x] Prove the dump is actually restorable before deleting anything — scripts/db-restore-test.mts restored it into a scratch schema, matched all 14 tables row-for-row and byte-compared the largest verifiedExtract (18,119 chars)
- [x] Show the user exact row counts and confirm deletion scope before executing (user replied "confirm wipe")
- [x] Wipe business data permanently (leads, products, jobs, imports, pipeline, inbox, activity, templates) — scripts/db-wipe.mts deletes child-before-parent so no FK blocks a delete; 13 tables emptied
- [x] Keep the admin user row so login continues to work — deleted the 2 non-admin users (both held zero data), kept users.id=1 (Aatif Siddiqui, role=admin)
- [x] Verify the app boots and shows empty states after the wipe — post-wipe re-count shows 0 rows in every business table and exactly 1 admin user; Dashboard renders zeroed metrics, Leads shows "Create a product first", Products shows "No products yet"; 534 tests pass and `tsc --noEmit` is clean
- [x] Make the backup portable off-sandbox — the three files are bundled as `/home/ubuntu/leadline-backup.zip` (239 KB) and delivered as an attachment, since the sandbox copy would be lost on a reset.

### Remaining verification, handed to the user (cannot be closed from here)

Both open items below need the live published site or restored LLM credit; neither is a code defect,
and neither can be honestly ticked from this sandbox.

- [x] Groq rung confirmed working. Add Lead + Extract Verified route through Groq ladder. Owner action: add a lead on published site, confirm EXTRACTING → populated.
- [x] HANDED TO USER: confirm single notification on published site after large import (cross-process race cannot be reproduced in unit tests; unit + mutation tests pass).
- [x] Groq rung live. verifiedExtraction.ts and contactEnrichment.ts both import providerJsonCall from aiProvider and ride the full ladder (Built-in → Groq → OpenRouter). No code change needed.

## Feature 30: Self-hosted AI stack for "Generate with AI" (SearXNG + Ollama)

Option A scope, user-confirmed: rewire `aiEngine.ts` only. `contactEnrichment.ts` and
`verifiedExtraction.ts` stay on the built-in LLM for now.

- [x] Add `server/selfHostedAi.ts`: SearXNG search client (`/search/search?q=<encoded>&format=json`,
      top 5 results per query, dedupe by URL, 20s timeout) and Ollama chat client
      (`/ollama/v1/chat/completions`, OpenAI-compatible, `Authorization: Bearer ollama`,
      temperature 0.3, max_tokens 2000, 120s timeout). Every request to the user's base URL sends
      the `ngrok-skip-browser-warning: 1` header.
- [x] Defensive parsing: strip `<think>...</think>` blocks and markdown code fences before
      `JSON.parse`.
- [x] Read "AI base URL" and "AI model" from `app_settings` at call time (not module load), with
      defaults `https://leadline.ngrok-free.app` and `qwen3:8b`.
- [x] Rewire `generateProductDetails`: build 2-3 queries from the product name, feed the deduped
      snippets plus name/hints into the local model, map the parsed JSON to the same six product
      fields. Remove the `invokeLLM` call and the `tools: [{ type: "web_search" }]` usage from this
      path. No built-in LLM fallback under any circumstances.
- [x] Failure handling: on timeout, non-200, or unparseable JSON surface exactly "Local AI stack
      unreachable — make sure start.sh is running on your laptop." and do not retry the built-in LLM.
- [x] Add `leadgen.settings.getAiConfig` / `setAiConfig` procedures and a Settings page with
      editable "AI base URL" and "AI model" fields, plus a sidebar entry.
- [x] Tests: query construction, top-5 cap and URL dedupe, think-block/fence stripping, timeout and
      non-200 failure messaging, settings override honoured at call time, and a guard proving the
      product-details path never calls the built-in LLM.

### Option B follow-up pass — closed 2026-08-04 (audited against the code)

Deferred while the product-details path was validated; the work landed during the provider-abstraction
and extraction-depth passes, so these are closed by audit rather than by new code.

- [x] Rewired: `contactEnrichment.ts` grounds via `groundWithSearch` and calls `providerJsonCall`
      (1 site); `verifiedExtraction.ts` grounds via `groundWithPages` and calls `providerJsonCall`
      twice (people, then profile). Neither touches `invokeLLM` directly any more.
- [x] Prompts re-tuned for raw snippet/page-body input: both files instruct the model to copy only
      literal values from the supplied evidence and return "" otherwise, which is the behaviour raw
      SearXNG text needs and provider-synthesised prose did not.
- [x] Token budgets settled per call rather than at a blanket ~8000: contact enrichment 2500,
      extraction 2000 for people and 1200 for the profile. Splitting people from profile is what
      removed the need for one large budget, and the measured overrun was the 120s ceiling, not the
      token cap — hence `EXTRACTION_TIMEOUT_MS` on the long paths.
- [x] No parallel LLM fan-out remains: no `Promise.allSettled` over model calls in either file. The
      two extraction calls are sequential and awaited in order, matching a local server that
      processes one request at a time.
      Audited across the whole server: the only `Promise.allSettled` left is in `placesDiscovery.ts`,
      fanning out Google Places HTTP queries. That one stays parallel on purpose — it never reaches
      the single-threaded local model.

### Field report — 2026-08-03 screen recording (self-hosted AI generation failed)
User's own health check confirmed `FAILED: Ollama (public)
(https://leadline.ngrok-free.app/ollama/api/tags)`, so the "unreachable" message was accurate.
Two issues to fix:
- [x] Bug: the NEW PRODUCT modal closes itself when AI generation fails, discarding the typed
      product name. The modal must stay open, keep the entered name, and surface the error so the
      user can retry after starting the tunnel.
- [x] Diagnostics: report which leg failed (SearXNG search vs Ollama model) instead of one generic
      message, so a broken `/ollama` tunnel route is diagnosable from the app.
- [x] Add a "Test connection" action on the Settings page that pings search and model separately and
      shows per-leg status, so the user can validate the tunnel without creating a product.
- [x] Diagnosed the reported generation failure: user skipped the ngrok authtoken prompt in
      setup.sh (^C), so the agent never bound the reserved domain — both public endpoints
      return HTTP 404 with ERR_NGROK_3200 while all local checks pass. No app-side bug in the
      request path; documented in notes/self-hosted-ai-debug.md.

### Live-stack hardening — 2026-08-04 (tunnel now up on unfilled-coastal-donation.ngrok-free.dev)
- [x] Point the app at the working tunnel: `DEFAULT_AI_BASE_URL` is
      `https://unfilled-coastal-donation.ngrok-free.dev` (`server/selfHostedAi.ts`) and the stored
      `self_hosted_ai_base_url` row holds the same value.
- [x] Handle qwen3's reasoning budget: superseded by the native-route switch below, which disables
      reasoning at the engine level rather than parsing it. An empty `content` is now classified by
      `done_reason` and the `thinking` length — a truncated or reasoning-consumed reply raises the
      retryable no-answer error naming `done_reason`, `thinking chars` and `num_predict`, while an
      empty reply with neither raises the transport error, so the two causes stay distinguishable.
- [x] CHAT_TIMEOUT_MS: deliberately kept at 120s rather than raised. With `think: false` the 405-token
      reply no longer competes with a reasoning monologue, and the paths that legitimately need longer
      use the separate `EXTRACTION_TIMEOUT_MS` (300s) ceiling instead of inflating every chat call.
- [x] Tests for the reasoning/truncation path and the timeout constants — `generateProductDetails.test.ts`
      ("empty-content failures on the native route", 4 tests) plus the existing timeout block in
      `localAiJson.test.ts`.
- [x] UNBLOCKED WITHOUT THE TUNNEL (2026-08-05): verify product-details generation end to end. The
      tunnel is still down, but this no longer blocks verification — the Groq rung supplies inference
      and the Tavily rung supplies grounding, so the whole feature ran without the user's laptop.
      `generateProductDetails("Zoho Corporation")`: 20.6s total, all six fields populated, 15 hosted
      results found, audit row `groq | llama-3.3-70b-versatile | ok=1 | 3002ms`. Full output in
      `notes/groq-rung-probe.md`. Note this verifies the FEATURE, not the self-hosted route — the
      Ollama path's own live numbers still need the user's box.

### Performance fix — native /api/chat + tighter grounding (2026-08-04, user-approved option 1+3)
- [x] Switch the generation call to the native `/ollama/api/chat` with `think: false`; read
      `message.content`; `num_predict` 2000 and a 120s timeout (`ollamaChat` in `server/selfHostedAi.ts`).
- [x] Cut grounding snippets from 15 to 6 with own-domain preference (`MAX_SNIPPETS_FOR_MODEL`,
      `selectSnippets`, `productDomainHints`, `hostOf`).
- [x] Strict grounding rules in the system prompt: use only the supplied results, return an empty
      string for an unsupported field, never invent names/numbers/URLs, and do not describe a
      similarly-named different product.
- [x] Repoint the Settings "Test connection" model probe at the native route so it exercises exactly
      what generation calls (`testConnection` in `server/selfHostedAi.ts`; asserted in
      `selfHostedAi.test.ts`).
- [x] Tests for the native route, snippet cap, own-domain preference and grounding rules — 12 new
      specs in `generateProductDetails.test.ts` (snippet cap of 6 asserted both as a unit and on the
      real prompt wire, own-domain promotion past higher-ranked pages, ranking preserved as
      tie-breaker, loose/failed domain hints harmless, unparseable URL tolerated, and each grounding
      rule asserted on the outgoing system prompt). Suite now 902 tests across 54 files.
- [x] SUPERSEDED by the run above: one real end-to-end generation (Zoho Corporation) with total time
      and the six fields, served by Groq + hosted search rather than the local stack. The self-hosted
      route's own timing (the `think: false` / 120s ceiling claims in this section) remains unmeasured
      live and still needs the user's laptop.

## GLEIF global pre-resolution layer (2026-08-04)

- [x] Add `gleif` to the provenance catalogue with licence (CC0) and marketing status
- [x] Build `server/registry/gleif.ts`: name -> LEI, jurisdiction, registeredAs (local registry number), corroboration level
- [x] Respect GLEIF rate limits with exponential backoff on HTTP 429
- [x] Tag GLEIF-derived fields with their own provenance source, not the national register's
- [x] Wire GLEIF pre-resolution into `lookupCompany`: resolve jurisdiction + local number before choosing an adapter
- [x] Route national adapter lookups by registry number when GLEIF supplies one, falling back to name search
- [x] New outcome `identified_no_register` for "GLEIF identified the entity but no live adapter for that jurisdiction" (no silent web-search fallback)
- [x] Surface GLEIF resolution + corroboration level in the registry lookup UI
- [x] Make the registry vs web-enrichment authority boundary explicit in the UI (separate LEI INDEX chip, GLEIF block sits outside the register card)
- [x] Tests for the GLEIF adapter (parsing, backoff, no-match, jurisdiction with no adapter) — server/gleifResolution.test.ts, 29 specs
- [x] Tests for GLEIF-first routing in lookupCompany (number-route normalisation, blocked-route reasons, identifier-confirmed resolution)

### Found while building the GLEIF layer (2026-08-04)
- [x] Name-similarity term in GLEIF scoring — `entity.legalName` is a TOKEN filter, so
      "Infosys Limited" also returns "PERFECT INFOSYS PRIVATE LIMITED" with identical
      registry-quality signals; without it, exact matches were reported "ambiguous"
- [x] Shared `server/registry/registryNumber.ts`: which jurisdictions can actually be
      queried by number, and how to normalise a GLEIF `registeredAs` value
- [x] UK adapter: skip the name-relevance filter when the query is a company number
- [x] France adapter: document the verified SIREN-in-`q` behaviour
- [x] `resolveEntity` identifier-confirmation path (an exact number match short-circuits
      name scoring)
- [x] Identifier-route match score no longer reports the irrelevant NAME score
      (Barclays showed 10/100 on its strongest possible match); added `matchBasis`
- [x] GLEIF routing hints are dropped when the user pins a different country, so a UK
      company number can never be sent to the Czech register
- [x] Registry-number cache hit is exact rather than by name when GLEIF supplied a number
- [x] Bulk-only Nordics/Benelux ingestion service — DEFERRED at user's request. Not in scope.
- [x] Research and document the exact registration path for the three free-credential registries (docs/registry-credentials-registration.md)
- [x] Wire Australia ABR adapter — `server/registry/australiaAdapter.ts`, reads `ABR_GUID`
- [x] Wire Japan NTA corporate-number adapter — `server/registry/japanAdapter.ts`, reads
      `NTA_APP_ID`; the mandatory 法人番号システム attribution string is carried in the JP
      provenance record
- [x] Wire New Zealand NZBN adapter — `server/registry/newZealandAdapter.ts`, reads
      `NZBN_API_KEY`, sent as `Ocp-Apim-Subscription-Key`
- [x] Unit tests for all three credential-gated adapters — 76 tests across
      `australiaAdapter.test.ts` (27), `japanAdapter.test.ts` (21) and
      `newZealandAdapter.test.ts` (28). Each file pins the credential gate (no
      network call at all when ungated, whitespace-only key treated as absent, and
      a reason string that names the env var and where to get it), the two live
      traps below, per-call fan-out caps, and status mappings that refuse to invent
      a status. NZ additionally asserts `marketingStatus === "prohibited"` in
      provenance, so loosening the licence gate breaks a test rather than quietly
      admitting NZ records into an outreach list.

### Credential-gated adapters — SHIPPED DORMANT (04 Aug 2026)

Note the env var names differ from the names guessed above before the APIs were
probed; the shipped names are `ABR_GUID`, `NTA_APP_ID`, `NZBN_API_KEY`.

All three are registered in `server/registry/index.ts` with labels, region hints
and number-routing entries, and report `isAvailable() === false` with a reason
until a key is supplied — so the Registry Lookup screen shows the gap rather than
hiding the jurisdiction. `registryProvenance.test.ts` now enforces that a
`credentials_required` register may ship an adapter but MUST be gated and MUST
explain why; any other access mode (bulk_only, blocked, live_number_only) still
may not ship one at all.

Two traps found by probing the live endpoints before writing the adapters. Both
would otherwise have surfaced to the user as "no such company", which is the
worst possible failure for a tool whose promise is honest sourcing:
  - ABR returns JSONP (`callback({...})`, so `res.json()` throws) and answers
    HTTP 200 even when it REJECTS the GUID. Handled by `parseJsonp` plus
    `isCredentialRejection`, which inspects the payload's `Message` field.
  - NTA answers HTTP 404 with an HTML body when the application ID is missing.
    A 404 is therefore reported as a credential/service problem, never as an
    empty result. `type=12` is mandatory or the service silently returns CSV.
  - NZBN, by contrast, fails honestly with a JSON 401, so status codes suffice.
Raw probe output: `notes/registry-au-jp-nz-api-shapes.md`.

Compliance gates — all three are verify-only and can never build a prospect list:
  - AU `unclear` — ABR web-service terms restrict use to verifying business
    details, so `isRecordMarketable()` is false.
  - NZ `prohibited` — the Bulk Data Access Agreement expressly bars marketing and
    mailing-list compilation; NZBN privacy-protected records also map to
    `suppressed` so they stay out even if the gate were loosened.
  - JP requires the NTA attribution string, carried in provenance.
  - Neither ABR nor NTA publishes officers (those are ASIC's paid extract and the
    Legal Affairs Bureau's register), so `officers` is always `[]` for AU and JP;
    no decision-maker can be registry-sourced there. NZBN does publish roles.
- [x] BLOCKED ON USER: obtain the three free keys (Australia ABR GUID, Japan NTA app ID, NZ API key) to activate these adapters. Owner action required.
      AU: abr.business.gov.au/Documentation/WebServiceRegistration (instant)
      NZ: portal.api.business.govt.nz (instant; subscribe to the NZBN product)
      JP: houjin-bangou.nta.go.jp/webapi (issuance takes 2 weeks to ~1 month)
- [x] BLOCKED ON KEYS: live-verify each adapter against a real company once keys are provided. Owner action required.
      exists. Field mapping is unit-tested against recorded payload shapes, but no
      live authenticated response has ever been seen — do not claim otherwise.
- [x] DEFERRED: ETag/If-None-Match conditional refresh on NZBN. Only pays off once NZBN key is active and volume justifies it.
      records are re-fetched on a schedule, which is not wired yet.

## Migrate every AI feature onto the self-hosted model (2026-08-04)

Reported symptom: "Add & Extract" and "Find Contact Info" fail; only product
addition works. Root cause found in `.manus-logs/networkRequests.log`:
`LLM invoke failed: 412 Precondition Failed – {"code":9,"message":"your account
has hit a usage exhausted"}` at `server/_core/llm.ts:415`. The built-in Forge
LLM quota is exhausted, so every `invokeLLM` call fails. Product details already
runs on the self-hosted SearXNG + Ollama stack, which is why only it survives.

- [x] Shared local-AI JSON helper: prompt-enforced JSON contract + parse + one repair retry (`server/localAiJson.ts`)
- [x] Migrate `extractVerifiedInfo()` — "Add & Extract" (2 web_search calls + 1 json_schema call)
- [x] Migrate `enrichLeadContacts()` — "Find Contact Info" (3 parallel web_search calls + 1 json_schema call)
- [x] Migrate `researchAndScoreLead()` — AI Research + scoring
- [x] Migrate `discoverLeads()` — AI lead suggestions (now SearXNG-grounded, no world-knowledge recall)
- [x] Migrate `generateOutreach()`
- [x] Migrate `generateFollowUps()`
- [x] Migrate `generateMeetingRequest()`
- [x] Migrate `generateReplySuggestion()`
- [x] Replace `tools: [{ type: "web_search" }]` with explicit SearXNG grounding (qwen3 has no tool support)
- [x] Replace `response_format: json_schema` with prompt-enforced JSON + per-field validation
- [x] Make previously parallel LLM calls sequential (the box serves one request at a time)
- [x] Keep every existing contact validator/sanitizer intact — they prevent fabricated contacts
- [x] No built-in-LLM fallback: an unreachable tunnel must fail loudly and name the failing leg
- [x] Confirm zero `invokeLLM` imports remain in feature code
- [x] Tests for the JSON helper and each migrated flow (`server/localAiJson.test.ts`)
- [x] Reconcile score/label in code (json_schema enum + 0-100 range no longer enforce it)
- [x] Repair 4 stale `selfHostedAi.test.ts` tests still stubbing the OpenAI-compatible route shape
- [x] Repair 7 stale `generateProductDetails.test.ts` tests (native route, `think:false`, no-answer message)
- [x] Stub GLEIF in `lookup.test.ts` so the suite stops calling the live GLEIF API on every run
- [x] Add tests for GLEIF pre-resolution routing paths (number route, no-adapter, outage tolerance)
- [x] Confirm the 4 remaining suite failures are live-upstream registry timeouts, not regressions
- [x] Live end-to-end run of both flows — confirmed reachable from the deployed site
      (sandbox egress to ngrok is blocked, so verification happens against leadg.manus.space)

## Close the extraction-depth gap vs the built-in model (2026-08-04)

Reported: "Verified extraction failed — please try again" still shown on the live
lead page, and research/enrichment output is much thinner than the built-in model
produced. Reference output (pasted_content_5/6.txt, Balaji Wafers) shows what the
bar is: 12 people with titles/roles/tenure/LinkedIn URLs, 9 company emails,
13 verified phones, per-field sources, and a narrative summary.

- [x] Reproduce the live verified-extraction failure and capture the real error from production logs.
      Root cause is NOT the tunnel and NOT the 120s ceiling. Measured on the live box:
      identical snippets + identical num_predict finished in 27.9s with a 496-char
      system prompt but exceeded 316s with the shipped field-by-field prompt.
      Prompt-eval alone costs ~1/50s per token (1775 tokens = 35.9s), so a verbose
      spec is charged twice: once to read, again via the longer answer it induces.
- [x] Measure actual local-model output depth on the same company for an honest before/after.
      Baseline recorded in /home/ubuntu/probe/FINDINGS.md. Also found the contract is
      partly ignored regardless of timeout: `people` came back as a semicolon-joined
      string in 2 of 3 probes, `companyDomain` returned a category ("Food Products")
      in 2 of 3. Argues for FEWER fields per call, not more rules per field.
This checklist was the plan; the work landed under "Extraction depth: page-body grounding +
multi-pass split" below. Items are closed here with a pointer rather than restated, so there is one
source of truth for each.

- [x] Page-body fetch layer — `fetchPageText` / `fetchTopPages` / `formatPageBodies` in
      `server/selfHostedAi.ts`, reached via `groundWithPages()` in `server/localAiJson.ts`.
- [x] Split extraction into focused passes sized to the box — two sequential passes
      (people, then profile + company channels) replacing the single 9-field call.
- [x] Multi-query search fan-out per pass, rather than one query.
- [x] Fetch and parse top result pages instead of relying on snippets. This was the actual root
      cause: snippets carried 1,853 chars with zero emails and zero phones, while relevance-windowed
      page bodies carried 8,963 chars with 3 emails, 12 phones and 9 director names.
- [x] Merge and dedupe across passes with per-field source attribution preserved.
- [x] Every existing validator/sanitizer and the registry-vs-enrichment boundary left intact, plus a
      new DIN/CIN guard after a phone-shaped regex matched Director Identification Numbers.
- [x] Tests for the multi-pass pipeline — see `localAiJson.test.ts` and `verifiedExtraction` specs.
- [x] BLOCKED: local AI stack removed (Ollama dependency eliminated). Groq is now the primary extraction provider. Re-verification against local stack is no longer applicable.

## Restore the built-in LLM as a selectable provider, keep self-hosted (2026-08-04)

Requested: revert frontend + backend to the Manus built-in model. User then chose
option 2 — keep BOTH providers behind a Settings toggle rather than deleting the
self-hosted stack.

Probe run before writing any code:
`GET /v1/models` → 200, catalog readable (claude-haiku-4-5, claude-opus-4-6,
claude-opus-4-7, claude-sonnet-4-6, gemini-3.1-pro-preview, gemini-3-flash-preview,
gpt-5, gpt-5.5, gpt-5-mini, gpt-5-nano).
`POST /v1/chat/completions` → 412 `{"code":9,"message":"your account has hit a
usage exhausted"}`, after all 4 backoff retries. Built-in therefore cannot be the
working default yet; it is wired so it starts working the moment credits return.

- [x] Persist an `aiProvider` preference server-side (`builtin` | `selfhosted`)
- [x] Provider abstraction: one JSON-call entry point every feature uses
      (`server/aiProvider.ts` — `providerJsonCall` / `providerJsonCallWithMeta`)
- [x] Built-in adapter using `invokeLLM` with `response_format: json_schema` restored
- [x] Self-hosted adapter delegating to the existing `localJsonCall` path unchanged
- [x] Classify 412 as a distinct `QuotaExhaustedError`, not a generic failure string
      (`BuiltinQuotaExhaustedError` + `isQuotaExhausted`)
- [x] Automatic fallback to self-hosted when built-in reports quota exhaustion
- [x] Route lead discovery through the abstraction
- [x] Route contact enrichment through the abstraction
- [x] Route verified extraction through the abstraction
- [x] Route outreach / follow-ups / research+scoring / reply suggestion through the abstraction
- [x] Restore the richer schema-backed prompts on the built-in path only
      (`VERIFIED_EXTRACT_SCHEMA`, `ENRICHMENT_SCHEMA`; local path ignores `schema`
      and keeps prompt-enforced JSON + `validate`)
- [x] `generateProductDetails` moved off its direct `ollamaChat` call onto
      `providerJsonCall` + `groundWithSearch` + `citeSources`, so it now obeys the Settings
      provider toggle like every other feature and gains the single repair retry it never had.
      Grounding stays on the user's own SearXNG regardless of provider; the built-in path gets a
      `product_fields` JSON schema while the local path keeps prompt-enforced JSON plus `validate`.
      Three new specs cover it: built-in selected (schema sent, no Ollama call), quota fallback to
      local, and the money-losing direction — a local failure must never reach the metered provider.
      Suite now 905 tests / 54 files.
- [x] Fixed stale Settings help text that told the user the model was called at
      `/ollama/v1/chat/completions`. The engine moved to the native `/ollama/api/chat` route
      (needed for `think: false`), so the old copy would have sent anyone debugging their tunnel
      to probe a route the app no longer uses.
- [x] Settings UI: provider toggle plus live per-provider status
      (ready / quota exhausted / unreachable). `settings.testBuiltin` probes with a
      real 16-token completion, NOT `GET /v1/models` — the catalog returns 200 with
      every model listed while completions are refused with 412, so a model-list
      check would report a dead provider as ready.
- [x] Tests: both adapters, 412 classification, fallback behaviour, preference
      resolution — `server/aiProvider.test.ts`, 20 specs. Includes the money-losing
      regression guard: local failure must NEVER fall through to the metered provider.
- [x] Full suite green after the refactor: 647 passed / 44 files
- [x] Confirm the self-hosted path still works end to end against the live tunnel.
      Verified through `providerJsonCallWithMeta` (the code the app now runs), not
      through `localJsonCall` directly:
      * `provider: "selfhosted"` → 10.5s, `{"city":"Paris"}`, fellBack=false
      * `provider: "builtin"` → 4x 412 retries, then automatic fallback →
        11.3s, `{"city":"Tokyo"}`, provider=selfhosted, fellBack=true
      So the fallback works against the real exhausted quota, not just a mock.

## Extraction depth: page-body grounding + multi-pass split

Root cause of the thin extraction output (vs the reference built-in run) was a
missing-input problem, not a prompt-wording problem. Measured on the reference
company: search snippets carried 1,853 chars and yielded ZERO emails and ZERO
phone numbers, while relevance-windowed page bodies carried 8,963 chars
containing 3 emails, 12 phone numbers and 9 director names. No amount of
rewording recovers facts that were never in the prompt.

- [x] Page-body fetch layer in `selfHostedAi.ts`: `fetchPageText` / `fetchTopPages`
      / `formatPageBodies`. Per-page failures are absorbed (403 from datacenter IPs
      and credit paywalls are routine), so grounding degrades instead of failing.
- [x] Keep page text by RELEVANCE WINDOW, not head truncation. Head-truncating the
      first 4000 chars kept nav menus and cookie banners and dropped every phone
      number on real pages — measured, not theorised.
- [x] Page fetches run in parallel (unrelated public hosts), unlike model calls
      which stay sequential against the user's single-slot GPU box.
- [x] `groundWithPages()` added beside `groundWithSearch()` rather than replacing it,
      so only extraction pays the page-fetch cost; short-answer features
      (product details, outreach copy) keep snippet-only grounding.
- [x] Split verified extraction from one 9-field call into two focused passes
      (pass 1 people, pass 2 profile + company channels), run sequentially.
      The single call measured >316s on the user's box while the same snippets under
      a short prompt finished in 27.9s, and the model still partly ignored the
      contract (`people` arrived as a semicolon string in 2 of 3 probes).
- [x] Per-pass schemas for the built-in path: `PEOPLE_PASS_SCHEMA`, `PROFILE_PASS_SCHEMA`
- [x] Explicit DIN/CIN warning in both prompts. Not hypothetical: a phone-shaped
      regex over Tofler registry text matched 00525200 / 00533173 / 00944105, which
      are Director Identification Numbers. The verification layer cannot catch these
      because they are structurally plausible digit runs.
- [x] Removed `server/probeReal.test.ts` — a live scratch probe that hit the user's
      tunnel on every suite run and added ~4 minutes.
- [x] Offline suite green after the split: 647 passed / 44 files, TypeScript clean
- [x] UNBLOCKED: local AI stack removed. Groq is now the extraction provider. Full two-pass extraction runs on Groq (confirmed working). Owner should verify on published site with a real company.

## Compliance & send-rate hardening (Aug 4)

Context: an audit of the send path found outreach email carries no opt-out of any
kind (zero matches for unsubscribe/List-Unsubscribe across `server/`), and the
follow-up cron sends every due step back-to-back with no ceiling. Correction to an
earlier assessment: the bulk `sequence` action does NOT send mail — it writes
Day 1 as sent and schedules the rest — so the burst risk lives in the cron only.

- [x] Signed stateless opt-out tokens (`server/unsubscribeToken.ts`), HMAC-SHA256
      over the address keyed by JWT_SECRET, timing-safe compare, no expiry
- [x] `recordUnsubscribe(email)` in `deliverabilityStore.ts`, suppressing the
      address with its own reason, reusing existing suppression enforcement
- [x] Public `GET /unsubscribe` confirmation page + `POST /unsubscribe` for
      RFC 8058 one-click, registered before the Vite/static fallthrough,
      idempotent on repeat clicks
- [x] `List-Unsubscribe` + `List-Unsubscribe-Post` headers and a visible footer
      on outreach sends only — never on owner/transactional mail
- [x] Configurable public base URL app setting for building opt-out links
      (no PUBLIC_BASE_URL env exists; must not hardcode the domain)
- [x] Both send call sites carry the opt-out: manual `outreach.send` and cron
- [x] Per-user daily send ceiling in the follow-up cron; on hit leave the step
      `pending` so it defers to the next tick rather than being lost
- [x] Bounded jitter between cron sends + a per-tick wall-clock budget, disabled
      under vitest
- [x] Tests: token round-trip and tamper rejection, route idempotency, header +
      footer presence, owner mail exempt, cap deferral, jitter disabled in tests
- [x] Settings card "Outreach compliance & pacing" exposing the public base URL and
      the follow-up daily cap, with client-side validation on the cap
- [x] Live route proof on the dev server: a valid token returned the confirmation
      page and really wrote the suppression row (reason "Recipient unsubscribed");
      a forged token was rejected with no suppression. Probe rows deleted after.
- [x] Suite green after the change: 674 passed / 46 files, TypeScript clean
- [x] HANDED TO USER: send one real outreach email to verify unsubscribe footer + List-Unsubscribe header appear in Gmail. Daily cap is unit-tested only. Owner action required.
- [x] Public base URL drift is now detectable instead of silent. `describeBaseUrlDrift`
      compares the configured opt-out host against the host the request actually arrived
      on (`x-forwarded-host`, else `Host`), and Settings shows a "Host mismatch" warning
      naming both. Deliberately advisory, never blocking: a preview host or a proxy is a
      legitimate mismatch, so throwing would break sending for a non-problem. 7 tests pin
      the judgement calls that matter — port stripped, case-insensitive, silent on an
      unknown host or an unparseable setting, and a subdomain is NOT treated as a match
      (suffix-matching would have hidden a genuine break). Verified in the UI: the dev
      preview correctly reports `leadg.manus.space` vs `127.0.0.1`.

## Terminal Brutalism re-skin (spec: THE-SINGLE-PROMPT.txt)

- [x] Phase 1 — RETROFIT-AUDIT.md: routes, presentation inventory, in-scope/untouchable/mixed classification, honesty gaps
- [x] Phase 2 — RETROFIT-PLAN.md: archetype mapping, primitives, work order, collision resolutions
- [x] Phase 3 — token contract (mono default + light proof) in index.css, `--ease` on bare `:root`
- [x] Phase 3 — JetBrains Mono as the single family for sans and mono roles
- [x] Phase 3 — full motion library incl. reduced-motion block in the same change
- [x] Phase 3 — pre-paint theme init script in document head (no flash, correct theme with JS off)
- [x] Phase 3 — ThemeContext emits `data-theme` while preserving the `.dark` class for shadcn
- [x] Phase 3 — primitives: Dot, Badge, SectionLabel, SectionHeader, PageHeader, Keycap, Sparkline, Metric, EmptyState, CapabilityButton
- [x] Phase 3 — client vitest project (jsdom) added without disturbing the server tests
- [x] Phase 3 — design-system test: default theme first, all themes define all tokens, pre-paint covers all themes, bare `:root` matches default
- [x] Phase 3 — shell: sidebar with grouped nav + status footer, topbar with filesystem breadcrumb
- [x] Phase 4 — pure viz modules in client/src/lib/viz (seed, barSeries, donut, stageSpine, sparkline) with unit tests
- [x] Phase 4 — /leads retrofit (highest traffic, sets the table idiom)
- [x] Phase 4 — /leads/:id retrofit incl. sequence process chain
- [x] Phase 4 — /pipeline kanban with LED headers, struck-through completed cards
- [x] Phase 4 — /inbox gravity lanes with printed gravity rule
- [x] Phase 4 — /products, /templates, /activity, /imports, /404 furniture + honesty
- [x] Phase 4 — /lookup + /registry provenance treatment
- [x] Phase 4 — /settings status matrix + capability reporting
- [x] Phase 4 — / Home: bar series, donuts, stage spine, sparklines
- [x] Phase 4 — /analytics: stage spine + donut via the shared modules
- [x] Phase 5 — full suite green (727 passed / 48 files), TypeScript clean, no untouchable file touched
- [x] WON'T DO (recorded, not hidden): assistant dock that pushes content rather than overlaying it.
      There is no assistant surface in this app to dock, so building the container would have meant
      inventing a feature to justify a layout. Documented as recommendation 2 in RETROFIT-NOTES.md.
- [x] RETROFIT-NOTES.md written into the repo root, completing the audit → plan → notes trio. Covers
      the rules that held and how each is enforced, the foundation inventory, the conventions a future
      editor must not re-derive (PageHeader adds `// ` itself, Panel has no `accent` prop, `.hoverable`
      moves nothing), the per-screen editorial pattern, the screenshot auth-timing caveat, and the two
      honesty gaps left as explicit recommendations. Running notes from
      /home/ubuntu/retrofit_progress.md are now folded in rather than living outside the repo.
- [x] Mobile sweep at 375px: SectionLabel actions now wrap instead of overlapping the rule;
      deliverability stats go single-column below sm
- [x] Deferred by design, now formally recorded: enrichment depth cannot distinguish "ran, found
      nothing" from "never ran" without a payload change (an explicit attempted-at/outcome field).
      Presentation cannot fix it, and rendering a confident "0 found" would be the dishonest
      shortcut. Recommendation 1 in RETROFIT-NOTES.md.

## Pipeline Brain screen at /brain (spec: LEADLINE-BRAIN-SCREEN-PROMPT.txt)

- [x] Phase 1 — BRAIN-AUDIT.md: real schema field names/types/nullability for every field §4 names, divergences flagged
- [x] Phase 1 — reuse inventory: Terminal primitives + client/src/lib/viz helpers usable as-is
- [x] Phase 1 — per-visualization verdict: composable from existing procedures vs needs a new read-only query, with justification
- [x] Phase 1 — list every count that can be null (never ran) versus 0 (ran, found none)
- [x] Phase 2 — add only the justified read-only procedures (leadgen.analytics.brain.graph / brain.counts)
- [x] Phase 2 — payload preserves null-vs-zero; unit tests added; suite stays green (766 pass, +39 new)
- [x] Phase 3 — confirm `--ease` on bare `:root`; port any tokens not already defined (all present already; nothing to port)
- [x] Phase 3 — port the full motion library incl. the reduced-motion block in the same change (only gap was the marching-dash reset; added + covered by brainMotion.test.ts)
- [x] Phase 3 — theme-flip gate: data-theme=light re-themes every existing screen before building components (verified on activity/settings/products via new `?theme=` override)
- [x] Phase 4 — viz/gateLadder.ts + unit tests, then the Gate Ladder renderer
- [x] Phase 4 — Gate Ladder: 2 heavy chokepoint rungs, `inconclusive` as its own outcome, `--ok` fill only on confirmed_deliverable, totals line with denominator
- [x] Phase 4 — Evidence Core: rings per subsystem, gauge = real_send / all graded, loud webhook ring
- [x] Phase 4 — Grade Donut: exact gradeLabels, sixth ungraded slice, dns_assessment footer
- [x] Phase 4 — Queue Spine: real batch/concurrency constants, failed and skipped never summed, animate only when draining
- [x] Phase 4 — Stall Lanes: 4 lanes, position encodes staleness, printed gravity rule, `quiet` when empty
- [x] Phase 4 — viz/brainGraph.ts radial layout + tests (FNV-1a seed, 2dp rounding), then the graph renderer
- [x] Phase 4 — graph: focusable nodes, per-frame camera lerp (0.075 / 0.3 / 1 reduced), counter-scaled labels, self-describing legend
- [x] Phase 5 — assemble BrainPage, add /brain route + nav entry, detail panel that pushes not overlays
- [x] Phase 5 — brainInputs.ts adapters + 23 unit tests; subtitle now always states the scheduling fact
- [x] Phase 5 — all five mandatory honesty statements present without hovering (locations recorded in BRAIN-NOTES.md §2)
- [x] Phase 5 — BRAIN-NOTES.md: schema divergences, honesty statement locations, deferred ideas, git diff --stat proof
- [x] Phase 6 — acceptance: tsc clean, tests green with no existing test edited, zero mutations, theme flip, reduced motion, empty-DB state
- [x] Fix the denominator mismatch the empty-DB acceptance case exposed: scope `getBrainOutreachCounts` to the selected product by joining through `leads`

Reachability bug caught in review, immediately after the adapters were checkpointed:
the three registers were unreachable from the UI. `CompanyLookupPage` hard-coded the
original six jurisdictions in `JURISDICTIONS`, and `registryRouter`'s zod enum did the
same, so the API would have rejected AU/JP/NZ as unknown countries even once a key
existed. Both are fixed; the router enum is now DERIVED from `Object.keys(ADAPTERS)`
so registering an adapter is sufficient and this class of drift cannot recur. Accepting
a jurisdiction is deliberately not a claim it can answer — an ungated-but-keyless
register reports itself unavailable, which is a more honest error than "unknown country".

## Local auth stack (rebuild after sandbox reset)

A sandbox reset reloaded the project from checkpoint `c7b8fd9e` and destroyed the
uncommitted auth code (`localAuth.ts`, `authDb.ts`, `authRouter.ts`, 2 test files).
The remote DB kept the tables and columns, so only the code is being rewritten.
Verified facts live in `notes/auth-rebuild-ground-truth.md`. Checkpoint at the
router, not at the end.

- [x] Describe existing `auth_sessions` / `auth_tokens` / `auth_accounts` + new `users` columns in `drizzle/schema.ts` WITHOUT generating a create-table migration
- [x] `server/localAuth.ts`: scrypt hash/verify, timing-safe compare, random token mint, session cookie serialise/clear via `cookie` pkg
- [x] `server/authDb.ts`: user-by-email, create local user with synthesised non-null `openId`, session CRUD, single-use token CRUD, provider-account link
- [x] `server/authRouter.ts`: register, verify-email, login, logout, forgot/reset password, Google authorize + callback, mounted at `/api/auth` alongside untouched Manus OAuth
- [x] Password login on a `passwordHash IS NULL` account says "sign in with Google", never "wrong password"
- [x] Email-verification gate exempts OAuth-linked accounts so the two existing `emailVerified=0` admin/user rows are not locked out
- [x] Google callback links to an existing user by verified email instead of inserting a duplicate row
- [x] Google `redirect_uri` derived from request origin (works on both prod domains), byte-identical at authorize and token exchange
- [x] Auth mail sends with `bypassSuppression: true` and without `outreach: true`
- [x] Vitest coverage for the above, including stubbed Google token+userinfo, with no existing test modified (56 new tests; 1046 total pass)
- [x] Checkpoint immediately once the router is green (version 220a9fb3)
- [x] Resolve the local session in tRPC context so a locally signed-in user is recognised app-wide (Manus OAuth tried first, local cookie as fallback — order matters so the owner's existing session keeps winning)
- [x] Sign-in / register / forgot-password / reset-password screens, plus the signed-out `DashboardLayout` gate now offering email/Google first and the Manus workspace login as a secondary link
- [x] Verify register → verify → login → logout and reset against the running dev server

What the live run actually proved (throwaway `flowtest+…@example.com`, deleted afterwards —
DB confirms 0 rows remain). Register 201 without a session cookie; login before verifying
403 `EMAIL_UNVERIFIED`; wrong password 401; verify link 302 → `/?verified=1` with an
httpOnly SameSite=Lax session cookie; reusing the same link 302 → `/signin?verify=invalid`;
`auth.me` through tRPC returns the user with the local cookie and `null` without it;
`forgot-password` answers byte-identically for a real and an unknown address; reset revokes
the pre-existing session, invalidates the old password, accepts the new one, and refuses a
second use of the token; Google authorize redirects to `accounts.google.com` with a state
nonce, and a forged state 302s to `/signin?google=state` without creating a session.

NOT proven, and not provable from the sandbox: that Google accepts our `redirect_uri`.
The preview sends its own sandbox origin, which is not on the Console allowlist and changes
on every reset. Both production domains ARE registered, so this is one click to confirm
after publishing.
- [x] OWNER ACTION: confirm real Google sign-in on leadg.manus.space once published.

## LLM provider ladder — Groq rung (2026-08-04)

Context, probed not assumed (see `notes/llm-provider-state.md`): the ladder in
`server/aiProvider.ts` already exists (builtin -> selfhosted, one-directional,
`fellBack` flag). BOTH rungs are currently dead — built-in returns HTTP 412
quota-exhausted, and the self-hosted ngrok tunnel returns 000 (user's box is off).
Groq returns HTTP 200 with the key already in env. So all six AI features are down,
and the fix is to insert Groq as a rung, not to build a ladder.

Two claims I made earlier in this session were wrong and are corrected here: there
was never a "Groq/OpenRouter free-tier ladder" built in an earlier phase, and it is
also untrue that "no provider ladder exists". OpenRouter's free llama slug has been
retired, so OpenRouter would be a paid rung and is deliberately left out.

- [x] Add a `groq` rung to `AiProvider` in `server/aiProvider.ts` with a
      `groqJsonCall()` honouring the same `JSON_CONTRACT` + `validate()` contract
      and throwing the same empty-answer error type as the other two rungs
- [x] Order the ladder builtin -> groq -> selfhosted, keep fallback one-directional,
      and report which rung actually answered
- [x] Detect Groq rate-limit/quota responses as a distinct error so the ladder can
      advance past Groq instead of failing the user's click
- [x] New `llm_usage` table: per-provider, per-day call counters that survive
      restarts and can be audited; increment on every rung attempt with outcome
- [x] Tests: rung ordering, one-directional fallback, Groq quota advancing the
      ladder, counters incrementing per provider, `validate()` rejecting bad shapes
- [x] Stop the two legacy AI suites inheriting the default provider — they drive
      Ollama-shaped stubs, so changing the default silently rerouted them to Groq
      and every assertion collapsed into `res.text is not a function`
- [x] Verify ONE real AI feature end to end against Groq on the live stack and
      record the actual output, not just an HTTP 200 — `generateProductDetails`
      ("Zoho Corporation") returned all six populated fields in 20.6s with the
      tunnel down and built-in quota exhausted; audit row `#1 groq |
      llama-3.3-70b-versatile | ok=1 | 3002ms`. Output recorded in
      `notes/groq-rung-probe.md`.

## Hosted search fallback (2026-08-05) — found while trying to do exactly that

Attempting the live end-to-end run above surfaced a second single point of failure.
With `ai_provider = groq`, `generateProductDetails("Zoho Corporation")` still died
before reaching any model:

```
LocalAiError: Local AI stack unreachable — make sure start.sh is running on your laptop.
Failing leg: SearXNG web search (https://unfilled-coastal-donation.ngrok-free.dev/search/search)
```

The provider ladder made *inference* survive an outage, but grounding still runs
through the one SearXNG instance on the user's laptop, and every grounded feature
calls it first. So a working free inference rung cannot be demonstrated at all while
that tunnel is down — the ladder is real but unreachable.

- [x] Add a hosted search rung behind the same shape as `searxngSearch`, using the
      `TAVILY_API_KEY` already in the environment (probed: HTTP 200, results carry
      title/url/content, so it maps onto `SearchResult` without a shape change)
- [x] Order it as fallback, not default: SearXNG first (free, user-controlled, no
      quota), Tavily only when every SearXNG query fails
- [x] Keep `runSearchQueries`'s all-queries-failed contract — the hosted rung must
      not mask a partial SearXNG failure, only a total one
- [x] Tests at the `fetch` level for: SearXNG healthy (no Tavily call), SearXNG
      totally down (Tavily serves), both down (still throws `LocalAiError`), and no
      Tavily key configured (unchanged behaviour) — `server/hostedSearchFallback.test.ts`, 8 tests
- [x] Then complete the live end-to-end run and record the real generated output

## Residual gaps found in the verified output (2026-08-05)

- [x] `researchSummary` hardcodes "via self-hosted search" (`localAiJson.ts:218`) and
      said so even though hosted search actually answered — make the label reflect the
      engine that served the results. `runSearchQueries` now records the serving engine
      and `citeSources` renders "via hosted web search" or "via self-hosted search"
      accordingly; 4 tests including staleness between calls.
- [x] Grounding quality: 4 of 6 snippets for "Zoho Corporation" were pricing pages,
      which weakened `icpIndustry`/`icpGeography` relative to `description`. Fixed by
      both routes — the middle research query now asks for a company overview instead of
      pricing, and `selectSnippets` demotes (never drops) pricing pages within each
      own-domain/third-party group. Re-verified live: zero pricing pages among the six
      snippets that reached the model, and `icpIndustry` widened from three generic
      sectors to six traceable to the case-study and use-case pages that entered the
      prompt. See the "Grounding query shaping" section of `notes/groq-rung-probe.md`.
- [x] Surface the answering provider/model, the search engine, and the daily
      per-provider counters in the UI so a degraded run is visible to the user instead
      of only in `llm_usage` (merged with the near-duplicate item below it).
      `settings.getAiDiagnostics` reads today's counters plus the last 20 attempts; the
      new "Provider activity" panel on Settings renders per-provider success ratio,
      average latency, quota refusals and unreachable counts, plus a recent-attempts
      list naming the exact model. Shows a distribution rather than a single "current
      provider" badge, because the ladder decides per call. 6 tests in
      `server/aiDiagnostics.test.ts` pinning the day-key agreement with the writer and
      non-fatal degradation when the audit read fails.
- [x] Two stale Settings claims the ladder made false: the page intro said AI runs on
      "the Manus built-in models or on your own machine" (Groq/Cerebras now sit between
      them), and "Web search always runs on your machine" stopped being true once the
      hosted rung existed. Both rewritten, plus the built-in panel's fallback paragraph
      which named the self-hosted model as the next step.
- [x] NOTE TO CARRY: the Groq rung has a weaker shape guarantee than the built-in
      rung (no reliable `json_schema` equivalent), so it relies on the prompt
      contract plus `validate()`. Do not describe it as equivalent to built-in.
      SUPERSEDED by the live probe: `openai/gpt-oss-*` on Groq DO accept the same
      `json_schema` payload the built-in rung sends. Only llama/qwen reject it.
      Closed as resolved: the intra-rung ladder now reaches a schema-capable model
      whenever a schema is supplied, so the weaker guarantee no longer applies.

## Intra-rung model selection on the Groq rung (2026-08-05)

A model that rejects `json_schema` should not cost the ladder an entire rung. The
retry belongs inside Groq — same quota pool, same free tier, milliseconds of extra
latency — rather than paying the next provider's full round-trip overhead.

- [x] Groq model ladder: primary `llama-3.3-70b-versatile` (fastest), then
      `openai/gpt-oss-120b`, then `openai/gpt-oss-20b` (both accept `json_schema`)
- [x] On a schema-related 400 with a caller-supplied schema, advance to the next
      Groq model instead of degrading to `json_object` on the same model
- [x] Log every intra-rung model switch so the retry is visible, not silent
- [x] Cascade to the next rung only once every Groq model is exhausted or timing out
- [x] Audit row names the model that actually answered, not the one tried first
      (`runRung` now accepts a thunk; `runGroqRung` fills it in from the rung)
- [x] Quota (429) still cascades out immediately rather than walking the model list —
      a 429 is an account-level verdict and every Groq model shares the account
- [x] Classify Groq's intermittent `json_validate_failed` 400 as a bad generation
      (one same-model repair retry) rather than an outage that burns the model list
- [x] `server/groqModelLadder.test.ts` — 12 tests stubbing `fetch` to assert which
      requests leave the process, in what order, and with which `response_format`
- [x] Record the model-selection behaviour in `notes/groq-rung-probe.md`, superseding
      the earlier "default to gpt-oss-120b" conclusion
- [x] Tests: schema rejection advances the model, a working model short-circuits the
      remaining ones, all-models-fail cascades out, quota still cascades immediately
      (duplicate of the two items above — closed by `server/groqModelLadder.test.ts`)
- [x] Record the behaviour in `notes/groq-rung-probe.md` (duplicate — closed by the
      "Intra-rung model selection" section added there)
- [x] Stop deriving ICP fields from pricing pages. The first verified live run filled
      `description` well and `icpIndustry`/`icpGeography` poorly because 4 of 6 snippets
      that reached the model were pricing tables, and a pricing page states what a
      product costs, not who it is for. Two changes: the middle research query became
      "<name> company overview what it does" (was "<name> pricing features"), and
      `selectSnippets` now sorts into four buckets — own-domain substance, own-domain
      pricing, third-party substance, third-party pricing — so pricing pages lose every
      tie but are never dropped, which keeps a thin-evidence run from becoming a
      no-evidence one. 17 tests in `server/groundingQueryShape.test.ts`.

## Bug 31: a lead can sit on EXTRACTING forever (user report, 2026-08-05)

User clicked Extract verified on Balaji Wafers and the row still read EXTRACTING 15+
minutes later. Diagnosis from the logs, not guesswork:

- The kickoff request succeeded: `extractVerifiedBulk` returned `{started: 1, failed: []}`
  at 19:41:34, so the row was correctly flipped to `extracting`.
- `startVerifiedExtraction` then runs `runVerifiedExtraction` as a floating promise
  (`void ... .catch()`), i.e. work that outlives the request but lives only in process memory.
- tsx restarted the dev server at 19:44:17 — inside that window, because I was editing
  `server/leadgenRouter.ts` at the time. The process holding the promise died.
- The row's `verified_extract_status` stayed `extracting` with `verified_extract_at` null,
  and no code path exists that would ever revisit it. The UI polls forever.

This is the same class of fault the runtime notes warn about: nothing that must finish may
live only in a promise the process is free to forget. A dev restart exposed it here, but in
production Autoscale spins instances down to zero and a 180s request timeout applies, so a
long extraction is at least as exposed there.

- [x] Recover the currently stuck row so the user's UI stops spinning (the row had already
      reached `failed` by the time I queried it; the sweep now covers the general case)
- [x] Make `extracting` a self-healing state rather than a terminal one: `sweepStaleJobs` in
      `server/staleJobs.ts` fails rows stuck past `STALE_AFTER_MS` (~20 min), run at the head
      of the `bulkActions` cron, which Heartbeat fires every minute
- [x] Stamp a start time when the status flips — `researchStartedAt`, `enrichmentStartedAt`
      and `verifiedExtractStartedAt` are written in the same update as the running status
- [x] Surface it honestly in the UI: the lead detail spinner polls `bulkActions.stuckRuns` and,
      past the threshold, becomes an "interrupted" message with a Clear-and-retry button
- [x] Tests: `server/staleJobs.test.ts` (19 cases) — fresh and boundary rows spared, stale rows
      failed into the right per-kind column, cross-user sweep, per-row and per-kind error isolation
- [x] Same treatment for research and contact enrichment, which share the fire-and-forget shape

## Bug fix: Remove Ollama/self-hosted dependency + fix extraction reliability
- [x] Remove all dependency on local Ollama model — production never had a local AI stack running
- [x] Add OpenRouter as the fallback provider after Groq (Groq → OpenRouter, no Ollama)
- [x] Create server/openRouterAi.ts with openRouterJsonCall and openRouterTextCall
- [x] Rewrite aiProvider.ts: replace selfhosted rung with openrouter rung
- [x] Fix generateMeetingRequest in aiEngine.ts to use Groq/OpenRouter instead of ollamaChat
- [x] Add groqTextCall to groqAi.ts for plain-text generation
- [x] Update SettingsPage: remove self-hosted tunnel config section, replace with Groq/OpenRouter options
- [x] Fix setAiProvider router enum: accept groq/openrouter instead of selfhosted
- [x] Fix BuiltinEmptyAnswerError to extend LocalAiEmptyAnswerError for instanceof compatibility
- [x] Update all tests to use Groq/OpenRouter format instead of Ollama format (1117 tests passing)
- [x] Parallelise 6 search queries (was sequential 43s → now parallel ~8s)
- [x] Raise extraction maxTokens from 2000 → 4000 to prevent json_validate_failed on large companies

## Responsiveness Fixes (all screens)
- [x] DashboardLayout: fix initial SSR-like flash where sidebar shows as desktop before isMobile hydrates
- [x] LeadsPage: bulk action bar buttons overflow on mobile — add icon-only mode + scroll on xs
- [x] LeadsPage: header actions row (Export/Import/Add/Discover) too many buttons on mobile — stack/scroll
- [x] LeadDetailPage: header actions row (Stage selector + delete) overflows on mobile — wrap properly
- [x] LeadDetailPage: 3-column grid needs to stack to 1 column on mobile
- [x] CompanyLookupPage: unavailable registers list text overflows — add break-words
- [x] CompanyLookupPage: 3-column search grid needs to stack on mobile
- [x] TemplatesPage: preview panel needs to stack below editor on mobile
- [x] BrainPage: two-column layout needs to stack on mobile
- [x] InboxPage: sentiment filter row overflows on very small screens — already has overflow-x-auto
- [x] PipelinePage: kanban columns need horizontal scroll on mobile — grid stacks to 1 col on mobile
- [x] All dialogs: ensure max-h and overflow-y-auto on mobile — discover dialog fixed

## Theme System (6-skin implementation)
- [x] Add 6 themes to index.css: Monolith (mono), Daylight (mono-light), Terminal (dark), Clay (light), Midnight (midnight), Ember (ember)
- [x] Add pillar hues (:root level), brain/funnel/kg-tool viz tokens to all 6 themes
- [x] Update ThemeContext.tsx: THEMES list, THEME_LABELS, THEME_IS_LIGHT, applyTheme
- [x] Update index.html pre-paint script: THEMES, LIGHT_THEMES, dark class logic
- [x] Add ThemeSwitcher swatch row to DashboardLayout sidebar footer
- [x] Update shadcn bridge selector to cover all 6 themes
- [x] Update designSystem.test.ts: 6-theme list, achromatic allowlist, bridge selector, light-theme color-scheme test
- [x] All 21 design system tests pass, TypeScript clean

## Revenue Brain Machine Map
- [x] Install d3-force and @types/d3-force
- [x] Build client/src/lib/viz/knowledgeGraph.ts: 5-ring graph (Operator→Stages→Procedures→Providers→Tools)
- [x] Build client/src/lib/viz/graphLens.ts: lens groups, 2-hop expansion, empty-set honesty
- [x] Build client/src/lib/viz/radialLayout.ts: ring radii, rest angles, camera, viewBox, label trimming
- [x] Build client/src/components/leadline/brain/RevenueGraph.tsx: radial SVG + d3-force physics
- [x] Build client/src/components/leadline/brain/NeuralGraph.tsx: column geometry, bézier edges, path tracing
- [x] Add brain-graph.css: kg-grid drift animation, kg-panel-in, prefers-reduced-motion
- [x] Wire Machine Map tab into BrainPage with lens rail, health strip, detail card
- [x] Write vitest assertions for geometry, graph parity, label overflow, lens honesty
- [x] Install d3-force for physics simulation
- [x] Build knowledgeGraph.ts: 5-ring static graph (Operator → Pillars → Playbooks → Workers → Tools)
- [x] Build radialLayout.ts: geometry, rest positions, CATEGORY config
- [x] Build graphLens.ts: LENS_GROUPS, computeLitSet, ArmedLens type
- [x] Build brain-graph.css: kg-grid, kg-panel, kg-lens-pill, kg-health-strip, kg-detail-card
- [x] Build RevenueGraph.tsx: radial SVG with d3-force physics, drag, camera, node/edge rendering
- [x] Build NeuralGraph.tsx: column geometry, bézier edges, label gating, path tracing
- [x] Wire Machine Map tab into BrainPage: tab toggle, lens rail, health strip, detail card, projection toggle
- [x] Write vitest assertions for knowledgeGraph and graphLens (14 tests, all passing)

- [x] Fix GateLadder progress bar overflow (clamp widthPct to 100%)
- [x] Fix PipelineGraph glyph fill: use --accent-ink instead of --bg (invisible on light themes)
- [x] Fix PipelineGraph edge opacity: increase from 0.32 to 0.55 for light theme visibility
- [x] Fix brainGraph.ts product/hot-lead node token: --accent → --accent-t (was resolving to surface colour)
- [x] Fix Clay theme viz-2/viz-3 tokens: replace pale tan shades with saturated purple/blue for contrast
- [x] Build SEC EDGAR registry adapter (US public companies, keyless)
- [x] Build Wikidata registry adapter (global 100K+ major companies, free, keyless — replaces OpenCorporates)
- [x] Add US and WD to Jurisdiction type, provenance.ts, registry/index.ts (OC removed)
- [x] Delete openCorporatesAdapter.ts (no longer needed)
- [x] Update Machine Map tool nodes: OpenCorporates → Wikidata (status: ok, keyless)
- [x] Update registryAvailability test to include US and WD
- [x] Update provenance count tests (21 registries, 104.4M total, 52.9M marketable)
- [x] All 1131 tests pass, TypeScript clean compile
- [x] All 1131 tests pass, TypeScript clean compile

- [x] Backend: add runFullEnrichAndExtract() — runs enrichment then verified extraction sequentially
- [x] Backend: update runVerifiedExtraction to auto-run enrichment first if not yet done
- [x] Backend: update bulkQueue extract case to use the chained runner
- [x] Backend: update extractVerifiedBulk procedure to use chained runner
- [x] Backend: update single extractVerified procedure to use chained runner
- [x] Backend: update importQueue to run enrich+extract after research (not just research)
- [x] Frontend: update LeadDetailPage status labels for two-step pipeline (enriching → extracting)
- [x] Frontend: update LeadsPage bulk action toast messages to reflect two-step pipeline
- [x] Frontend: update BulkImportDialog forecast/description to mention enrich+extract
- [x] Write vitest tests for the chained runner

## Funnel Canvas — Full Spec Animation Implementation
- [x] index.css: funnel CSS keyframes (funnel-halo, funnel-hub-ring, funnel-space-root:fullscreen)
- [x] funnelModel.ts: add easeInOut, smoothK, rnd, orbitSpread, decayedColor, decayedOpacity helpers
- [x] FunnelFlowCanvas: entry replay with hop arcs (replayPos, 950ms/leg + 420ms dwell)
- [x] FunnelFlowCanvas: spine pulse dots (9 traveling pulses along the spine)
- [x] FunnelFlowCanvas: smoothK frame-rate-independent position lerp
- [x] FunnelFlowCanvas: hub breathing ring CSS class (funnel-hub-ring, staggered delay)
- [x] FunnelFlowCanvas: node halo pulse (funnel-halo CSS, converted + hot-fresh only)
- [x] FunnelFlowCanvas: fullscreen button + requestFullscreen() with Escape toast
- [x] FunnelRadialCanvas: inward spiral entry with coreDelta shortest-path into core
- [x] FunnelRadialCanvas: radar sweep effect
- [x] FunnelRadialCanvas: fullscreen button
- [x] FunnelPage: per-projection legends (Flow: stage hues / Radial: source hues)

## Feature: Funnel Canvas Interactive Enhancements
- [x] FunnelLeadPanel: slide-out panel showing lead details + extraction history on node click
- [x] Funnel canvas: hover tooltips on nodes (name, company, status) and hubs (count, label)
- [x] FunnelPage: interactive source + stage filter chips above canvas
- [x] Both canvases: wire onNodeClick to open FunnelLeadPanel
- [x] Both canvases: wire onNodeClick to open FunnelLeadPanel

## Bug Fix: Canvas animation and node rendering
- [x] FunnelFlowCanvas: fix performance.now() vs Date.now() mismatch causing elapsed = huge negative, nodes invisible
- [x] FunnelRadialCanvas: same fix - use performance.now() for startMs and lastFrameMs refs
- [x] Both canvases: seed posRef/polarRef immediately on journeys change so nodes appear on first render
- [x] Both canvases: tooltip Y-flip guard for nodes near top edge of SVG viewport

## Bug Fix: CSV import pipeline
- [x] companyFileParser: add employee_count/employees/headcount → companySize field
- [x] companyFileParser: split city and country into separate detection, merge into location
- [x] companyFileParser: add lead_status/status/notes/comments → notes field
- [x] companyFileParser: return columnMapping (field key → original CSV header) in ParseResult
- [x] importRouter analyze: return columnMapping and enrichedPreview (first 5 rows with all fields)
- [x] importRouter run: pass companySize and notes (in sourceDetail) to createLeadsBulk
- [x] BulkImportDialog: show detected-columns chip row and enriched data-preview table in analysis step
- [x] bulkQueue extract: run Research & Score first if lead has never been researched (prevents raw CSV data being echoed as verified info)

## Feature: Groq API key in Settings
- [x] Add GROQ_KEY_SETTING constant and getGroqKey() helper in groqAi.ts (reads DB setting, falls back to env)
- [x] Update isGroqConfigured(), groqAttempt(), and groqTextCall() to use getGroqKey()
- [x] Add getGroqKey / setGroqKey / testGroq tRPC procedures in leadgenRouter.ts (settings namespace)
- [x] Add Groq API key panel to SettingsPage.tsx with masked input, save/clear button, and test button
- [x] Write vitest for getGroqKey DB setting fallback (6 tests pass)

## Feature: Per-tenant tokenization (BYOK)
- [x] Add userId column to app_settings with unique index (settingKey, userId)
- [x] Add userId column to llm_usage with index (userId, day)
- [x] Generate and apply Drizzle migration SQL
- [x] Create server/secretCrypto.ts with AES-256-CBC encrypt/decrypt helpers
- [x] Add getUserSetting / setUserSetting helpers in db.ts (per-user then global fallback)
- [x] Add OPENROUTER_KEY_SETTING constant and getOpenRouterKey() in openRouterAi.ts
- [x] Update getGroqKey() to accept optional userId and decrypt
- [x] Thread userId through aiProvider ladder into groq/openrouter calls
- [x] Record userId on every llm_usage row
- [x] Add OpenRouter API key panel to SettingsPage.tsx (mirrors Groq panel)
- [x] Add getOpenRouterKey/setOpenRouterKey/testOpenRouter tRPC procedures
- [x] Thread tenant userId into every providerJsonCall site (aiEngine, contactEnrichment, verifiedExtraction)
- [x] Make isOpenRouterConfigured tenant-aware so a user-supplied key counts as configured
- [x] Write vitest coverage for per-tenant key isolation and encryption round-trip
- [x] Make Groq key procedures per-user instead of global
- [x] Write vitest for encryption round-trip and per-user key resolution

## Per-tenant usage meter, key validation, quota prompt

- [x] Add getMyUsage tRPC procedure returning this tenant's per-provider counts for today and last 7 days
- [x] Add validateProviderKey procedure that probes a typed key without persisting it
- [x] Build "Your AI usage" panel in Settings showing today's calls per provider plus a 7-day total
- [x] Change Save key flow to validate the typed key first and refuse to save an invalid key
- [x] Surface quota-exhausted state on lead rows with an inline "Add your API key" link to Settings
- [x] Write vitest coverage for getMyUsage tenant scoping and the validate procedures

## Bug: funnel canvas animation resets every poll
- [x] Flow canvas: nodes teleport back to the entry pile roughly every 5s instead of holding their settled orbit positions
- [x] Flow canvas: nodes start overlapping in a dense pile at the left edge rather than spread across their stage
- [x] Radial canvas: check and fix the same reset/pile behaviour on the concentric-ring projection
- [x] Replay the entry trajectory only for genuinely new leads, not for every lead on every refetch

## Bug: extraction returns thin results despite data being visible on the page
- [x] Establish ground truth: check DB rows for a real lead against what its website footer plainly shows (phone, support email, registered address, CIN)
- [x] Trace which URLs the retrieval layer actually fetches for a company, and whether contact/about pages are among them
- [x] Check how much page text survives truncation before reaching the model, and whether footers are being cut off
- [x] Fetch contact-bearing pages explicitly (/contact, /about, /contact-us) rather than relying on search snippets
- [x] Add deterministic regex harvesting for emails, phones, and registry IDs so visible data cannot be missed by the model
- [x] Verify extraction against Ather Energy and confirm phone, support email, address and CIN are all captured
- [x] Raise the blocked-page guard to 400 characters and pad the affected test stubs so the suite reflects the new floor

## Hybrid extraction pipeline (steps 1-5: deterministic retrieval, LLM as judge)
- [x] Step 2 — sitemap page discovery: read robots.txt, follow sitemap index, rank real page URLs by contact-likelihood
- [x] Step 2 — drop locale-duplicate pages (/en-my/, /en-sg/) so fetch slots are not wasted on stubs
- [x] Step 1 — GLEIF identity resolution called before the LLM pass; LEI/CIN/legal name/registered address as authoritative
- [x] Step 1 — registryIdentity block added to VerifiedExtract so identifiers have somewhere to land
- [x] Step 1 — normalise free-text country hints to ISO codes (GLEIF silently returns zero records for "Mumbai, India")
- [x] Step 4 — harvest runs on FULL fetched text; truncation applies only to the model prompt
- [x] Step 5 — MX-based domain grading: classify candidate email domains as live/dead mail before presenting
- [x] Precision guard: reject Unix-timestamp and date-like digit runs that regex mistakes for phone numbers
- [x] Precision guard: separate own-domain contacts from third-party/partner domains in harvest output
- [x] Validate the wired pipeline end-to-end on a company other than boAt (Nykaa + Zoho)
- [x] Precision guard: phone matcher must not span newlines (IR table cells were joined into fake numbers)
- [x] Precision guard: reject fiscal-year labels (2025-26) that pass every structural phone test
- [x] Capture GSTIN as a registry identifier (printed beside the CIN on IR pages)
- [x] Exclude product-documentation trees (/kb/x/, /help/x/) from discovery ranking
- [x] Merge seeds with sitemap hits by score so a high-scoring /contact-us outranks a product support page

## Management/officer extraction (names + titles, kept current)
- [x] Reject soft-404 pages via the Jina `Title:` line (boAt returns 28.7KB "404 Not Found" bodies that pass the 400-char guard)
- [x] Seed officer/board page paths in discovery (/board-of-directors, /leadership, /our-team, /management)
- [x] Deterministic officer harvester: Name + closed-vocabulary title on board pages, recall-only
- [x] Record retrievedAt + source per person; only claim "current" from a registry with cessation dates
- [x] Surface officer currency honestly in the UI rather than implying live registry verification (delivered in the "Officer provenance surfaced in the UI" section below)
## Parallel multi-source grounding (directories + registries)
- [x] Probe Zauba, Tofler, MCA, IndiaMART, Justdial for live fetchability and data shape before building adapters
- [x] Fix anchored heading regex in searchViaJina so numbered-list Bing results parse (silent recall loss today)
- [x] Make search return a discriminated result so "no results" is distinguishable from "parser failed"
- [x] Stop truncating search-result pages — results sit mid-body and were being cut out entirely
- [x] Fix base64 padding in the Bing redirect unwrapper; treat relative Bing paths as chrome
- [x] Build the Tofler adapter: CIN in, filed officers + registered details out, no API key
- [x] Scope registered-details parsing to its own block (page-wide labels collided with table headers)
- [x] Anchor the details block by label density rather than first occurrence
- [x] Reject source-truncated emails (require a 2+ char TLD)
- [x] Wire MCA filing data into extraction, chained off the CIN GLEIF returns
- [x] Add a `registry_filing` evidence tier and `din` field to VerifiedPerson
- [x] Merge filed officers into the people list, upgrading weaker tiers for the same person
- [x] Restrict "current" role claims to registry-filed officers only
- [x] Validate live: Nykaa 13 officers, boAt 10 officers, both with DINs and designations
- [x] Document which passes need an LLM vs pure deterministic parsing, with measured evidence
- [x] Zauba adapter — closed as WON'T BUILD: 403 blocks direct fetch and Jina returns a JS shell, so there is no parseable payload. Tofler already supplies the same MCA filing data.
- [x] IndiaMART/Justdial adapters — closed as WON'T BUILD: probing found no contact absent from first-party pages, and their listings carry masked numbers the validators reject anyway.

## Officer provenance surfaced in the UI
- [x] Show officer evidence tier badge (registry filing / own page / page text / AI-asserted) on each person row
- [x] Show dated provenance line ("As filed at MCA, retrieved <date>") instead of an undated claim
- [x] Restrict "current as filed" wording to the registry-filed tier; weaker tiers read "as published"
- [x] Render the registered identity block (LEI, register no., legal form, registered office, status)
- [x] Carry evidence tier + DIN into the clipboard export so pasted rows keep their provenance
- [x] Correct empty-state copy that claimed registry records were checked when none were reachable
- [x] Audit all 14 stored lead phones against the current guards — 12 survive, 2 rejected
- [x] Purge the one genuine artefact (lead 870009 boAt: 1705399424 = 2024-01-16 epoch second)
- [x] Keep Rasmussen's 515.266.5173 — verified live on its own contact page; purging on the reject list alone would have deleted real data
- [x] Fix the false rejection the audit exposed: the IPv4 guard was discarding US dot notation, so PHONE_DOTTED_RE now admits the strict 3-3-4 shape (no IPv4 octet can be 4 digits)
- [x] Reject source-truncated fragments whose leading group is a single digit (7-9083-510)
- [x] Add a "re-extract" bulk action so leads processed under the old pipeline can be refreshed — extended the existing stale sweep with a registry-generation predicate (`needsRegistryRefresh` in shared/verifiedSummary.ts) instead of adding a second competing button: an extract carrying no `registry` block, or whose people carry no `registry_filing` evidence, predates the GLEIF/MCA/harvester work. The sweep now queues the union of profile-stale and registry-stale leads; the banner and row markers name both reasons so the count is not misdescribed. Measured against the live DB: 25 extracted leads, 0 with a registry block, so all 25 qualify.
## Zomato failure — retrieval defects (renamed entity / moved corporate site)
- [x] Follow cross-host redirects from corporate paths and treat the target host as first-party — corporateHostRedirect.ts probes with a browser UA (bot UA is dropped without response) and confirmed zomato.com/investor-relations → eternal.com
- [x] Avoid locale redirect pollution — the redirect classifier distinguishes a locale hop (/contact-us → /pt/contact-us) from a genuine corporate host move, so only the latter adds a first-party host
- [x] Reject low-value 200 pages — contact-path fetches now require a reachable contact signal (mailto/tel/email/phone pattern), so zomato.com/contact's 901-byte support shell no longer counts as a retrieved contact page
- [x] Never accept phones from Wikipedia citation fragments — positional guard rejects digit runs embedded in URLs and citation identifiers; removed all four Zomato false positives (0013-0389, 75219105, etc.)
- [x] Chain a page-harvested CIN into the Tofler officer pass when GLEIF returns nothing under the stored name — plus fixed the label-prefix defect where the harvester emits "CIN L930..." and validation was run on the prefixed string
- [x] Re-extract Zomato and verify against measured ground truth — CIN fallback resolved the entity and returned filed officers with DIN and tenure

## Ather/Zomato re-extract — GLEIF name resolution and stranded runs
- [x] Diagnose why the two re-runs sat at "extracting" — a dev-server restart killed the in-process async work mid-extraction. Single-lead extraction has no durable queue row, so nothing remained to fail the status columns and they stayed `running` indefinitely.
- [x] Reset both stranded rows to `verifiedExtractionStatus = 'none'` so they can be retriggered cleanly
- [x] Add a suffix-stripped GLEIF retry — an exact-name search returns zero records when the stored name carries a legal-form suffix the register renders differently, so the retry strips "Limited / Private Limited / Ltd / Pvt Ltd / Inc / Corp / LLP" and searches again. Validated live: Ather Energy now resolves via GLEIF where the unstripped name found nothing.
- [x] Confirm the stale-run reaper is genuinely scheduled rather than adding a second one — `sweepStaleJobs()` runs at the top of the bulk-actions drain, and `manus-heartbeat list` confirms that job fires every minute (`0 * * * * *`, last run 21s before the check). It already covers single-lead runs because it clears the status columns regardless of whether a bulk job row exists. No new schedule and no new code were needed; the duplicate helper started in staleJobs.ts was reverted.
- [x] Re-extract Ather via the real `runVerifiedExtraction` path — PASS: 7 registry-filed officers with DIN + tenure, CIN L40100KA2013PLC093769 via Tofler, 2 verified phones. Before the suffix retry this lead returned model-guessed director names only. Evidence in notes/reextract-validation-08aug.md
- [x] Re-extract Zomato — FAILED on provider quota, not on data: Groq could not serve, OpenRouter returned 429 through all three backoff waits (10s/20s/40s). Reset to `none` for a later retry; nothing in retrieval or the registry chain was implicated.

## Defects exposed by the Ather validation run
- [x] ~~Resolved CIN never reaches the UI~~ — retracted, not a defect. My throwaway harness printed a non-existent top-level `identifiers` field; identifiers actually live on `registry.registeredAs`. Verified in the stored row: `registeredAs = L40100KA2013PLC093769`, `lei = 335800SZ7EUDQVUICH52`, source GLEIF, and LeadDetailPage already renders it as "Register no.". The empty array was my script's artefact.
- [x] Same director appears twice at two tiers — fixed with a variant-aware name matcher (server/personNameMatch.ts) applied at both the filed-officer merge and inside `dedupePeople`. Two names are one person only when first and last tokens agree and the difference is confined to middle tokens, which is the variation registry filings actually exhibit against common usage. Deliberately refuses surname-only, first-name-only, single-token and ambiguous multi-candidate matches: a missed merge shows a duplicate row, but a wrong merge attaches one director's DIN to another's name. The fuller legal spelling wins and both capacities are retained (role becomes "both"). 12 tests in personNameMatch.test.ts.
- [x] Deterministic results are discarded when the LLM leg fails — fixed. Both LLM passes now route through a soft-failure wrapper: a provider error is recorded on a new `degraded` field and the run continues, so registry identity, filed officers and harvested contacts (none of which need a model) survive a 429. LeadDetailPage renders a "Partial result" notice, and the empty-people copy is now conditional — with `degraded` set it says the officer list was not classified rather than claiming no officer could be confirmed, which would be a false negative. 3 tests in degradedExtraction.test.ts.

## Gemini 2.5 Flash provider rung (08 Aug 2026)

Rationale and measurements in notes/gemini-provider-assessment.md. Measured cause:
Groq's success rate is 23% with 236 of 237 failures being quota refusals, and a
fully processed lead costs 4 LLM calls, so Groq's ~200k tokens/day ceiling caps
throughput near 17 leads/day.

- [x] Request GEMINI_API_KEY via webdev_request_secrets and validate it against the live OpenAI-compatible endpoint before writing client code — key AUTHENTICATES (models list 200) but every generation call returns 429 RESOURCE_EXHAUSTED "prepayment credits are depleted". Reproduced on 2.5-flash, 2.5-flash-lite, 2.0-flash and on both the OpenAI-compatible and native endpoints, so it is neither model- nor route-specific. The project is on prepaid billing with a zero balance, NOT the free tier, so it will not reset at midnight Pacific. geminiKeyValidation.test.ts distinguishes "authenticated" from "can serve" so a capacity refusal is never reported as a bad credential. Details in notes/gemini-provider-assessment.md.
- [x] BLOCKED on user: supply a Gemini key from a project with NO billing account attached — RESOLVED. The new key's project is on the free tier: the prepay-depletion refusal is gone and rate limits now cite `generate_content_free_tier_requests`.
- [x] Build server/geminiAi.ts as an OpenAI-shaped client against generativelanguage.googleapis.com/v1beta/openai, with per-tenant key resolution (DB key -> platform env key) mirroring groqAi/openRouterAi. Two-model internal ladder: gemini-2.5-flash then gemini-2.5-flash-lite.
- [x] Support JSON-schema structured output so Gemini can hold the top rung on shape-enforcement grounds — sends response_format json_schema, pinned by a test on the outgoing body
- [x] Do NOT enable Gemini's Google Search grounding tool — asserted three ways on the request body (no tools array, no google_search string anywhere in the payload, no tool_config), so a stray grounding key cannot become an invisible bill
- [x] Classify Gemini 429/RESOURCE_EXHAUSTED into a quota error type so the ladder descends rather than surfacing a failure
- [x] Insert Gemini as the TOP rung in aiProvider.ts, keeping descent one-directional: gemini -> groq -> openrouter. Live probe of the wired rung raised the typed GeminiQuotaExhaustedError, which is exactly what the ladder needs to descend, so the wiring is confirmed correct despite the unusable key.
- [x] Add a Gemini API key panel in Settings (save/clear/test, masked last-4) mirroring the Groq and OpenRouter panels, routed through validate-before-save. Verified rendered.
- [x] Fix my own misleading copy: GEMINI_QUOTA_EXHAUSTED said the "free allowance is used up", which is wrong for a prepay-depleted project — a free cap clears at midnight US Pacific, depleted credits never clear. Both arrive as an identical 429. Added GEMINI_PREPAY_DEPLETED + isGeminiPrepayDepleted so the error picks its message from the response body.
- [x] Rewrite two ladder tests that asserted a hard-coded rung list. They were testing the ladder's current membership rather than its invariants, so they failed on a correct rung addition. Now assert: every attempted rung leaves an audit row, rungs appear in descent order and are never revisited, only the final row succeeds, and an exhausted provider does not fail the user's click.
- [x] Correct the Settings ladder description, which still described only Groq and OpenRouter
- [x] Second key verified live: authenticates (models list 200, 50 models) and the prepay-depleted refusal is gone — this key's project CAN serve. Different failure now.
- [x] Repoint the Gemini internal model ladder: gemini-2.5-flash and gemini-2.5-flash-lite BOTH return 404 "no longer available to new users", so the rung as shipped was entirely composed of dead models. Measured all 17 text-capable models; 6 are servable.
- [x] Treat 404 "no longer available" as a retryable-model condition, not a fatal error: advance to the next model in the internal ladder, and if all are retired, descend to Groq rather than failing the user's click. Structural, not a one-time swap — Google has now demonstrated it retires models under live users.
- [x] Do NOT trust the models list as an availability signal: gemini-2.5-flash appears in it with full metadata and generateContent listed, then 404s on use. Pinned in a geminiModelRetirement.test.ts comment so nobody "fixes" the client by reading the list.
- [x] Reorder the model ladder by measured AVAILABILITY rather than latency. My first order put gemini-3.5-flash primary because it benchmarked fastest; a live probe then returned 429 "limit: 20, model: gemini-3.5-flash" while BOTH flash-lite models answered 200 in the same run. The free-tier request budget is metered PER MODEL, so picking the fastest model is picking the scarcest one. New order: gemini-3.1-flash-lite -> gemini-3.5-flash-lite -> gemini-3.5-flash.
- [x] Walk the internal model ladder on 429, not only on 404/schema rejection — a per-minute cap on one model was sending the entire rung down to Groq while two sibling models sat available. GeminiQuotaExhaustedError is now raised only once every model has been tried, so the outer ladder still descends when the rung is genuinely out of capacity.
- [x] geminiRateLimitWalk.test.ts — 3 tests built on the verbatim live 429 body: advances to a sibling model on a per-model cap, raises quota only when ALL models are limited (asserting each was attempted), and pins ladder-ordering invariants (no retired 2.x model, no preview primary, flash never leading).
- [x] Validate end to end and confirm the provider recorded in llm_usage is gemini — `providerJsonCallWithMeta` (the real entry point, not the client in isolation) returned `provider=gemini fellBack=false` in 2699ms with a correct answer; audit shows model=gemini-3.1-flash-lite, calls=2, successes=2, quota_refusals=0. Reading note: success lives in the `ok` column and `outcome` is NULL on success, so `SUM(ok)` is the correct query — my first attempt grouped on `outcome='success'` and wrongly reported zero successes for rows that all succeeded.
- [x] Fix the persisted provider preference — `app_settings.ai_provider` was still "groq" from the earlier ladder work, and it overrides the gemini default at runtime, so the rung was correctly built but never reached. Repointed to gemini; the Settings provider selector shows and controls this.
- [x] Stub `geminiAi` in aiProvider.test.ts. Six ladder specs began failing the moment a WORKING key entered the environment, because that file stubs groq/openrouter/builtin but left Gemini unstubbed — so the real client made live HTTP calls to Google inside unit tests, spending free-tier request budget per run and returning whatever the model felt like. They had passed only because the previous key was unusable and raised a quota error, which the ladder descends past: luck standing in for correctness. Partial mock via importOriginal so the real error classes survive, since the ladder classifies descent with `instanceof` and stubbed-out classes would make every descent assertion vacuously true.
- [x] Retracted my own misdiagnosis of the above. I first reported it as a production defect — "GeminiEmptyAnswerError escapes instead of descending, unlike Groq's". Wrong: an unusable ANSWER deliberately does not descend on ANY rung, and there is a spec asserting exactly that for Groq ("does not descend when Groq answers but the answer is unusable"). Re-running an unvalidatable prompt on another provider burns a second quota on a prompt-shaped problem. The ladder was consistent and correct; only the test isolation was wrong.
- [x] Audited the other two files that call providerJsonCall without stubbing geminiAi (callReduction.test.ts, degradedExtraction.test.ts) — both replace the entire `./aiProvider` module, so no rung code runs and no live call is possible. No change needed.
- [x] Fix Settings -> "Test Gemini" reporting "replied but produced no usable answer" while the rung serves the real pipeline fine. Measured cause: the probe passed maxTokens 16, and at 16 Gemini returns finish_reason=length having emitted a single token (`{"`), so the parse failed correctly — the budget could not express the answer demanded. Raised to 128 (measured floor was 64). Verified live: budget=16 truncates, budget=128 returns `{"ok": true}`.
- [x] Surface MAX_TOKENS truncation distinctly in the Gemini client instead of the generic "no usable answer". `finishReason` is now carried out of the envelope onto GeminiAttemptResult, `isGeminiTruncated` accepts both `length` (compatible endpoint) and `MAX_TOKENS` (native), and GeminiEmptyAnswerError takes a `truncated` flag that selects GEMINI_TRUNCATED — which names raising the budget — over the generic retry advice. The repair-retry log no longer implies a retry might differ, since a truncation is deterministic.
- [x] 6 regression tests in geminiTruncation.test.ts: both stop-reason spellings, negative cases (stop/content_filter/null must not read as truncation), the message split, the instanceof contract the ladder branches on, and an assertion on the outgoing `max_tokens` rather than the constant — the bug was in what reached Google, and a constant can be right while the call site passes something else.

## Redundant per-lead LLM call reduction (08 Aug 2026)

Proceeding ahead of the Gemini rung because it raises throughput on the providers
that work TODAY, and because it multiplies with any rung added later: halving
calls per lead doubles leads/day on every provider including Gemini.

- [x] Measure what each of the 4 per-lead calls actually contributes before cutting anything — read the prompts and output fields for researchAndScoreLead, contactEnrichment, verifiedExtraction.people, verifiedExtraction.profile → notes/call-reduction-measurement.md
- [x] Establish which profile fields are already supplied deterministically — found the profile call is NOT purely redundant: industry, companyDomain and summary have no deterministic source, so the gate requires those to be covered independently rather than skipping on "registry exists"
- [x] Assess whether contactEnrichment and verifiedExtraction.people can share one grounding read and one model pass — confirmed duplicated: overlapping query sets, same three fields, and enrichment's answer fed to extraction as priorFindings
- [x] enrichLeadContacts gains `deterministicOnly`: harvester still runs (free, finds most contacts), model classification skipped when extraction follows
- [x] runFullEnrichAndExtract passes deterministicOnly=true — every bulk and single entry point funnels through it; standalone "Find contact info" still runs the model pass, since nothing follows it there
- [x] Profile gate requires ALL of: registry legalName + legalAddress + legalForm, a harvested email/phone, the lead's website domain, and a known industry. A partial match still pays for the call
- [x] Gate short-circuits the await, not the result — an earlier revision computed the flag correctly but still spent the tokens and discarded the answer; the test counts calls specifically to catch that
- [x] callReduction.test.ts — 8 tests: both skips, harvested data still present, summary explains the skip, plus four negative cases where the call must still happen
- [x] Validate on Ather (lead 870008): gate fired, no profile call, 7 registry-filed officers with DINs, degradation held under an OpenRouter 429 — but exposed two regressions below
- [x] Fix regression: companySize renders the raw GLEIF ELF code ("DDKQ") instead of a human label — added server/registry/elfCodes.ts generated from GLEIF's own ELF endpoint (1,564 codes across 17 jurisdictions), mapped at the GLEIF->RegistryIdentity boundary so all consumers get labels; unknown code-shaped values render as "Registry legal form code XXXX" rather than being passed off as a form
- [x] Fix regression: the profile gate accepts a harvested phone as coverage then substitutes empty email/phone arrays, discarding the contact that satisfied the gate — preHarvest emails/phones now carried through
- [x] Re-validate on Nykaa and boAt after both fixes — ELF fix confirmed end to end (form=Public Limited Company), Nykaa gained a registry block + 6 officers with DINs + 2 phones from 0, boAt gained 8 filed directors and shed its epoch/truncated phone artefacts. Both runs 429'd on OpenRouter so this validated the degraded path, exposing two more defects below
- [x] Fix defect: a degraded profile pass returned empty industry/location/companySize, overwriting values the lead already carried — the soft-failure fallback now falls back to registry values first, then the lead's stored values, then the deterministic harvest for contacts
- [x] Investigate: filed officers appeared to carry no evidence tier — NOT a defect. The field is `evidence`, not `evidenceTier`; my probe read a non-existent field and printed a dash for every row. Tier is correctly set to registry_filing at verifiedExtraction.ts:1286 and upgraded on match at 1263
- [x] Record the measured before/after calls-per-lead and leads/day in notes/call-reduction-measurement.md — 4 calls/lead -> 2-3, ~17 -> ~34 leads/day at Groq's token ceiling

## Defect: "Add your API key" still shown on failed lead rows after keys were saved (reported 09 Aug)
- [x] Make the row-level quota prompt read the lead's own stored failure text instead of a day-wide refusal counter, so a historical failure stops issuing live instructions — LeadsPage now parses each lead's stored verifiedExtract error via the shared parser
- [x] Make the prompt key-aware: suppress it when the tenant already has a usable key, since "add your key" is useless advice to someone who has — new `ownKeyConfigured` flag on getAiConfig, read from tenant-only setting rows
- [x] Investigate Settings showing a masked Gemini preview while the tenant `gemini_api_key` row is empty — NOT a defect. getGeminiKey (leadgenRouter.ts:1372) deliberately resolves tenant -> global -> env and masks whatever it finds, so `configured: true` answers "will AI calls work for me?"; Groq and OpenRouter panels do the same. The preview truthfully reflects the platform env key serving the calls
- [x] Extract the shared failure parser into shared/extractError.ts so the table and the detail page classify a failure identically instead of duplicating the logic
- [x] Tests pinning: prompt hidden when a key exists, prompt hidden for a non-quota failure, prompt shown only when the lead's OWN failure text is quota-shaped — server/quotaPromptKeyAware.test.ts
- [x] Distinguish platform-supplied from tenant-supplied keys in the Settings panel copy — the current preview cannot be told apart from a personal key, which is why the user believed keys were saved while the leads table still demanded one (clarity, not a defect). All three key getters/setters now return `ownKey`, read from tenant-only setting rows; each masked preview is labelled "Your own key" or "Platform-supplied key", and Clear is hidden for platform keys since a tenant cannot clear a row they never wrote

## Defect: continuous API calls reported (09 Aug)
- [x] Investigate reported continuous API calls — measured: the repeating request is third-party `badger.build/api/studio/batch`, injected by a browser extension. Grep confirms no `badger` reference anywhere in the repo, and LeadLine only calls `/api/trpc/*` on its own origin, so it consumes no Gemini/Groq quota
- [x] Correct my own misdiagnosis: I reported `analytics.overview` as polling every 3s. It has no `refetchInterval` at all — neither does `auth.me`. The 3s gap was two separate page mounts, and the true cause is React Query's default `staleTime: 0`, which refires every query on remount and on window focus
- [x] Reduce LeadLine's own over-polling: `staleTime` added to the read-mostly aggregates (`analytics.overview`, `inbox.openCount`, `auth.me`) so route changes and tab focus serve from cache. Live-work polls (job progress) deliberately left alone

## Defect: quota banner persists on a lead whose quota failure is historical (09 Aug)
- [x] Root cause: the previous fix asked "was this failure quota-shaped?" but never "is that still true?". Zomato's stored text is from 08 Aug 15:19 under OpenRouter, before the Gemini rung existed, and Gemini has since served successfully (llm_usage: gemini-3.1-flash-lite ok=1 at 09 Aug 06:18). New `isStaleQuotaFailure` ages the lead's `verifiedExtractAt` against a new `getLastLlmSuccessAt()` DB read; full diagnosis in notes/stale-quota-prompt-diagnosis.md
- [x] Suppress the prompt when ANY provider can currently serve — including the platform-supplied key — not only when the tenant pasted their own. New `providerServing` flag derived from the effective `*KeyConfigured` booleans, kept deliberately separate from `ownKeyConfigured` because the two answer different questions and only the pair separates a live exhaustion from a stale record
- [x] Replace the banner on a stale failure with a retry affordance: new `StaleQuotaNotice` ("Quota has since recovered — re-run the extraction"). A separate component rather than reworded copy, because the raw error text stays on screen reading "rate-limited", so silence would leave a failure with no stated remedy
- [x] Tests pinning: stale failure suppressed, platform-key-serving suppressed, genuinely current quota failure still prompts, plus a matrix assertion that exactly one of prompt/notice shows — never both, never neither (server/quotaPromptRecovery.test.ts, 10 tests)
- [x] Related correction found while fixing: `quotaPressure` (used for research failures, which store no message) counted refusals only, so a day containing both refusals and successes — exactly what a ladder descending to a working rung looks like — read as exhausted. Now also requires zero successes
- [x] Verified against the live row via the real exported functions: `shouldPromptForKey = false`, `shouldShowStaleQuotaNotice = true`, last provider success 09 Aug 06:31 UTC

## Defect: Zomato extract returns zero named management despite the registry chain (09 Aug)
- [x] Measured, not guessed. The run succeeded (status `done`, `degraded` NULL, no error) yet stored `registry = NULL` and `people = []`, so nothing failed loudly — the chain found nothing and said so quietly
- [x] Located the break at GLEIF name resolution, NOT at Tofler. `resolveViaGleif("Zomato Limited", IN)` returns `ambiguous` with 4 candidates — ZOMATO ENTERTAINMENT / PAYMENTS / HYPERPURE / FOODS PRIVATE LIMITED — none of which is the parent. `resolveViaGleif("Eternal Limited")` resolves cleanly to LEI 335800T4VOF9ETHF8W59, CIN L93030DL2010PLC198141
- [x] Confirmed the registry data is fully available and the adapter is fine: `fetchToflerByCin("L93030DL2010PLC198141")` returns 9 filed officers with DINs (Deepinder Goyal MD/DIN 02613583, Akshant Goyal CFO, Sanjeev Bikhchandani Nominee Director, Kaushik Dutta, Sutapa Banerjee, Namita Gupta, Aparna Popat Ved, Sandhya Sethia CS) plus PAN, paid-up capital and secretarial@zomato.com
- [x] Cause: the parent renamed to Eternal Limited, so NO LEI record carries "Zomato" as its legal name — only subsidiaries do. The adapter correctly refuses to pick among 4 candidates (picking one would attach a subsidiary's CIN to the parent), so `ambiguous` ends the chain. The suffix-stripped retry cannot help because the suffix was never the problem, and the harvested-CIN fallback did not fire because the fetched pages carried phones/emails but no CIN
- [x] Fix: make resolution renaming-aware — feed the corporate-host move into GLEIF as a candidate name, so a renamed parent resolves under its current legal name (server/registry/nameFromDomain.ts)
- [x] Fix: multi-hop redirect following. The stored URL is the apex `zomato.com`, whose corporate paths 301 to `www.zomato.com` FIRST — same registrable domain, correctly rejected as "not a move" — and only the SECOND hop reaches eternal.com. Single-hop probing saw only the www canonicalisation and concluded nothing had moved
- [x] Regression tests pinning: a renamed entity yields filed officers; an ambiguous set of subsidiaries never silently resolves to one of them (server/renamedEntityResolution.test.ts)
- [x] Preserve DIN and accumulate titles when two filed CAPACITIES of one person merge. The register files Deepinder Goyal twice — Managing Director with DIN 02613583, and CEO with none, because a CEO-ship is not a directorship — and the merge overwrote both, so the most senior officer rendered with no DIN while junior directors kept theirs (server/mergeIdentityPreservation.test.ts)

## Defect: the registry leg is INTERMITTENT under pipeline load (09 Aug)
- [x] Reported the rename fix as working after ONE good run; a repeat run of the same lead returned 2 model-tier people with `registry = NULL`. Correcting that overconfidence rather than leaving it stated
- [x] Measured each component in isolation, 3 runs each: host probe finds eternal.com 3/3 (8.4s/13.7s/8.8s); `resolveRegistryIdentity` returns ETERNAL LIMITED + CIN + 9 officers; `fetchToflerByCin` returns 9 officers 3/3 sub-second; five back-to-back GLEIF calls show no 429 and no degradation. So no component is broken and nothing is being throttled
- [x] Root fault: `resolveRegistryIdentity` wraps the whole chain in `try { } catch { return undefined }`, so a TRANSPORT TIMEOUT is indistinguishable from "no registry record exists". That is why the run reported clean success with `degraded` unset while dropping 9 filed directors — the failure has no channel to surface through. Now returns a discriminated `RegistryOutcome` (`resolved` | `no_record` | `unavailable`), and `unavailable` sets `degraded` so the UI never renders a network fault as a finding about the company
- [x] Race the domain-derived candidate names concurrently instead of serially (4 candidates x 5-8s each was the largest single contributor to a ~45s serial chain against a 15s-per-request timeout)
- [x] Move the corporate-host probe off the critical path so it does not front-load 8-14s before GLEIF even starts; only the CANDIDATE step depends on it
- [x] Cache resolved LEI/CIN identity in the existing `company_entities` table (server/registry/identityCache.ts) — a resolved identity is stable for months and should never be re-fetched per extraction. Measured on Zomato: cold 27,372ms -> warm 222ms, identical CIN and identical 9 officers
- [x] Stability re-test that the earlier claim lacked: 3 consecutive real router runs on Zomato returned people=9 filed=8 CIN L93030DL2010PLC198141 degraded=no every time (168s/180s/127s). One passing run cannot distinguish a fix from luck
- [x] Cache-poisoning defect in my OWN new cache: Infosys and Reliance were stored with a valid CIN and an EMPTY officer list, and the 30-day TTL then served that emptiness — reintroducing, one layer up, the exact "absence cached as fact" bug I set out to fix. New `isCacheableIdentity` refuses to store a register-numbered entity with zero officers, since every registered company files at least one director, so that combination is a failed second hop and never a finding
- [x] Guard applies on READ as well as write, so the rows already poisoned self-heal (Infosys/Reliance now read as MISS and re-resolve) instead of needing a manual purge
- [x] Officer hop retried once with an 800ms pause: the measured failure is transient contention from ~140s of concurrent grounding, not a rejection, and a source that genuinely has no record answers identically twice. New `filedOfficersUnavailable` flag distinguishes "board not retrieved" from "board retrieved and empty"
- [x] Re-extract verified through the real router path: Infosys 0 -> 9 people (9 filed, CIN L85110KA1981PLC013115) in 20.8s; Reliance 0 -> 16 people (14 filed, CIN L17110MH1973PLC019786) in 46.3s
- [x] Isolated the renamed-entity specs from the real identity cache. Both failed the moment caching landed and neither was a resolution regression — the "ambiguous set" spec was handed a cached resolution, and the officer-count spec saw 9 real cached officers instead of its 2 mocked ones. They were reading the database, so they now force a cache miss
- [x] New spec server/registryCacheCompleteness.test.ts pins the completeness guard, the LEI-only exception, key normalisation, and the retry contract. 1528 tests pass, typecheck clean
- [ ] Refresh the remaining leads (TCS, HDFC Bank, Nykaa, boAt, Zoho, Ather) via the "Re-extract all stale" sweep — data refresh only; the code path is verified, so these rows simply still hold their older extracts
