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
- [ ] HANDED TO USER: the true cross-process duplicate-ping race (dev server vs cron) cannot be reproduced in a unit test, because the in-process `inFlight` lock makes a second same-process drain return "busy". Please confirm on the published site that finishing one large import produces exactly one notification.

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
- [ ] BLOCKED, NOT VERIFIED: end-to-end proof that typing a company name yields real populated data. A live run through the real pipeline (Zoho Corporation) created the row and flipped it to extracting, but every LLM call returned HTTP 412 `{"code":9,"message":"your account has hit a usage exhausted"}` across 4 retries, so extraction ended `failed` with all fields null and `extractLen: 0`. This is an account LLM-quota limit on the same proxy the pre-existing Extract verified button uses, not a defect in this change. Must be re-run once LLM credit is restored.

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

- [ ] Re-run one Add Lead with a company name and confirm the row fills with real data. Re-probed the
      LLM proxy again just now (`scripts/llm-quota-probe.mts`): still `HTTP 412
      {"code":9,"message":"your account has hit a usage exhausted"}`. Every extraction path — the new
      name-only Add Lead, the pre-existing Extract verified button, bulk extraction — depends on that
      one proxy, so all of them fail identically until credit returns. What to check afterwards: add a
      lead, expect EXTRACTING… for roughly 40s, then Contact / Industry / Location populated. If it
      shows FAILED instead, send me the row and I will trace it.
- [ ] Confirm exactly one completion notification for a large import on the published site. The
      duplicate-ping guard is unit-tested and mutation-tested, but the real race is cross-process
      (dev server vs cron worker) and cannot be reproduced in-process, because the `inFlight` lock
      makes a second same-process drain return "busy".

## Feature 30: Multi-provider AI layer with model selection (user request)

Goal: stop depending on a single paid proxy. Route Info Extraction and Research through 3-4
selectable models (free tiers first), with capability-aware routing and automatic failover.

- [x] Provider registry (`server/aiProviders.ts`): OpenAI-compatible adapters for Groq, Cerebras,
      Manus built-in proxy, and OpenRouter — each declaring base URL, key env var, and capabilities
- [x] Capability metadata per provider/model: `strictSchema`, `toolUse`, `webSearch`, contextWindow,
      RPM and RPD limits, plus a `trainsOnData` flag so privacy-unsafe tiers can be excluded
- [x] Capability-aware routing: never send `strict: true` to a provider without constrained decoding,
      never send `web_search` to a provider that lacks it — skip the candidate instead of trusting it
- [x] Failover chain on 412 / 429 / 5xx: walk the priority list, record which provider served the call
- [x] RPM throttle so the parallel enrichment passes (`Promise.allSettled` in contactEnrichment,
      `mapWithConcurrency` in verifiedExtraction) cannot trip per-minute limits
- [x] Task-to-model routing table with independent choices for `extraction`, `research`, `scoring`,
      `outreach` — extraction/research default to free tiers, scoring keeps the strongest model
- [x] CORRECTED, no work needed: I planned to split `web_search` + `json_schema` calls into two
      passes. Auditing all 13 `invokeLLM` blocks by brace-matching (see /home/ubuntu/callsite-audit.md)
      shows **no call site binds both** — the pipeline already separates 4 gather calls (web_search,
      free text, model hardcoded to gemini-3-flash-preview) from 8 shape calls (strict json_schema,
      no tools, no model field). The two-pass design I proposed is already the existing architecture.
- [x] Route the 8 schema-only calls, which currently send no `model` at all and silently inherit the
      proxy default, through explicit task-based model selection
- [x] Handle the non-function `{ type: "web_search" }` tool shape properly instead of the current
      `as never` cast, since each provider expresses web search differently
- [x] Short-circuit 412 in the retry path — non-retryable statuses now fail fast and carry the HTTP
      status on the thrown error so the router can classify quota vs transient failures
- [x] Persist model preferences in `app_settings` (`ai_route_preferences`), sanitised against the
      registry on read, cached for 5s, with the default chain always appended as failover depth
- [x] Settings page `/ai-providers`: per-task model dropdowns, provider health cards (key set / no key,
      free-vs-paid, no-training-on-data), live per-model minute/day usage and cooldown reason, and a
      per-model "test" button that pins the single route so a pass cannot be faked by failover
- [x] Clear degradation message naming the real cause when every provider is exhausted — the router
      raises an AggregateAiError listing each attempted route and its reason
- [x] Vitest coverage: capability filtering, failover order, throttle behaviour, routing persistence,
      preference sanitisation/merging, and privacy-flag exclusion (563 tests passing)
- [x] GROQ_API_KEY and OPENROUTER_API_KEY supplied and verified live (server/aiProviderCredentials.test.ts
      pins each route so a green result cannot be produced by failover); 3 of 4 providers now keyed
- [x] CORRECTED: `meta-llama/llama-3.3-70b-instruct:free` had been retired by OpenRouter (404 "unavailable
      for free"). Queried the live model list, smoke-tested the candidates, and replaced it with three
      confirmed free slugs — gpt-oss-20b:free, nemotron-3-super-120b:free, gemma-4-26b:free — all of which
      advertise structured outputs, unlike the dead Llama entry
- [x] CORRECTED: web search is not portable across providers. Groq rejects `{type:"web_search"}` with a
      400 and needs `{type:"browser_search"}`; OpenRouter uses `plugins:[{id:"web"}]`. Replaced the
      single boolean capability with a per-provider `webSearch` strategy, verified by direct probe
- [x] BUG: `callOpenAiCompatible` built its request body from an allow-list and silently dropped the
      `plugins` block, so OpenRouter answered from memory instead of searching — it invented a founder.
      Plugins are now forwarded
- [x] BUG: reasoning models return `content: null` with the text in `message.reasoning`, which read as
      "no research data". Added a reasoning-aware message reader and routed all free-text call sites
      through it
- [x] Token-per-day accounting in the throttle: Groq's 200k TPD (not its request count) is the binding
      limit, and it was reached during testing. The router now bills a local ledger from each response's
      `usage.total_tokens` and fails over before entering a reserve, instead of crashing into the cap
- [x] BUG (found by user from the OpenRouter dashboard): OpenRouter's `web` plugin is billed ~$0.005/call
      even on `:free` slugs, so the OpenRouter research rung silently spent real money against a zero
      balance. Isolated with a controlled pair — same slug and prompt, plugin off = $0.000, plugin on =
      $0.005. Remove OpenRouter from every chain that requires web search
- [x] Add a `billsForWebSearch` flag to the registry and make the router refuse to attach a billable
      search mechanism unless the caller explicitly opts in, so this cannot recur silently
      (shipped as `ProviderSpec.webSearch.billed` + `approxCostUsd`, enforced in `adaptRequest`:
      a billed candidate returns null and the chain fails over rather than dropping the search and
      answering from memory, which would look sourced without being sourced)
- [x] Surface the paid-search distinction in the AI Providers UI so a route's cost is visible before it
      is selected
      (`providerHealth` now returns a `search` descriptor; OpenRouter shows a red
      "SEARCH BILLED ~$0.005/CALL" badge while Groq/Manus show "search included". Pinned by
      server/providerHealth.search.test.ts, incl. a case asserting billing stays independent of
      `freeWithoutCard` — the correlation between those two was what hid the original bug)
- [x] Tests: assert no research route bills for search, and that the router omits the plugin rather than
      paying when the only remaining search-capable provider is a billing one
      (server/aiRouter.paidSearch.test.ts — 6 cases incl. chain-depth guard and "opt-in flag never
      reaches the outgoing body")
- [x] Report the real provider errors when research cannot run, instead of "no research data available.
      Run Find Contact Info first" — that message blamed operator error for what was actually every
      provider being quota-exhausted, and downstream code then crashed on undefined

## Feature 31 — web grounding as an interface (Tavily rung)

Context: Groq's TPD is ORGANISATION-wide, so a second Groq model adds no headroom against a token cap.
Depth has to come from a different provider. OpenRouter's search is billed, so the free-search rung is
Tavily (1,000 credits/month, no card). Per the user's design note, the two rungs are NOT the same
operation and must not be modelled as one: Groq searches server-side inside its inference loop, while
Tavily is retrieve-then-prompt. The shared interface is "answer this query with web grounding"; each
rung fulfils it its own way.

- [x] `server/webGrounding.ts`: a `groundedAnswer(query)` interface with two implementations —
      provider-side passthrough (Groq `browser_search`) and retrieve-then-prompt (Tavily fetch, stuff
      results into the prompt, call a free non-search model)
- [x] Tavily client reading `TAVILY_API_KEY` from env, with an explicit missing-key error so the rung
      reports why it was skipped rather than failing opaquely
- [x] Return citations from both rungs in one shape, so extraction sees sources regardless of which
      rung served the answer
- [x] Instrument tokens per rung. Hypothesis worth testing rather than assuming: Groq's iterative
      search loop re-feeds results through the model each cycle, so a single stuffed Tavily prompt may
      be CHEAPER — which would make it a better default tier than a last-resort backstop
      (confirmed and it decided the chain order: 90,775 vs 2,026 tokens, 44.8x — the cheap rung leads)
- [ ] Measure the extraction-quality gap between rungs on the same lead, rather than assuming
      provider-side search wins
- [x] Route research through the grounding interface and give the chain a non-Groq rung
      (Tavily retrieval is the non-Groq half; the reader is still Groq, so token depth beyond
      Groq's org-wide TPD remains unsolved — tracked by the BYO-key item in Feature 32)
- [x] Vitest: rung selection, missing-key skip, citation normalisation, and no billable path
- [x] Surface the rungs and their measured cost in the AI Providers UI
- [ ] Verify from the published site that free providers are not blocking Cloud Run data-centre IPs

## Feature 32 — measure before scaling search infrastructure

Context: a projected 30k searches/month was being used to justify self-hosted SearXNG on an Oracle
Always Free VM. The measured rung comparison showed the token budget breaks roughly 10x harder than
the search budget, and the volume figure was an estimate with nothing counting behind it. Decision:
instrument and cache first, revisit SearXNG when a real number exists.

- [x] `grounding_usage` table recording rung, tokens, credits, ms, provider/model and errors
- [x] `research_cache` table keyed by normalised company identity with TTL
- [x] Usage helpers that never throw, so measurement cannot break the thing it measures
- [x] Record usage from every rung inside the grounding chain, failures included
- [x] Record cache hits as a zero-rung row so cache leverage is visible in the same table
- [x] Normalise company identity into a cache key: domain when known, else slugged name + region
- [x] Cache the final research output, not raw search hits, so a hit saves tokens AND credits
- [x] Bypass/refresh path so stale research can be forced to re-run
- [x] Vitest: usage recording never throws, key normalisation, TTL expiry, hit accounting
- [x] Surface per-rung searches/tokens and cache savings in the AI Providers page
- [ ] Re-examine SearXNG vs BYO-key once a week of real usage data exists

## Bug: "AI returned an unexpected response" on Generate with AI (03 Aug 2026)

Root cause: `openai/gpt-oss-20b:free` on OpenRouter accepted a strict JSON schema, returned HTTP 200
with `finish_reason: "stop"`, and answered with a markdown table. The registry claimed it supported
strict schemas, so the router trusted the 200 and handed unusable output to the caller.

- [x] Reproduce and capture the raw provider response rather than guessing at the cause
- [x] Probe every OpenRouter free slug for real strict-schema compliance
- [x] Correct `strictSchema: false` for `openai/gpt-oss-20b:free`
- [x] Remove the non-compliant slug from the extraction chain; keep verified slugs as depth
- [x] Treat a schema-violating 200 as a rung failure in `invokeAI` so the chain fails over
- [x] Bill tokens burned by a rejected response so the throttle ledger stays honest
- [x] Replace the generic "try again" error with routes tried and the likely quota cause
- [x] Vitest: failover on unparseable JSON, on missing required fields, no-op without a schema
- [x] Vitest: registry neither advertises nor routes the non-compliant slug for schema work

## Feature 33 — route every web-research path through the metered cheap rung

Measured: provider-side search costs ~90,775 tokens/call vs ~2,026 for retrieve-then-prompt.
`generateProductDetails` and `contactEnrichment` called `invokeAI({ webSearch: true })` directly,
which pinned them to the expensive rung and left them invisible to `grounding_usage`.

- [x] `generateProductDetails` research pass calls `groundedAnswer`
- [x] `contactEnrichment`'s three research passes call `groundedAnswer`
- [x] Both keep rung citations attached to the prose so summaries stay sourced
- [x] Add `llama-3.1-8b-instant` as a cheap pre-filter rung so the unused 500k/day quota gets used
      (own rung `retrieve-then-prompt-8b`, pinned via explicit `routes` so 8B stays unreachable
      through the shared extraction chain, where it would break strict-schema work)
- [x] Accept the 8B answer only when it clears `looksUsable` (cites a numbered source, not trivially
      short) — the small-model failure mode here is fluent prose that ignores the retrieved text
- [x] Charge a rejected pre-filter's tokens and credit to the meter, so the cheap rung is not
      recorded as free when it escalates
- [x] Pre-filter ON for product research and enrichment (notes feeding a later strict extraction);
      OFF via `skipPrefilter` for `verifiedExtraction`, whose output is shown as verified data and
      whose key distinction (active vs resigned director) is what a small model flattens
- [x] Vitest: both migrated call sites route via grounding, not via direct provider-side search
      (server/groundingRouting.test.ts pins the per-call-site pre-filter decision too)
- [x] Verify live that a research run now writes `grounding_usage` rows — one comparison run wrote
      three rows: 8B pre-filter 2,113 tokens / 4.6s, 70B reader 2,232 / 10.2s, provider-side
      36,292 / 12.5s. The AI Providers table shows all three rungs in chain order.
## Bug: recurring daily-token exhaustion has one cause, not many (03 Aug 2026)

User asked why tokens keep running out. Read it back from `grounding_usage` instead of guessing
(`scripts/token-budget-report.ts`). All 3.9M metered tokens were spent today, and the split is stark:

| Rung | Calls | Tokens | Avg/call |
|---|---|---|---|
| `provider-side` | 11 | 3,884,072 | 353,097 |
| `retrieve-then-prompt-8b` | 6 | 10,298 | 1,716 |
| `retrieve-then-prompt` | 16 | 2,232 | 140 |

`provider-side` is **99.7%** of all token spend. Worst single calls: 830,809 / 806,530 / 608,658.
Against Groq's 200k-per-model daily pool, *one* such call exhausts the day's budget four times over.

Two distinct defects behind that:

1. The earlier measurement recorded provider-side at ~90k tokens and the chain was sized on that
   figure. Real calls run to 830k — 9x worse. Groq's `browser_search` loop re-feeds retrieved pages
   through the model each cycle, and nothing bounds how many cycles it runs.
2. `providerSideAnswer` passes `max_tokens: maxTokens` — **undefined** at every call site, since none
   of the three callers pass it. The TPM clamp added earlier only narrows a number that is already
   there (`typeof adapted.max_tokens === "number"`), so the one rung that actually needs a ceiling is
   the only one running without any.

This also explains the "exhausted every time" pattern: each exhaustion looked like an isolated
incident, but every one of them was preceded by a provider-side call in the same session.

- [x] Give the provider-side rung a hard token ceiling instead of passing `undefined`, so a single
      research call cannot consume a whole day's pool — `PROVIDER_SIDE_MAX_TOKENS` is now always sent,
      which also lets the existing TPM clamp narrow it (that clamp only touches a number already there)
- [x] Demote provider-side from an automatic chain rung to opt-in. It exists to reformulate bad
      queries on obscure companies; paying 353k tokens on average for that, automatically, is not a
      trade worth making by default when the retrieval rungs answer for 140–1,716. Gated behind
      `allowProviderSide`; no current caller sets it, so the automatic chain is retrieval-only
- [x] Correct the ~90k figure recorded in `webGrounding.ts`, `aiEngine.ts`, `contactEnrichment.ts`,
      `aiProviderRouter.ts` and `groundingUsage.ts` — five files quote it as justification, and it is
      wrong by roughly 4x on average and 9x at worst. Also corrected the two specs repeating it, the
      AI Providers page copy, and annotated `cost-model.md` / `ai-provider-findings.md` where the
      single-query sample is now explicitly marked superseded (including its stale volume arithmetic)
- [x] Vitest: provider-side always sends a bounded `max_tokens`, and is not reachable without opt-in.
      Six specs that assumed automatic escalation were rewritten rather than deleted, so they now pin
      the opt-in boundary. Mutation-checked: removing the gate or the ceiling fails the suite
- [ ] Re-run the conflict-flattening measurement once the budget is not being drained (first attempt
      today produced 0 of 5 comparable pairs — the 8B rung answered 4 of 5 and flagged a conflict
      marker in every one, but the 70B rung was starved by provider-side's spend, so the comparison
      the item actually asks for could not be made)

- [ ] Open question the measurement raised: the 8B answer omitted the source *disagreement* that the
      70B reader flagged (one registry listing an extra director). `looksUsable` cannot catch that,
      so decide whether enrichment should demand conflict reporting or accept the flattening.
  - [ ] Decide by measuring, not by preference: run both rungs over several leads whose registry data
        is known to disagree, and count how often the 8B pass silently reconciles a conflict the 70B
        pass reports. If it flattens routinely, the pre-filter must escalate on detected disagreement
        rather than be trusted for enrichment notes.

## Bug: one dead API key aborted the whole routing chain (03 Aug 2026)

Found while trying to close the blocked end-to-end extraction item, not by review. OpenRouter began
returning `401 {"message":"User not found."}` for a key that worked earlier the same day. `invokeAI`
classified 401 under "4xx means our request is malformed, so surface it rather than repeating it
elsewhere" — right for a bad schema or unknown model id, wrong for a credential failure, which is
provider-local. Net effect: a dead key on the fourth rung killed extraction while Groq, the first
rung, was healthy. That is precisely the single-provider dependency this layer was built to remove.

- [x] Split credential rejection (401/403) from malformed-request 4xx and fail over on the former
- [x] Park a credential-rejected rung for an hour so a bulk run does not re-pay the round trip per lead
- [x] Vitest: 401 walks to the next rung; 400 still aborts after exactly one call; all-401 reports
      every rung's reason (server/aiRouter.credentials.test.ts)
- [x] Re-ran the end-to-end verified extraction. It no longer aborts on the dead key — the chain now
      walks all five rungs and reports each reason — but it still failed, for two *different* causes
      the walk made visible. Both are logged as their own bugs below.

## Bug: the extraction chain is led by a rung that can never serve extraction (03 Aug 2026)

Exposed by the end-to-end re-run, whose failure now lists every rung's reason:

> groq/llama-3.3-70b-versatile: model lacks a required capability (strict schema or web search)

`llama-3.3-70b-versatile` sits FIRST in the `extraction` chain, yet extraction demands a strict
schema and the model is registered `strictSchema: false` (inherited from `NO_TOOLS`). So the leading
rung is skipped on every single extraction call — permanently. The chain effectively starts at rung 2,
and the "most faithful, lowest hallucination" model the ordering was built around never runs the work
it was placed there for.

Verified against Groq rather than assumed (scripts/groq-schema-probe.ts), because a wrong flag and a
genuine limitation look identical from the router's side. The registry flag is **correct**:

> HTTP 400 — This model does not support response format `json_schema`

Same for `llama-3.1-8b-instant`. Only the `gpt-oss-*` models accept `json_schema` on Groq. Also worth
noting: under loose `json_object` all three models returned valid JSON that *omitted required keys*,
which is exactly the failure mode strict schema exists to prevent — so downgrading extraction to
`json_object` is not a fix.

- [x] Removed `llama-3.3-70b-versatile` from the `extraction` chain, promoting `gpt-oss-20b` into the
      freed slot so depth was not lost. The model stays registered and available for schema-free work.
- [x] Added `TASK_CAPABILITIES` to `aiProviders.ts` declaring each task's hard requirements, so the
      pairing of "what a task demands" and "where a task routes" is checkable rather than an implicit
      agreement between `DEFAULT_ROUTES` and the capability gate in `adaptRequest`.
- [x] Vitest: every task chain contains only rungs capable of that task
      (`server/aiProviders.chainCapabilities.test.ts`, mutation-tested by re-adding the bad rung —
      also pins that no chain lists an unresolvable slug, that extraction keeps >=3 rungs across >=2
      providers, and that the measured Groq schema flags are not flipped without re-measuring)

### Follow-on question the fix exposed

Correcting the "leads extraction with the lowest-hallucination model" assertion to rank only among
*schema-capable* models revealed the chain is no longer ordered by faithfulness at all:

| Schema-capable model | Published hallucination rate |
|---|---|
| `manus/gemini-3-flash-preview` | 0.135 |
| `groq/openai/gpt-oss-120b` (current leader) | 0.142 |
| `groq/openai/gpt-oss-20b` | not measured |
| both OpenRouter free slugs | not measured |

So Groq leads extraction on *cost and quota*, not faithfulness — a defensible trade, but it is now an
undocumented one, and the old test's wording implied the opposite.

- [ ] Decide explicitly whether extraction should lead with Manus (0.135, more faithful, metered
      quota) or stay on Groq (0.142, free, large quota), and write the reason into `DEFAULT_ROUTES`
      so the ordering stops looking like an accident. Note the gap is small and both rates came from
      an external benchmark, not from this pipeline's own data — measuring on real leads would be
      better evidence than either number.
- [ ] Fill in the missing hallucination rates for `gpt-oss-20b` and the two OpenRouter slugs, or drop
      the field's pretence of completeness in the UI.

## Bug: `max_tokens` larger than a model's TPM is rejected outright (03 Aug 2026)

Surfaced by the same end-to-end attempt. Every JSON pass sends `max_tokens: 32768` (`JSON_MAX_TOKENS`,
raised earlier to stop truncated JSON). Groq counts *requested* tokens against the per-minute ceiling
before running anything, so on `llama-3.3-70b-versatile` (TPM 12,000) the request never executes:

> HTTP 413 — Request too large ... on tokens per minute (TPM): Limit 12000, Requested 32805

So the ceiling that was meant to prevent truncation makes the most faithful model unreachable for
exactly the JSON work it leads the chain for. The registry already knows every model's `tpm`, so the
cap should be derived per-route rather than being one global constant.

- [x] Clamp `max_tokens` per route in `adaptRequest`, derived from the registry `tpm` with prompt
      headroom reserved, so a route is never asked for more than its own ceiling can admit
- [x] Treat 413 "request too large" as a rung failure that fails over, not a fatal malformed request
- [x] Vitest: the clamp derives from the registry (not a hardcoded number) and a 413 walks the chain
      (server/aiRouter.maxTokens.test.ts)

Also measured, no code change: both Groq strict-schema models are at their 200k **daily** token
ceiling (`gpt-oss-120b` used 199,325/200,000; `gpt-oss-20b` 199,828/200,000; resets in ~3h51m). This
is genuine upstream exhaustion, distinct from the local throttle ledger — confirmed by probing Groq
directly (scripts/groq-limits-probe.ts) rather than trusting the router's own "rate limited" label.

## The OpenRouter key is dead at the account level, not the model level (03 Aug 2026)

`GET /api/v1/key` and `GET /api/v1/credits` both return `401 {"message":"User not found."}` for the
configured `sk-or-v1-f4c…` key, so the failure is not slug-specific and not caused by the routing
change. "User not found" (rather than "invalid API key") is what OpenRouter returns when the account
behind the key no longer resolves — typically a deleted key or a removed account.

- [x] Establish the scope: account-level, affecting every OpenRouter rung equally
- [x] Make the chain survive it (see the credential-rejection failover above)
- [ ] HANDED TO USER: if OpenRouter depth is still wanted, issue a fresh key at
      openrouter.ai/keys and I will swap it in. The pipeline runs without it — Groq leads every chain
      and OpenRouter only ever served as last-resort depth — so this is optional, not blocking.

## Bug: a day-long Groq exhaustion is treated as a 60-second blip (03 Aug 2026)

Isolated while retrying the end-to-end extraction. Groq reports daily-token exhaustion as
`429 ... on tokens per day (TPD): Limit 200000, Used 199325 ... try again in 3h51m35s`. Two separate
mistakes then compound:

1. `isQuotaExhausted` looks for `usage exhausted|insufficient|quota|credit`; Groq's TPD message
   contains none of those words (verified against the real body), so a day-long outage is classified
   as an ordinary rate limit.
2. ~~`parseRetryAfterMs` misreads the unit~~ — **disproved by measurement.** Two 429s were provoked
   deliberately: an RPM burst returned header `2` with message "try again in 2s", and the TPD case
   returned header `14139` against a stated `3h55m38s` (= 14,138s). The header is in **seconds** and
   `parseRetryAfterMs` is correct. Recording this because the ms hypothesis was plausible from the
   TPD case alone; the cheap RPM burst is what settled it.

Net effect of the one real bug: because Groq *does* send an accurate `retry-after`, the cooldown
length happens to come out right (~3.9h) even under the wrong label. The damage is the label itself —
the operator-facing reason reads "rate limited", which is what made the earlier extraction failure
look transient when it had hours left to run. Had Groq omitted the header, the `?? 60_000` default
would have turned a day-long outage into a 60-second one.

- [x] Classify daily-token exhaustion as quota, not as a rate limit — `isDailyTokenExhaustion` keys
      off the TPD dimension in the body and reports "daily token quota exhausted"
- [x] Fallback cooldown fits the class — `DAILY_EXHAUSTION_FALLBACK_MS` (1h) replaces the 60s default
      when a TPD 429 arrives without `retry-after`
- [x] Vitest in `server/aiRouter.dailyQuota.test.ts`, using the verbatim TPD and RPM bodies.
      Mutation-checked: neutering the classifier fails 2 of 3 ("expected 'rate limited' to match
      /quota/i", "expected 60000 to be greater than 600000"), so the tests pin the real behaviour.

## Bug: `tsconfig` excludes test files, so a dead import silently disabled a reset (03 Aug 2026)

Found while writing the TPD tests. `server/aiRouter.credentials.test.ts` imports `resetThrottle` from
`./aiThrottle`, but the module only exports `__resetThrottle`. The import therefore resolves to
`undefined`, and the call site is written `resetThrottle?.()` — so the optional-call guard turns a
broken import into a silent no-op. That test has been passing without ever clearing throttle state.

It was invisible because `tsconfig.json` sets `"exclude": [..., "**/*.test.ts"]`: the type checker
never looks at the specs that assert this codebase's behaviour. Any test can reference a
non-existent export, mistype a mock, or drift from a renamed signature and still report green.

- [x] Fixed the dead import and dropped the `?.()` guard that masked it; that spec now really does
      clear throttle state between cases (still passes, 3/3)
- [x] Brought `*.test.ts` under type checking via `tsconfig.tests.json`, which sets the `target`/`module`
      that Vitest actually transpiles specs with — that alone cleared the 6 config-only errors without
      touching a line of test logic. Folded into `pnpm check` as `tsc --noEmit && tsc -p tsconfig.tests.json
      --noEmit`, with `check:app` / `check:tests` available separately. Spec drift now fails the same
      command as app drift, so this class of silent rot cannot come back.
- [x] Fixed all genuine drift the check exposed (12 errors across 5 spec files), each against the real
      production type rather than silenced with a cast:
      `GroundedAnswer.provider` typed as `ProviderId` not `string`; `VerifiedEmail.confidence` and the
      summary's `confirmedMailboxes` / `domainOnlyEmails` restored; `templateKey` typed from the Drizzle
      enum via `InferSelectModel`; the `makeRequest` stub widened to the real `Record<string, unknown>`;
      and `createProductMock` declared with the argument it actually receives, which removed the
      type-level fiction that let `mock.calls[0][0]` index an empty tuple.
- [x] Whole suite re-run against the type-checked specs: `pnpm check` clean, 665 tests / 56 files passing.

### The drift hid a real production bug: `outputSchema` is flat, not nested

This is the payoff for type-checking the specs, and it is worth more than the 14 errors cost.

`server/_core/llm.ts` defines the contract:

```ts
type JsonSchema   = { name: string; schema: Record<string, unknown>; strict?: boolean };
type OutputSchema = JsonSchema;                                    // FLAT
type ResponseFormat = { type: "json_schema"; json_schema: JsonSchema };  // NESTED
```

So `outputSchema` carries `{ name, schema, strict }` directly, while only `responseFormat` wraps it
under `json_schema`. Three places in `aiRouter.ts` assume both are nested:

| Line | Code | Consequence when a caller uses `outputSchema` |
|---|---|---|
| 148 | `requiredSchemaKeys`: `if (!("json_schema" in rf)) return []` | Returns no required keys, so the post-flight "did the rung answer in the requested shape?" check silently passes anything |
| 211 | `requiresStrictSchema`: reads `os.json_schema?.strict` | `strict: true` is invisible, so a schema-incapable rung is considered eligible for strict work |
| 324 | `adaptRequest`: `body.response_format = rf` | Sends a flat `{name, schema, strict}` as `response_format`, which is not the shape the OpenAI-compatible API accepts |

The three compound in the worst direction: a caller passing `outputSchema` gets strict-schema
enforcement dropped *and* a malformed request body. `aiRouter.test.ts` "detects strict schemas passed
via the outputSchema alias" passes only because it feeds the nested shape the type forbids — the spec
was pinning the bug rather than the contract.

No production caller uses `outputSchema` today (all go through `responseFormat`), so this is latent
rather than live — but it is a trap primed for the next caller.

- [x] Handle both flat `OutputSchema` and nested `ResponseFormat` at all three sites, via a single
      `jsonSchemaOf` normaliser; `adaptRequest` now wraps a flat schema before putting it on the wire
- [x] Corrected `aiRouter.test.ts` to feed the flat shape the type mandates, and moved the wire-shape
      assertion to the right boundary: `adaptRequest` passes the schema through untouched, while
      `callOpenAiCompatible` is what wraps it into `response_format`. Kept a separate case for the
      legacy nested form so the tolerance is pinned rather than assumed
- [x] Vitest in `server/aiRouter.outputSchema.test.ts` — wire shape, capability gating, and
      required-key enforcement. Mutation-checked: making the normaliser ignore the flat form fails 2
      of 3 (dials the schema-incapable rung; accepts a response missing a required key)

### What type-checking the specs exposes (measured, not estimated)

Ran against a throwaway `tsconfig.withtests.json` so the build config stayed untouched. 20 errors,
and they split into two groups with very different value:

**Genuine drift — the spec asserts a shape the code no longer has (worth fixing):**
- `verifiedExtractRouter.test.ts`: builds `VerifiedEmail` literals missing the required `confidence`
  field, and a summary object missing `confirmedMailboxes` / `domainOnlyEmails`. The production type
  gained fields and this spec never followed.
- `perProductSentiment.test.ts`: passes a bare `string` where Drizzle expects the `templateKey` enum.
- `productOptionalFields.test.ts`: indexes `[0]` of an empty tuple and casts `undefined` to a record.
- `multiQueryDiscovery.test.ts`: mock signature narrower than the real `dataApi` helper
  (`Record<string, string>` vs `Record<string, unknown>`).

**Config-only noise — nothing to do with correctness:**
- `researchCache.test.ts`, `templateEngine.test.ts`: `Set`/regex iteration needs a newer `target`.
- `webGrounding.test.ts`: top-level `await` needs a newer `module`.
  These pass under Vitest because esbuild transpiles with different settings than `tsc` uses here, so
  including specs also means giving them a `target`/`module` that matches how they actually run.

## Local development environment (03 Aug 2026)

- [x] Document running the project from a fresh GitHub clone (`docs/running-locally.md`)
- [x] Document self-hosting outside Manus, incl. what breaks (`docs/self-hosting.md`)
- [x] Add `server/_core/localDevAuth.ts` — env-gated local sign-in, since Manus OAuth cannot
      complete on `http://localhost` (`Secure` cookies + unregistered redirect URI)
- [x] Wire the fallback into `createContext` so it never overrides a real session
- [x] Add `pnpm seed:dev-user` (`scripts/seed-dev-user.mjs`), idempotent, refuses non-local databases
- [x] Pin all three safety gates in `server/localDevAuth.test.ts` (9 specs, mutation-checked)
- [ ] Replace the Manus Maps proxy with a direct Google Places key so verified discovery works locally
- [ ] Provide a local cron substitute for the Heartbeat-driven jobs (follow-ups, imports, bulk queues)
