# LEADLINE — How The Project Works

This document describes the actual runtime behaviour of the application as it exists in
this repository. It is written from a reading of the source, not from the original
specification, so where the two diverge this file follows the code. Section 12 lists the
parts that are built but unproven, because a workflow document that omits its own gaps is
not much use to whoever operates the system next.

---

## 1. What the system is, in one paragraph

LEADLINE is a single-tenant-per-account lead generation pipeline. An operator defines a
**product** (what they sell, and to whom), the system **finds or imports candidate
companies**, **researches and scores** each one against that product, **extracts contact
detail with verification gates**, **generates and sends outreach** through Resend, then
**tracks replies, follow-ups and pipeline stage** until a meeting is booked or the lead is
closed. A separate **company register lookup** surface answers a different question —
"what does an official register actually say about this company" — and deliberately never
substitutes web guesswork when a register has nothing.

The organising principle throughout the code is *provenance*: almost every stored fact
carries where it came from and how strongly it is attested, and the UI is built to show
that rather than flatten it into a confident-looking value.

---

## 2. Stack and shape

| Layer | Technology | Where |
|---|---|---|
| Client | React 19, Tailwind 4, wouter routing, shadcn/ui | `client/src` |
| Transport | tRPC 11 over `/api/trpc`, superjson | `client/src/lib/trpc.ts`, `server/_core/trpc.ts` |
| Server | Express 4 (single process) | `server/_core/index.ts` |
| Database | MySQL/TiDB via Drizzle ORM, 16 tables | `drizzle/schema.ts` |
| Auth | Manus OAuth, session cookie, `protectedProcedure` | `server/_core/oauth.ts`, `context.ts` |
| Mail | Resend (send + inbound webhook) | `server/emailSender.ts`, `server/resendWebhook.ts` |
| AI | Self-hosted Ollama + SearXNG by default; Manus built-in LLM as the alternative | `server/aiProvider.ts`, `server/selfHostedAi.ts` |

The whole application runs as **one web-server process**. There are no background workers.
That single constraint explains most of the architectural decisions described in section 7.

---

## 3. Screen map

Thirteen routes, all behind authentication except the 404:

| Route | Page | Purpose |
|---|---|---|
| `/` | Command Centre | Funnel, counts, recent activity, entry points |
| `/products` | Products | Define what you sell and the ICP that follows from it |
| `/leads` | Leads | The working table: filter, bulk-select, discover, import |
| `/leads/:id` | Lead Detail | The densest surface — research, verified extract, outreach, sequence |
| `/lookup`, `/registry` | Company Lookup | Official register + LEI interrogation |
| `/imports` | Import History | Per-job accounting of every CSV/XLSX run |
| `/pipeline` | Pipeline | Six-stage board with drag between stages |
| `/inbox` | Reply Inbox | Captured replies, sentiment, suggested responses |
| `/templates` | Templates | Override the AI's outreach copy per product or account |
| `/analytics` | Analytics | Funnel, score and stage distribution, deliverability evidence |
| `/activity` | Activity | Chronological log of everything the system did |
| `/settings` | Settings | AI provider, self-hosted endpoints, outreach identity, follow-up cap |

---

## 4. The data model

Sixteen tables in `drizzle/schema.ts`. The ones that carry the workflow:

**`products`** — the sales context. Everything downstream is scored *relative to a
product*, so a lead is never "good" in the abstract.

**`leads`** — the central record. Beyond identity fields it holds four independent
progress axes, which is why the UI shows four separate status chips rather than one:

- `researchStatus` + `companyBackground` / `painPoints` / `icpRelevance`
- `enrichmentStatus` + `contactEnrichment` (first-pass contact discovery)
- `verifiedExtractStatus` + `verifiedExtract` + `verifiedExtractAt` (the deep, gated pass)
- `stage` (`new` → `researched` → `outreach_sent` → `follow_up` → `meeting_booked` → `closed`)

plus `scoreLabel` (`hot`/`warm`/`cold`, nullable — **null means unscored, not cold**),
`scoreValue`, `scoreReasoning`, `meetingStatus`, `hotAlertSent`, and `source`
(`web_search` / `csv_import` / `manual` / `places`).

**`outreach_messages`**, **`sequence_steps`**, **`replies`**, **`activities`** — the
outreach ledger and the audit trail.

**`import_jobs`** and **`bulk_jobs`** — durable, cursor-based queue state (section 7).

**`company_entities`** / **`company_officers`** — cached register results.

**`email_deliverability`** — one row per address, holding the grade *and* the
`evidenceBasis` that produced it. This distinction is load-bearing across the UI.

**`grounding_usage`** / **`research_cache`** — what the AI actually read, and a cache so
repeat work does not re-spend it.

---

## 5. The main flow, stage by stage

![LEADLINE pipeline flow](/manus-storage/leadline-flow_c1f2409f.png)

The diagram above traces one lead from product definition to close. The two black nodes are
the verification chokepoints; red nodes are refusals; the green node is the only place an
address earns proof.

### 5.1 Define a product

`products.create` optionally calls `generateProductDetails`, which web-researches the
product first and then writes the ICP fields. Nothing else in the system works well
without this, because every score is a judgement *against* this record.

### 5.2 Get candidate companies (three doors)

**AI discovery** (`leads.discover`) asks the model for companies matching the ICP. Its
output passes through `sanitizeDiscoveredLead`, which **strips any email, phone, LinkedIn
URL or website the model volunteered**, and labels the lead
`"AI suggestion (unverified)"`. The model is trusted to *name* a company and nothing more;
contact detail must be earned by later verification.

**Verified discovery** (`leads.discoverVerified`) goes to Google Places through the
built-in Maps proxy — Text Search, then Place Details for phone and website — dedupes by
name, stores with `source: "places"`, and immediately runs research and scoring on each new
lead. These are real, operating businesses, which is why their contact fields survive.

**File import** (`imports.analyze` → `imports.run`) parses CSV/XLSX into a matrix, applies
`isPlausibleCompanyName`, dedupes on a normalised `companyKey`, and creates a durable
`import_jobs` row.

### 5.3 Research and score

`researchAndScoreLead` grounds itself with real web search before judging, then writes
background, pain points, ICP relevance, a score label and the reasoning behind it. Search
failure is tolerated — the pipeline degrades rather than fabricates. A `hot` result fires an
owner notification once, guarded by `hotAlertSent`.

### 5.4 Contact enrichment, then the verified extract

Enrichment is the cheap first pass. The **verified extract** (`server/verifiedExtraction.ts`)
is the serious one, and it is the most carefully built path in the codebase:

1. `groundWithPages` fetches **page bodies**, not just search snippets. Snippet-only
   grounding was measurably thin — on the reference company the snippets held no emails and
   no phone numbers, while the page bodies held three emails, twelve phones and nine
   director names.
2. If there is no evidence at all and nothing carried from enrichment, it **throws** rather
   than prompt an empty model: `"Run Find Contact Info first."`
3. **Two sequential model passes** — people first, then company profile and channels. Split
   because one nine-field call was both too slow (over 316s measured, against 27.9s for the
   short prompt) and unreliable. Sequential rather than parallel because the self-hosted box
   serves one request at a time, so parallelism would only queue.
4. Every candidate address then runs the gate: syntax → `verifyEmailDeep` → drop if
   invalid → deliverability assessment → drop if `hard_invalid` or `confirmed_invalid`. A
   failure *of the assessment itself* is explicitly not a gate; it falls back to the DNS
   result rather than discarding a possibly-good address.
5. People are deduped and sorted by role priority (founder first), capped at 15 with 6
   contacts each; company channels are capped at 20 kept from 40 candidates.

### 5.5 What "verified" is allowed to mean

`server/smtpProbe.ts` does an RCPT-TO probe and **never sends DATA**. It reports
`mailbox_exists`, or honestly reports `inconclusive` for Microsoft 365, Yahoo and
greylisting, detects catch-all domains with a random address, and reports `unsupported`
when port 25 is blocked. Five grades exist:

| Grade | Label shown | Basis |
|---|---|---|
| `confirmed_deliverable` | Confirmed by a real send | `real_send` |
| `plausible` | Plausible | `dns_assessment` |
| `risky` | Risky | `dns_assessment` |
| `hard_invalid` | Invalid | syntax/DNS |
| `confirmed_invalid` | Bounced | `real_send` |

Only the two `real_send` grades are proof. The UI says so, because a green tick that means
"the domain has an MX record" is a lie told by omission.

### 5.6 Outreach

`outreach.markSent` prefers a **customised template** if one exists — product-specific
first, then account-level — and otherwise uses AI-generated copy. When `outreach: true`,
an unsubscribe footer and `List-Unsubscribe` header are attached; `GET`/`POST /unsubscribe`
handle the click.

The only pre-send block is `isSuppressed`. That is deliberate: suppression records a human
refusal, which the system must never override, whereas a merely *unproven* address is still
worth trying. On success the message is marked sent, the lead moves to `outreach_sent`, and
an activity is logged.

### 5.7 Sequences and follow-ups

`startSequenceForLead` writes three steps — Day 1 (immediate), Day 3, Day 7. Step one sends
at once; the rest are `pending` with a `scheduledFor` timestamp. The lead moves to
`follow_up` unless it has already progressed past that.

`POST /api/scheduled/followups` picks up due steps under a per-account daily cap
(`followup_daily_cap`, default 200). Anything deferred by cap or time budget stays
`pending` — it is never dropped — and the owner is notified when the cap bites.

### 5.8 Replies close the loop

`POST /api/webhooks/resend` (raw body, verified against `RESEND_WEBHOOK_SECRET`) consumes
`sent`, `delivered`, `delivery_delayed`, `bounced`, `complained`, `opened` and `clicked`.
A bounce writes `confirmed_invalid` and suppresses the address; a delivery writes
`confirmed_deliverable`. This is the only place in the system where an address earns proof.
Replies land in the Inbox with sentiment and a suggested response; a positive reply can
become a meeting request, which moves the lead to `meeting_booked`.

---

## 6. The register lookup path

A separate flow with stricter rules, in `server/registry/`. Six jurisdictions:

| Code | Register |
|---|---|
| GB | Companies House |
| IN | MCA Company Master Data via data.gov.in |
| FR | INSEE Sirene / RNE |
| NO | Brønnøysundregistrene — Enhetsregisteret |
| FI | Patentti- ja rekisterihallitus (PRH) / YTJ |
| CZ | ARES — Registr ekonomických subjektů |

**GLEIF runs first.** The LEI record is resolved *before* the register is called, so the
system knows which register to ask and with which key. If GLEIF identifies a company in a
country with no adapter, the outcome is `identified_no_register` — the flow stops and says
so rather than falling back to web search. That refusal is the point of the feature.

Every returned field is a `ProvenancedField` carrying its own status, so "not published by
this register" is visibly different from "empty". `matchWording` never uses the word
*verified* for a name match, `registerLimitations` states what the source cannot tell you,
and `freshnessWarning` plus `sourceAsOf` keep staleness visible. `registryAvailability()`
reports which jurisdictions are actually reachable and why one is not — usually a missing
API key.

---

## 7. How long work runs without background workers

Production is Autoscale: one vCPU, 512 MiB, a **180-second request ceiling**, and instances
that scale to zero. Nothing may outlive a request. The answer is a **durable cursor queue
drained in bounded slices**.

`bulk_jobs` holds kind (`research` / `enrich` / `extract` / `sequence`), a cursor, and
`total` / `done` / `failed` / `skipped` counters. Each drain call processes a batch and
stops:

| Kind | Batch | Concurrency |
|---|---|---|
| research | 18 | 3 |
| enrich | 9 | 3 |
| extract | 9 | 3 |
| sequence | 8 | 2 |

`DRAIN_BUDGET_MS` is 100,000 — a hard stop well inside the 180s ceiling, so a slow batch
leaves work queued rather than being killed mid-lead. Concurrency is modest because
per-lead cost is almost entirely waiting on upstream LLM and DNS calls with an idle CPU;
the ceiling is the upstream API's tolerance, not ours. A 400ms pause separates waves
(disabled under vitest). **Concurrency changes only how many leads are in flight — each
lead still runs the identical pipeline with every verification gate intact.**

Imports work the same way: batch of 10, same 100s budget, with `autoResearch` chaining
research behind the import.

Drains are triggered from two directions: the cron endpoints
(`/api/scheduled/bulkActions`, `/api/scheduled/importResearch`, `/api/scheduled/followups`)
and the UI itself, which polls job status every 3 seconds while a job is active and every
15 seconds when idle. Because state lives in the database and the cursor only moves on
success, both paths are safe and a job survives a cold start.

---

## 8. The AI provider decision

`server/aiProvider.ts` exposes two backends, defaulting to **self-hosted**:

- **Self-hosted** — two legs against the operator's own box: search via SearXNG
  (`/search/search`) and generation via Ollama (`/ollama/api/chat`, default `qwen3:8b`).
  Timeouts: search 20s, chat 120s, extraction 300s.
- **Built-in** — the Manus LLM (`gpt-5-mini`), which is metered.

The fallback is deliberately **one-directional**: built-in may fall back to self-hosted when
quota is exhausted, and the result is flagged `fellBack` so the UI can say what answered.
Self-hosted never silently escalates to built-in, because that would spend money the
operator did not agree to spend.

---

## 9. Configuration

Environment (not editable in code): `DATABASE_URL`, `JWT_SECRET`, `RESEND_API_KEY`,
`EMAIL_FROM`, `RESEND_WEBHOOK_SECRET`, `COMPANIES_HOUSE_API_KEY`, `DATA_GOV_IN_API_KEY`.

Runtime settings in `app_settings`, editable from the Settings screen: `ai_provider`,
`self_hosted_ai_base_url`, `self_hosted_ai_model`, `public_base_url`,
`followup_daily_cap`.

---

## 10. API surface

`appRouter` = `system`, `auth`, `leadgen`, `registry`, `deliverability`.

`leadgen` composes: `products`, `leads`, `research`, `enrichment`, `outreach`, `sequences`,
`meetings`, `analytics`, `inbox`, `templates`, `bulk`, `imports`, `bulkActions`, `settings`.

`registry`: `availability`, `provenance`, `lookup`, `getByNumber`.
`deliverability`: `check`, `peek`, `suppressed`, `stats`, `gradeLabels`.

Non-tRPC HTTP routes: `/api/oauth/callback`, `/api/webhooks/resend`, `/unsubscribe`
(GET and POST), and the three `/api/scheduled/*` drain endpoints.

---

## 11. Front-end conventions

The UI is Terminal Brutalism: a mono type scale, dark canvas, role-coloured status dots and
glyph-typed badges. Shared primitives live in `client/src/components/leadline/Terminal.tsx`
(`Dot`, `Badge`, `SectionLabel`, `PageHeader`, `Metric`, `Panel`, `EmptyState`,
`Sparkline`), with pure, unit-tested geometry helpers in `client/src/lib/viz/`
(`barSeries`, `donut`, `sparkline`, `stageSpine`).

The rule the visual language exists to enforce: **an absence must not be drawn as a zero.**
Funnel bars scale against the largest step and print that they do. An empty stage reads as
"nothing recorded yet", not as a failure rate. "Unscored" is an absence of judgement, not a
low grade. A domain that merely passed a DNS check is labelled unknown, not pass.

---

## 12. What is built but not proven

Stated plainly, because these are the things most likely to bite an operator:

1. **No real outreach email has been sent** through the current unsubscribe-footer path in
   production. The code path and its tests exist; a live send does not.
2. **The two-pass verified extraction has not been observed end to end against the live
   self-hosted model.** Its logic is unit-tested; the full run against a real box is not
   confirmed here.
3. **Cron schedules are not registered in code.** The three `/api/scheduled/*` endpoints
   exist and the Heartbeat SDK is present, but no `createHttpCron` call appears anywhere in
   the repository. In practice queues currently advance because the UI polls them — which
   means **long jobs only progress while someone has the app open.** Registering the
   schedules is the single highest-value operational task outstanding.
4. **SMTP probing is unreliable by nature** on Microsoft 365, Yahoo, greylisting hosts, and
   anywhere port 25 is blocked. The code reports this honestly rather than guessing, so
   expect a meaningful share of `inconclusive` results.
5. Automated coverage is 727 tests across 48 files, all passing, with TypeScript clean.
   That covers logic, not live third-party behaviour.

---

## 13. Running it

```bash
pnpm dev            # dev server
pnpm test           # vitest, 727 tests
npx tsc --noEmit    # type-check
pnpm db:push        # apply schema changes
```

Deployed at `leadg.manus.space` and `leadgenai-mwv8hwrs.manus.space`.
Dev-server logs are in `.manus-logs/`; production console logs via `manus-webdev-logs`.

---

## Appendix — where to check each claim

| Topic | File |
|---|---|
| Route table, layout | `client/src/App.tsx` |
| Schema, all 16 tables | `drizzle/schema.ts` |
| Router composition | `server/routers.ts`, `server/leadgenRouter.ts` |
| Provider choice and one-way fallback | `server/aiProvider.ts` |
| Self-hosted search + chat legs, timeouts | `server/selfHostedAi.ts` |
| Discovery, research, scoring, copy generation | `server/aiEngine.ts` |
| Places discovery | `server/placesDiscovery.ts` |
| Verified extract, two passes, gates | `server/verifiedExtraction.ts` |
| Address verification | `server/contactVerification.ts`, `server/smtpProbe.ts` |
| Grades and evidence basis | `server/deliverability.ts`, `server/deliverabilityStore.ts` |
| Sending and the suppression gate | `server/emailSender.ts` |
| Inbound events | `server/resendWebhook.ts` |
| Unsubscribe | `server/unsubscribeRoute.ts` |
| Sequences and the daily cap | `server/leadgenRouter.ts`, `server/scheduledFollowups.ts`, `server/outreachSettings.ts` |
| Queue batching and budgets | `server/bulkQueue.ts`, `server/importQueue.ts` |
| Register adapters, GLEIF ordering, provenance | `server/registry/` |
| Visual primitives and chart geometry | `client/src/components/leadline/`, `client/src/lib/viz/` |

Constants quoted above, for spot-checking: `DEFAULT_AI_PROVIDER = "selfhosted"`,
`DEFAULT_BUILTIN_MODEL = "gpt-5-mini"`, `DEFAULT_FOLLOWUP_DAILY_CAP = 200`,
`FOLLOWUP_DAILY_CAP_SETTING = "followup_daily_cap"`,
`PUBLIC_BASE_URL_SETTING = "public_base_url"`, `DRAIN_BUDGET_MS = 100_000`,
`BATCH_DELAY_MS = 400`.
