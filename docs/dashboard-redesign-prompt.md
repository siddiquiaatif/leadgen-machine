# Prompt — Redesign the Leadline Dashboard (`/`)

Copy everything inside the fenced block below and send it as your next request.
It is written against an audit of the live tRPC surface on 02 Aug 2026, so every
widget it asks for is backed by a procedure that **already exists**. No new
endpoints, no schema changes, no migrations.

---

## Read this first — the constraint that makes the prompt safe

The current dashboard uses only **3 of the 12 read-only procedures** available to
it. The redesign is therefore mostly a *surfacing* exercise: nine queries already
return useful data that no screen renders today.

**Already used by `Home.tsx` (3)**
- `leadgen.analytics.overview` → totalLeads, scoreDist, stageDist, outreachSent, replies, meetingsBooked
- `leadgen.leads.list` → every lead row (all 30+ columns)
- `leadgen.analytics.activities` → last 30 activity rows

**Available but NOT on the dashboard yet (9)**
| Procedure | Returns | Dashboard use |
|---|---|---|
| `registry.availability` | per-register: jurisdiction, label, sourceRegister, available, reason | Register health strip |
| `registry.provenance` | registries[], marketable[], nonMarketable[], totalEntityCount, marketableEntityCount | Coverage + licence panel |
| `deliverability.stats` | confirmedDeliverable, confirmedInvalid, suppressed, assessedOnly | Send-readiness card |
| `deliverability.suppressed` | suppressed address list | Suppression list preview |
| `leadgen.inbox.sentimentCounts` | all, positive, neutral, negative, objection | Reply sentiment bar |
| `leadgen.inbox.openCount` | count of unhandled replies | "Needs your reply" alert |
| `leadgen.imports.history` | import jobs w/ counts + status | Recent imports strip |
| `leadgen.bulkActions.list` | queued jobs w/ progress | Running jobs tile |
| `leadgen.products.list` | products for the scope switcher | Per-product context |

**Derivable in the browser from `leads.list` alone — zero backend work:**
contactability (has email / phone-only / neither), `source` split
(places / csv_import / web_search / manual), `researchStatus`,
`enrichmentStatus`, `verifiedExtractStatus` funnel counts, `industry` and
`location` clusters, `createdAt` trend, staleness via `updatedAt`,
`scoreValue` distribution, `meetingStatus`, and parsing `verifiedExtract` /
`contactEnrichment` JSON for decision-maker presence.

---

## The prompt

```
Redesign the Leadline dashboard at `/` (client/src/pages/Home.tsx). It is
currently 153 lines rendering only 4 stat tiles, a stage bar list, a score
split, a hot-lead list and an activity feed. It uses just 3 of the 12 read-only
procedures available to it, so most of what the backend already knows is
invisible. Fix that.

HARD CONSTRAINTS — do not violate these
1. NO new tRPC procedures, NO schema changes, NO migrations, NO new tables.
   Compose only from these existing queries:
     leadgen.analytics.overview, leadgen.analytics.activities,
     leadgen.leads.list, leadgen.products.list,
     leadgen.inbox.openCount, leadgen.inbox.sentimentCounts,
     leadgen.imports.history, leadgen.bulkActions.list,
     registry.availability, registry.provenance,
     deliverability.stats, deliverability.suppressed
   Anything else must be derived client-side from leads.list rows.
2. Keep the existing visual language: Archivo + IBM Plex Mono, --radius 0rem
   (square corners), the red primary oklch(0.57 0.235 27.5), uppercase
   letter-spaced section headers with the small square bullet, hairline borders
   over shadows. This is an evolution of the current brutalist-industrial look,
   not a new theme. Use semantic tokens from index.css — never hardcode colors.
3. Keep DashboardLayout and the existing sidebar. Do not add nav items.
4. Every number must be real. If a query returns zero rows, render a purposeful
   empty state that says what to do next — never a fake or placeholder figure.
5. Preserve the product scope switcher; every widget that can be scoped by
   productId must respect it.

LAYOUT — replace the flat stack with a deliberate information hierarchy

Row 0 — Command bar
  Page title, product switcher, and a "system status" pill that turns amber when
  registry.availability reports any register unavailable, or when
  deliverability.stats.suppressed > 0. Clicking scrolls to the relevant panel.

Row 1 — "Needs attention today" (the most important addition)
  A single full-width band of at most 4 action cards, each rendered ONLY when it
  has a non-zero trigger, sorted by urgency. This makes the dashboard
  decision-driving rather than merely descriptive:
    - "N replies awaiting response" from inbox.openCount → /inbox
    - "N hot leads with no outreach sent" — derive from leads.list where
      scoreLabel==='hot' && stage==='new'|'researched' → /leads
    - "N leads have no email address" — derive where !email → suggests enrichment
    - "N addresses suppressed / risky" from deliverability.stats → send-readiness
    - "N import jobs still running" from bulkActions.list / imports.history
  If nothing is triggered, show one calm confirmation line instead of an empty
  band.

Row 2 — Funnel, told honestly (2/3 width) + Score split (1/3)
  Left: convert the stage bar list into a proper horizontal funnel using
  overview.stageDist in the fixed order new → researched → outreach_sent →
  follow_up → meeting_booked → closed, with drop-off percentage between each
  step. Show conversion from new → meeting_booked as a single headline figure.
  Right: score split, but add scoreValue distribution as a small histogram, and
  show the unscored count — currently hidden even though overview returns it.

Row 3 — Contactability panel (this is the project's real bottleneck, so give it
  first-class space)
  Derived entirely from leads.list. Three segments with counts and percentages:
    - Emailable: has email
    - Phone only: has phone, no email
    - No contact route: neither
  Alongside, an enrichment funnel using researchStatus / enrichmentStatus /
  verifiedExtractStatus: pending → done → failed for each stage, so it is
  obvious where leads are stalling. Add a "decision-maker known" count by
  checking contactName or parsing verifiedExtract for a named director.
  Each segment must be clickable through to /leads.

Row 4 — Send readiness (deliverability.stats + deliverability.suppressed)
  Four figures: confirmedDeliverable, assessedOnly, confirmedInvalid,
  suppressed. Frame it as a readiness statement, e.g. "0 of 7 assessed
  addresses are proven deliverable". Below it, list up to 5 suppressed
  addresses with reason. Be explicit that "assessed only" means not yet proven,
  not that it is safe to send.

Row 5 — Registry coverage & licence (registry.availability + registry.provenance)
  Two paired panels, side by side:
    - Register health: one row per jurisdiction with a live/unavailable dot,
      the sourceRegister name, and the unavailable reason inline when present.
      Do not hide unavailable registers — surfacing them is the point.
    - Licence honesty: totalEntityCount vs marketableEntityCount as a
      side-by-side pair, plus the nonMarketable list showing country, register
      and basis. Label it clearly so the smaller marketable figure reads as the
      operative number, never the headline.

Row 6 — Source mix + geography (derived from leads.list)
  Source split across places / csv_import / web_search / manual as a stacked
  bar, and the top 6 industry and top 6 location clusters as compact ranked
  lists with counts. Cluster by exact string; show "Unspecified" for null rather
  than dropping those rows silently.

Row 7 — Momentum + activity (2-up)
  Left: leads added per day over the last 14 days, computed from createdAt in
  the browser, as a small sparkline/bar chart with the 14-day total. Also show a
  "going stale" count — leads whose updatedAt is older than 14 days and whose
  stage is still new or researched.
  Right: keep the activity feed but group by day, add a type icon and a subtle
  color per activity type, and link each row with a leadId through to that lead.

Row 8 — Recent imports (imports.history, latest 5)
  Filename, row counts, status, and outcome, each linking to /imports.

INTERACTION & QUALITY BAR
- Per-widget loading skeletons — never block the whole page on one slow query.
- Purposeful empty states with a next action, not "No data".
- Motion under 300ms, ease-out cubic-bezier(0.23, 1, 0.32, 1); stagger card
  entrances 40ms. Respect prefers-reduced-motion.
- Fully responsive: single column on mobile, and keep the attention band first
  in DOM order so it stays the top item on small screens.
- Every derived figure must be computed in a useMemo over leads.list so the page
  fires no extra requests, and query inputs must be stable references.
- Keep the whole page under ~450 lines by extracting each panel into
  client/src/components/dashboard/*.tsx.
- Add vitest coverage for the derivation helpers (contactability buckets, source
  mix, staleness, 14-day trend) by pulling the pure functions out of the
  components into a testable module.

TONE OF THE COPY
Match the project's existing discipline about evidence. Prefer "0 of 7 assessed
addresses proven deliverable" over "Deliverability: 0%". Where a register
publishes no director names, say so on screen rather than showing an empty
field. Never let a derived estimate look like a verified fact.

Deliver the redesign, take screenshots at desktop and mobile widths to verify,
run the test suite, then save a checkpoint.
```

---

## What this deliberately does not ask for

Anything needing backend work is excluded so the prompt stays a pure UI task:

| Tempting widget | Why excluded |
|---|---|
| Reply-rate over time | `outreach_messages` has no per-day aggregate procedure |
| Officer counts per jurisdiction | No procedure exposes `company_officers` aggregates to the client |
| Email open/click rates | Not aggregated by any existing query |
| Sequence step-through rates | `sequences.list` is per-lead; no rollup exists |
| Cross-user or team stats | Single-owner app by design |

If you later want those, each needs one new aggregate procedure in
`server/leadgenRouter.ts` plus a `db.ts` helper — a separate, small piece of work.
