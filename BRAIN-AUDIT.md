# BRAIN-AUDIT.md — Phase 1

Audit only; no application code was written for this phase. Every statement below was
verified against the live source tree and the live database on 2026-08-04, not inferred
from the specification. Where the specification and the codebase disagree, the codebase
wins and the divergence is recorded here.

**Baseline before any Brain code:** `npx tsc --noEmit` clean; `pnpm test` → 48 files,
727 tests passed. This matches the figure named in the spec, so the target after Phase 2
is 727 plus additions.

---

## 1. Field inventory, with real names, types and nullability

### 1.1 `leads` — the source of every graph node

All names below are the real Drizzle property names in `drizzle/schema.ts`. Every field
the spec's §4 node list asks for does exist, but four carry details that change how they
must be drawn.

| Field | Type | Nullable | Notes for the Brain |
|---|---|---|---|
| `id` | int PK | no | Node identity; also the FNV-1a seed input |
| `companyName` | varchar(255) | no | Node label |
| `stage` | enum | no, default `new` | Six values, see below |
| `scoreLabel` | enum `hot`/`warm`/`cold` | **yes** | Null is *unscored*, a first-class category |
| `scoreValue` | int | **yes** | Drives node radius; null falls back to minimum radius |
| `source` | enum | no, default `web_search` | Four values, see below |
| `researchStatus` | enum | no, default `pending` | Divergence, see §2 |
| `enrichmentStatus` | enum | no, default `none` | `none`/`enriching`/`done`/`failed` |
| `verifiedExtractStatus` | enum | no, default `none` | `none`/`extracting`/`done`/`failed` |
| `verifiedExtractAt` | timestamp | **yes** | Null = extract never completed |
| `verifiedExtract` | text (JSON) | **yes** | Parsed payload, see §1.2 |
| `meetingStatus` | enum | no, default `none` | `none`/`requested`/`confirmed`/`completed` |
| `hotAlertSent` | **int**, default 0 | no | Divergence, see §2 |
| `updatedAt` | timestamp | no | Cap-by-recency key and the Stall Lanes gravity input |

Enum vocabularies, in full, because the visualizations must enumerate them exhaustively
rather than guess:

> `stage` — `new`, `researched`, `outreach_sent`, `follow_up`, `meeting_booked`, `closed`
> `source` — `web_search`, `csv_import`, `manual`, `places`
> `scoreLabel` — `hot`, `warm`, `cold`, **or null**

The spec's glyph table in §6.2 assigns a glyph to each of the four `source` values and
they map one-to-one onto the real enum, so no substitution is needed there.

### 1.2 `verifiedExtract` JSON payload

Produced by `server/verifiedExtraction.ts`. The Brain reads it only through the already
persisted shape: `companyDomain`, `legalName`, `profile`, `people[]`, `companyEmails[]`,
`companyPhones[]`, `summary`, and a `stats` object carrying `verifiedEmails`,
`riskyEmails`, `confirmedMailboxes` and `domainOnlyEmails`. Each `VerifiedEmail` carries
`value`, `status`, `reason`, `method`, `confidence`, `onCompanyDomain`, `isRoleAddress`,
`source`, and optionally `grade`, `evidenceBasis` (`real_send` / `dns_assessment` /
`none`), `provenStatement` and `suppressed`.

### 1.3 `email_deliverability` — the evidence spine

Two clearly separated column families, which is what makes the spec's central
`real_send` versus `dns_assessment` distinction expressible at all:

| Family | Columns | Meaning |
|---|---|---|
| DNS assessment | `assessedGrade`, `assessedSummary`, `assessedSignals`, `provider`, `hasSpf`, `hasDmarc`, `isRoleAddress`, `isFreeProvider`, `isDisposable`, `nullMx`, `suggestedDomain`, `assessedAt` | Inferred from DNS only |
| Real send | `sendGrade`, `sendEvidence`, `bounceType`, `bounceSubType`, `providerMessageId`, `sendEvidenceAt` | Earned from an actual delivery event |

Plus `sentCount` / `deliveredCount` style counters. **The table currently holds 0 rows.**

### 1.4 `company_entities`, `bulk_jobs`, `import_jobs`, `grounding_usage`

`company_entities` (registry cache, 4 rows) carries `jurisdiction`, `registryNumber`,
`legalName`, `normalizedName`, `status`, `statusRaw`, `incorporationDate`,
`dissolutionDate`, `registeredAddress`, `postalCode`, `region`, `activityCodes`,
`paidUpCapital`, `employeeBand`, `sizeCategory`, `reportedRevenue`, `vatNumber`,
`registeredEmail`, coordinates, `sourceRegister`, `sourceAsOf`, a persisted marketing
suppression flag, and `capturedAt`.

`bulk_jobs` has `kind` (`research`/`enrich`/`extract`/`sequence`), `status`
(`queued`/`running`/`paused`/`done`/`failed`/`cancelled`), `cursor`, and
`totalCount`/`doneCount`/`failedCount`/`skippedCount` — all `int NOT NULL default 0` —
plus nullable `lastError`, `lastBatchAt`, `finishedAt`.

`import_jobs` has `status` (`importing`/`queued`/`researching`/`done`/`failed`),
`autoResearch` (int, default 1) and six `int NOT NULL default 0` counters:
`totalRows`, `createdCount`, `duplicateCount`, `skippedCount`, `researchedCount`,
`failedCount`.

`grounding_usage` has `rung`, `ok`, `tokens`, `credits`, `ms`, `provider`, `model`,
`queryPreview`, `error`, `createdAt`. See §3 — this table is an orphan.

---

## 2. Divergences from §4 of the specification

Five, all of which change what may be drawn. None require a schema change.

**One — `hotAlertSent` is an integer, not a boolean.** It is `int` with default 0. The
Stall Lanes "hot but never contacted" logic must test `hotAlertSent === 0` rather than
relying on falsiness of a boolean column, and must not present the field as a true/false
flag in any caption.

**Two — `researchStatus` defaults to `pending`, not `none`.** The enum is
`pending`/`researching`/`done`/`failed`. Its "nothing has happened" value is therefore
`pending`, unlike `enrichmentStatus` and `verifiedExtractStatus`, whose idle value is
`none`. Gate Ladder rung logic must not assume a shared idle token across the three
status columns.

**Three — `outreach_messages.status` has no failure value.** It is exactly
`draft` / `sent` / `replied`. There is no `bounced` or `failed`. Bounce information lives
only in `email_deliverability.bounceType` / `bounceSubType`, reached through the Resend
webhook. The Gate Ladder's webhook-outcome rung must therefore read from the
deliverability table, not from message status, and the Queue Spine must not attempt a
"failed sends" figure from message status.

**Four — `scoreLabel` has no `unscored` member.** Null *is* the unscored state. This
matches the spec's intent and is already respected by
`leadgen.analytics.overview`, which returns `scoreDist` as
`{hot, warm, cold, unscored}` with `unscored` counted separately. That existing
procedure is safe to compose from.

**Five — the SMTP probe has five outcomes, not three.** `SmtpProbeResult` in
`server/smtpProbe.ts` is `mailbox_exists` | `mailbox_rejected` | `catch_all` |
`inconclusive` | `unsupported`. The spec's §6.1 asks for `inconclusive` as a third
outcome beside pass and fail; the truth is that **three** of the five outcomes are
non-verdicts. `unsupported` means port 25 egress is unavailable or there is no MX;
`catch_all` means acceptance proves nothing. Folding either into `inconclusive` would
lose the cause, and folding them into failure would be a lie. The rung will render five
outcomes. `smtpEgressStatus()` additionally exports `{known, ok?, detail?}`, which tells
us whether port 25 works at all — that is the honest caption source for `unsupported`.

---

## 3. `grounding_usage` is an orphan table

This is the most consequential finding of the audit, because §4 instructs the screen to
read this table for "what the AI actually read".

The table holds 37 rows, all timestamped 2026-08-03 between 10:46 and 12:43. **No writer
for it exists anywhere in the current source tree.** `git log` shows commit `484b928`
("Rollback to 68af2aa1") deleted `server/groundingUsage.ts`, `server/webGrounding.ts`,
their tests, and the 544-line `client/src/pages/AiProvidersPage.tsx`. The schema
declaration and migration 0011 survive; the subsystem does not.

The surviving rows, by rung: provider-side 10 ok and 1 failed; retrieve-then-prompt 1 ok
and 17 failed; retrieve-then-prompt-8b 5 ok and 3 failed.

Consequence: any panel sourced from this table would present **frozen historical data
from a deleted subsystem** as if it were current telemetry. That is precisely the
dishonesty §2 and §8 exist to prevent. `research_cache` is in the same position with 0
rows and no writer.

**Decision.** The Brain will not draw `grounding_usage` as live telemetry. The Evidence
Core's AI ring will report the *configured* provider — which is knowable and true — and
the "what the AI read" figure will render `—` with the reason that the grounding-usage
writer was removed and the retained rows are historical. This is a case where §8's
"a panel listing the metrics that would be shown, each rendering `—` with its source
name" is the correct treatment.

---

## 4. Live data availability, and what it means for each panel

Row counts as of the audit: `leads` 3, `products` 2, `outreach_messages` 3,
`activities` 16, `company_entities` 4, `grounding_usage` 37 (orphaned),
`research_cache` 0, `email_deliverability` 0, `bulk_jobs` 0, `import_jobs` 0.

Three panels therefore have genuinely no data to show, and each needs the null treatment
rather than a zero:

| Panel | Live state | Correct rendering |
|---|---|---|
| Grade Donut | `email_deliverability` empty | Every grade `—`, reason: no address has been graded yet |
| Evidence Core gauge | No `sendGrade` row exists | `—` with `no real send yet`, exactly as §6.3 anticipates |
| Queue Spine | Both job tables empty | Per hub, "never run" not "0 done of 0" |
| Gate Ladder, later rungs | No sends, no webhook events | `—` with `not run yet` from the send rung onward |

The node cap of 300 is moot at 3 leads, but the denominator caption must still be
computed and printed from a real total rather than hardcoded.

---

## 5. Reusable primitives — what exists and will not be rebuilt

### 5.1 `client/src/components/leadline/Terminal.tsx`

This file already encodes most of the honesty layer §8 asks for, and it is a much better
starting point than the spec assumes.

| Export | Use in the Brain |
|---|---|
| `Provenance` type + `ProvenanceMark` | Per-number provenance captions; four kinds: `measured`, `derived`, `estimate`, `unknown` |
| `NO_VALUE` (`—`) | The single canonical absent-value glyph |
| `Metric` | Already renders `—` for `value={null}` and has a separate `loading` skeleton — the "loading is not zero" distinction is built in |
| `Bar` | Prints value *and* percent as text, so magnitude survives reduced motion |
| `TotalRow` | Has an `accounted` prop and prints "N not shown above" — exactly §6.2's accounting rule |
| `foldTail` | Folds a long tail into `Other`; directly satisfies the donut's six-slice cap |
| `EmptyState` | Requires both a title and a `description`, enforcing "say why" |
| `NotConfigured` | The state-badge-then-reason-then-fix contract for missing configuration |
| `Panel`, `SectionLabel`, `PageHeader`, `Dot`, `Badge`, `Keycap`, `Skeleton` | Page furniture, unchanged |

One convention matters for every new component: `Terminal.tsx` names
`var(--border-t)` and `var(--accent-t)`, which are bridge tokens, not the raw
`--border` / `--accent` of §3. New components must follow the same bridge convention or
they will theme inconsistently with the rest of the app.

### 5.2 `client/src/lib/viz/` and `Charts.tsx`

`seed.ts` already provides `hashString` (FNV-1a), `seededRandom` (mulberry32),
`seededRange` and `r2` — which is precisely the two-decimal rounding §6.2 mandates, and
the file already documents the ban on `Math.random()`. `donut.ts` already returns
`total`, `accounted` and an `empty` flag, and already handles the full-circle arc split.
`barSeries.ts`, `sparkline.ts` and `stageSpine.ts` exist with a 268-line test file
establishing the house style for geometry tests. `Charts.tsx` supplies
`CATEGORY_GLYPHS`, `Sparkline`, `BarSeries`, `DonutChart` and `StageSpine`.

**Reuse decision:** the Grade Donut composes `donut.ts` plus `foldTail`; the Queue Spine
builds on `stageSpine.ts`. Four new geometry modules are genuinely needed —
`gateLadder.ts`, `evidenceCore.ts`, `stallLanes.ts` and `brainGraph.ts` — each with its
own test file in the existing style.

### 5.3 Motion and tokens — Phase 3 is largely pre-satisfied

`client/src/index.css` is 929 lines and already defines all of §3's tokens, including
`--ramp-0` through `--ramp-6`, `--viz-1/2/3`, `--ddx`/`--ddy` and the zero radii, with
`--ease` correctly on bare `:root` at line 57 and both the `mono` and `light` theme
blocks present. The entire §7 motion library is present too: `ring-r1/r2/r3` at
80/140-reverse/220 seconds, `core-pulse` at 3.2s and scale 1.035, `hub-ring`, `halo`,
`layer-a/b/c` with the load-bearing negative delays, `edge-layer-a/b/c`, `live-path`
(dasharray 7 5, offset −12), `edge-active` (1.5 7, offset −8.5), `view`, `panel-in`,
`app-shell`, `fast-raster` and `transitioning`. The `spin` keyframe is named `spin-t`
here.

**One real gap:** the `prefers-reduced-motion: reduce` block at line 906 kills durations
and hides `.halo`, but does **not** reset `.live-path` / `.edge-active`
`stroke-dashoffset` to 0 as §7 requires. That single addition is the whole of Phase 3's
CSS work, plus the mandated theme-flip verification pass.

---

## 6. Per-visualization composability, with justification

The rule applied: a new procedure is justified only where the data cannot be assembled
from what already exists. `server/routers.ts` is 27 lines and composes
`{system, auth, leadgen, registry, deliverability}`; the relevant existing procedures are
`leadgen.analytics.overview`, `leadgen.analytics.activities`, `leadgen.leads.list`,
`leadgen.bulkActions.*`, `leadgen.imports.*`, `leadgen.inbox`,
`leadgen.settings.getAiConfig`, `deliverability.stats`, `deliverability.gradeLabels`,
`deliverability.suppressed`, and `registry.availability`.

| Visualization | Verdict | Justification |
|---|---|---|
| **6.4 Grade Donut** | Composable | `deliverability.stats` gives the four buckets and `deliverability.gradeLabels` the five exact labels. One caveat below. |
| **6.5 Queue Spine** | Composable | `leadgen.bulkActions.list` / `listActive` / `status` and `leadgen.imports.list` / `status` expose every counter. Batch sizes and concurrency are compile-time constants, not data. |
| **6.3 Evidence Core** | Mostly composable | `registry.availability` already returns per-jurisdiction `available` plus a `reason` naming the missing key. `leadgen.settings.getAiConfig` gives the provider. Two gaps below. |
| **6.6 Stall Lanes** | **Needs new procedure** | All four lanes need per-lead `updatedAt` together with `researchStatus`, `enrichmentStatus`, `verifiedExtractStatus`, `hotAlertSent` and reply presence. `analytics.overview` returns only aggregate distributions; `leads.list` returns full rows but no reply linkage. |
| **6.1 Gate Ladder** | **Needs new procedure** | Requires per-rung entered/survived/refused across five tables at once. No existing procedure spans them. |
| **6.2 Pipeline Graph** | **Needs new procedure** | Needs the 300-node recency-capped slice *with its own uncapped denominator*, plus edge membership. `leads.list` is uncapped and gives no total to print. |

### 6.1 The two justified new procedures

Exactly the two the spec names, both read-only queries:

**`leadgen.analytics.brainGraph`** — returns the recency-capped node slice, the
uncapped total for the cap caption, the structural nodes (products, sources, stages,
grades, active bulk kinds, unfinished imports) and the edge list. Justified because the
cap-with-denominator and the cross-tier edge membership exist in no current procedure.

**`leadgen.analytics.brainCounts`** — returns the Gate Ladder rung counts, the Stall
Lane memberships, and the null-versus-zero flags for every subsystem. Justified because
it spans `leads`, `email_deliverability`, `outreach_messages`, `replies`, `bulk_jobs` and
`import_jobs` in one consistent read, and because the null-versus-zero determination
requires knowing whether a table has *any* rows — a fact no existing procedure returns.

### 6.2 Three gaps that constrain what may be claimed

**`deliverability.stats` cannot distinguish zero from absent.** It returns
`{confirmedDeliverable, confirmedInvalid, suppressed, assessedOnly}` and, per
`server/deliverabilityStore.ts`, returns **all zeros when the database is unavailable**.
With `email_deliverability` at 0 rows, "no rows" and "cannot read the table" are
indistinguishable through this procedure. `brainCounts` will therefore carry its own
explicit row-existence flag so the donut can render `—` rather than a false zero.

**Snippet-versus-page-body evidence is not persisted per field.** §6.1 requires the
grounding rung to show both numbers "when they differ". `groundWithPages` returns
`{pages, pageText, snippets}` at runtime, but only the resulting prose and citations are
stored. `evidenceBasis` exists for **email grades only**, never for extracted fields.
The distinction is therefore unavailable retrospectively. The rung will show the single
number that is real and caption the missing one as unrecorded, rather than inventing a
split. Recorded for `BRAIN-NOTES.md` as a deferred idea, since capturing it would require
a write-path change, which §1 forbids.

**`fellBack` is per-call and not persisted.** `server/aiProvider.ts` returns
`fellBack: boolean` on each call result, but nothing stores it. The AI ring can honestly
show the *configured* provider; it cannot show an observed historical fallback count.
The caption will say "configured", not "observed".

---

## 7. Every count that could be null versus zero

This is the payload contract for Phase 2. `null` means never run; `0` means ran and
found none.

| Count | Null when | Zero when |
|---|---|---|
| Grade histogram, each of five grades | `email_deliverability` has no rows at all | Table populated, that grade unrepresented |
| Ungraded addresses (sixth slice) | No extract has produced any address | Addresses exist, all graded |
| Evidence gauge share | No `sendGrade` row exists anywhere | Sends exist but none reached `confirmed_deliverable` or `confirmed_invalid` |
| Bulk job counters, per kind | No `bulk_jobs` row of that kind ever created | Job exists, counter genuinely 0 |
| Import counters, per run | No `import_jobs` row | Run exists, counter genuinely 0 |
| `verifyEmailDeep` outcomes, all five | Probe never attempted | Attempted, that outcome not produced |
| Suppression refusals | Suppression check never reached | Reached, nothing suppressed |
| Send rung and webhook rung | No `outreach_messages` with `status='sent'` | Sent, no webhook event returned |
| Reply sentiment, four values | No `replies` row | Replies exist, that sentiment absent |
| Grounding rungs | Always null now — writer deleted, §3 | Never |
| Stall lane membership | Lane's precondition never met by any lead | Precondition met, nobody stalled → renders `quiet` |

---

## 8. A correction to a mandated honesty statement

§8 requires the screen to state, in two places, that *cron is unregistered and queues
advance only while the app is open*.

**That statement is false for this deployment.** `manus-heartbeat list` returns three
enabled schedules, all with recent successful runs:

| Job | Cron | Endpoint | Last run |
|---|---|---|---|
| `bulk-actions-drain` | `0 * * * * *` | `/api/scheduled/bulkActions` | 2026-08-04T12:54:27Z |
| `outreach-followups` | `0 0 4 * * *` | `/api/scheduled/followups` | 2026-08-04T04:09:12Z |
| `import-auto-research` | `0 * * * * *` | `/api/scheduled/importResearch` | 2026-08-04T12:52:30Z |

All three endpoints are mounted in `server/_core/index.ts`. Similarly, §8 assumes
missing API keys; in fact `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`,
`COMPANIES_HOUSE_API_KEY`, `DATA_GOV_IN_API_KEY`, `EMAIL_FROM`, `TAVILY_API_KEY` and
`GROQ_API_KEY` are all present, and the Resend webhook is mounted at
`POST /api/webhooks/resend`.

Writing the mandated sentence would therefore make the screen dishonest in the exact way
§2 forbids — and it would do so on the panel §6.3 calls "the one that must be loudest".
The stated intent of the requirement (surface the operational fact about how queues
advance, and name missing keys) is preserved by reporting the **true** state: schedules
registered, with their cron expressions and last-run timestamps, and a warning surfaced
only if a schedule is actually missing, disabled, or stale. Empty-state copy will be
computed from live availability rather than hardcoded as missing, so it stays correct if
a key is later removed. The other four honesty statements stand as written and are all
supported by the live data.

---

## 9. Conclusion

Phase 1 is complete. Two new read-only procedures are justified — `brainGraph` and
`brainCounts`, exactly as named in §4 — and no schema change, no new column and no
modification to any protected file is required. Phase 3's token and motion work is
nearly pre-satisfied, reducing to one reduced-motion rule plus the theme-flip
verification gate. Four new geometry modules are needed; two visualizations compose from
existing helpers.

Three findings will change what the finished screen may claim: `grounding_usage` is an
orphan and must not be drawn as live telemetry; the snippet-versus-page-body split is
not retrospectively available; and the cron honesty statement mandated by §8 is
factually wrong for this deployment and will be replaced by the true operational state.
