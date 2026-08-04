# BRAIN-NOTES.md — Phase 5 record

This is the delivery record for the Pipeline Brain screen at `/brain`. It states what
the schema actually turned out to contain, where each mandated honesty statement ended
up on screen, what was deliberately not built, and the diff proving no protected file
was touched. `BRAIN-AUDIT.md` holds the Phase 1 field-level evidence; this file holds
the decisions that survived into the shipped screen.

---

## 1. Schema divergences that changed what the screen draws

Five divergences from §4 of the specification were found. All five altered rendering
logic; none required a schema change, and no column was added.

| # | Divergence | Consequence on screen |
|---|---|---|
| 1 | `leads.hotAlertSent` is `int` (default 0), not boolean | The "hot, never contacted" stall lane tests `hotAlertSent === 0`, and no caption presents the field as a true/false flag |
| 2 | `researchStatus` idles at `pending`; `enrichmentStatus` and `verifiedExtractStatus` idle at `none` | Gate Ladder rung logic carries a per-column idle token rather than one shared constant |
| 3 | `outreach_messages.status` is exactly `draft` / `sent` / `replied` — no failure value | The webhook-outcome rung reads `email_deliverability.bounceType`, and the Queue Spine never attempts a "failed sends" figure from message status |
| 4 | `scoreLabel` has no `unscored` member — null *is* unscored | An unscored lead renders as a dashed unfilled ring and is counted in its own subtitle part, never folded into `cold` |
| 5 | The SMTP probe has five outcomes, not three | The `verifyEmailDeep` rung renders all five, because `unsupported` (no MX, or port 25 unavailable) and `catch_all` (acceptance proves nothing) are non-verdicts with different causes; folding them into `inconclusive` would lose the cause and folding them into failure would be false |

A sixth finding was structural rather than a field mismatch: `grounding_usage` is an
orphan table with no writer in the current code path, so the screen does not draw it as
live telemetry anywhere.

### A correction carried into the UI

§8 mandates the sentence *"cron is unregistered; queues advance only while the app is
open."* That sentence is false for this deployment: `manus-heartbeat list` returns three
enabled schedules (`bulk-actions-drain`, `outreach-followups`, `import-auto-research`),
all with recent successful runs against endpoints mounted in `server/_core/index.ts`.
`RESEND_WEBHOOK_SECRET`, `COMPANIES_HOUSE_API_KEY` and `DATA_GOV_IN_API_KEY` are all
present too.

Printing the mandated sentence verbatim would make the screen dishonest in exactly the
way §2 forbids, on the panel §6.3 calls the loudest. The requirement's intent — state
how queues advance, and name any missing key — is preserved by computing the sentence
from live state: `server/brainCron.ts` emits the true statement, degrading to the
mandated warning wording the moment a schedule is missing, disabled or stale. Empty-state
copy names the literal environment variable from the adapter's own reason string, so it
stays correct if a key is later removed.

---

## 2. Where each mandated honesty statement appears

All five are rendered as static text, visible without hovering, at desktop and mobile
widths.

| Fact | Rendered location | Source of the string |
|---|---|---|
| No real outreach send has occurred | Evidence Core gauge caption — `no real send yet` under the central gauge | `client/src/lib/viz/evidenceCore.ts` |
| Two-pass extract unobserved against the live model | Gate Ladder chokepoint rung `verifiedExtract` — `two-pass extract is unobserved against the live model` | `server/brainData.ts` rung note |
| How queues advance | Evidence Core webhook ring caption **and** the page subtitle. The ring prints the live sentence (`Queues advance on a schedule (0 * * * *), not only while the app is open — all 3 schedules are registered, enabled and executing`); the subtitle always carries a scheduling part, `queues advance on a schedule` when healthy and `N schedules not running` / `cron state unreadable` otherwise | `server/brainCron.ts`, `subtitleParts()` in `client/src/lib/viz/brainInputs.ts` |
| SMTP probing is unreliable on M365, Yahoo, greylisting, blocked port 25 | `verifyEmailDeep` rung, as the named outcome `inconclusive` with the reason `M365 / Yahoo / greylist / port 25 blocked` | `server/brainData.ts` |
| `plausible` means DNS only, not a real mailbox | Grade Donut footer — `proof = real_send only · plausible and risky are dns_assessment` | `client/src/components/leadline/brain/GradeDonut.tsx` |

Two supporting honesty rules ride alongside them: the AI ring states that per-call
fallback is not recorded rather than implying a tracked figure, and the "Metrics this
screen cannot show" panel gives every unavailable number first-class layout space with
its source named and `—` in place of a fabricated zero.

---

## 3. Null versus zero

The distinction is carried end to end rather than reconstructed in the renderer. A
subsystem that has never run reports `null` from `brain.counts`, the adapters in
`brainInputs.ts` pass `null` through untouched, and the renderers draw an absence with a
reason attached. Concretely: a queue whose table has never held a row is `unknown`, not
`degraded`; `queues advancing` requires a draining hub, not merely rows existing; the
grade histogram is `null` when `email_deliverability` is empty, which is why the Grade
Distribution panel reads *"Nothing graded yet"* with the cause rather than a `0%` donut.
`brainInputs.test.ts` asserts each of these separately from the UI.

---

## 4. Deferred ideas — anything that would have required a logic change

Each of these was designed and then dropped, because building it honestly would have
meant writing to the database or changing a pipeline behaviour, which was out of scope
for a read-only diagnostics screen.

| Idea | Why it was deferred |
|---|---|
| Probe outcome histogram on the `verifyEmailDeep` rung | Nothing in the write path persists an `SmtpProbeResult`. Showing pass/reject/inconclusive counts would require a new column and a write, so the rung shows the outcome vocabulary with `—` and the panel lists the metric as unavailable |
| Snippet-versus-page-body attribution for extracted contacts | The distinction exists only inside the extraction call and is not retained on the row. Reconstructing it retrospectively is impossible without re-running extraction |
| Per-model AI call volume on the innermost ring | `grounding_usage` has no writer, so any volume would be invented. The ring reports configuration and states that fallback is unrecorded |
| Real-time queue drain animation driven by server events | Would need a push channel; the spine animates only from the `draining` flag already present in the payload |
| Node actions from the graph (retry, re-enrich, contact) | §9 requires that nodes navigate and never act. Each node links to the screen that owns the action instead |
| Historical trend lines for grade mix and gate survival | No snapshot table exists; deriving trends would require a new periodic write |

---

## 5. Verification

- `npx tsc --noEmit` — clean.
- `npx vitest run` — 54 files, 890 tests passing, including the new
  `brainViz.test.ts` (geometry), `brainInputs.test.ts` (adapters, 23 tests),
  `brainData.test.ts`, `brainCron.test.ts`, `brainRouter.test.ts` (procedures against
  the live database) and `brainMotion.test.ts` (reduced-motion tokens).
- No pre-existing test file was edited: `git diff --name-only HEAD` matches zero paths
  containing `test`.
- The two new procedures are read-only; `grep` for `insert(` / `update(` / `delete(`
  across `server/brainData.ts` and `server/brainCron.ts` returns nothing.

### `git diff --stat` — modified files only

```
 client/index.html                         |  10 +
 client/src/App.tsx                        |   2 +
 client/src/components/DashboardLayout.tsx |   2 +
 client/src/contexts/ThemeContext.tsx      |  27 ++-
 client/src/index.css                      |   9 +
 server/db.ts                              | 192 ++++++++++++++++
 server/leadgenRouter.ts                   | 359 ++++++++++++++++++++++++++++++
 todo.md                                   |  24 ++
 8 files changed, 624 insertions(+), 1 deletion(-)
```

Every modification is additive except one line in `ThemeContext.tsx`, which gained the
`?theme=` override used to verify the theme flip. `App.tsx` and `DashboardLayout.tsx`
gained one route and one nav entry. `db.ts` and `leadgenRouter.ts` gained the two
read-only queries and their procedures. Nothing under `server/_core`, `drizzle/`, or any
existing feature module was touched, and no migration was generated.

All remaining work is new files: six geometry modules, six renderers, the page, and
their tests.

---

## 6. A bug the empty-database acceptance case found

The §10 empty-database check was written as a product-scoped cohort test — a `productId`
that owns no leads — rather than by truncating tables, so it exercises the same code path
a brand-new account takes on its first visit. It failed, and the failure was real rather
than a test artefact.

`db.getBrainOutreachCounts(userId)` tallied `outreach_messages` and `replies` by user
only, while every other block the Brain reads — the lead cohort, the survivors on each
gate rung, the graph nodes, the stall lanes — is scoped to the selected product. On an
empty product the send rung therefore reported the account's historical sends sitting
beneath rungs that correctly reported nothing, so the ladder's denominator changed
silently between two adjacent rungs. That is precisely the class of error this screen
exists to expose, so it could not be left in place.

Neither `outreach_messages` nor `replies` carries a `productId` column, so the fix applies
the scope by joining through the owning lead (`leads.id = leadId`, filtered on
`leads.productId`). The parameter is optional and the unscoped behaviour is unchanged when
it is omitted; in practice there are no other callers, since the helper was added for this
screen and is read only by the two Brain procedures, both of which now pass the product
through.

Two acceptance specs in `server/brainRouter.test.ts` pin the behaviour. The first asserts
that every rung reports `null` or a measured `0`, that each rung still names its
provenance, and that every `null` is explained by a rung note or an outcome reason. The
second asserts the graph returns empty with a truthful cap rather than placeholder nodes.
Worth stating plainly: the counters that read `0` on an empty cohort are measured zeroes —
the query ran and found nothing — which the payload keeps distinct from `null`, meaning
the subsystem never ran.

`git log --diff-filter=A -- server/brainRouter.test.ts` shows the file was introduced by
this work, so the added specs did not edit a pre-existing test.
