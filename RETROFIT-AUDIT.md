# RETROFIT-AUDIT — LeadLine → Operator-Grade Terminal Brutalism

Phase 1 deliverable. **No code was changed to produce this document.**

Project: `/home/ubuntu/leadgen-machine`. Stack: React 19, Tailwind 4, Vite, wouter,
tRPC 11, Express 4, Drizzle. Suite that must stay green: `npx vitest run` —
674 tests across 41 server test files. There are currently **zero client tests**
and no jsdom/RTL harness configured.

## 1. Route and screen map

Fourteen `Route` entries resolve to thirteen distinct page components. All routes
are nested inside a single `DashboardLayout` shell, with `ProductProvider` inside it.

| Route | Component | LOC | Purpose | Principal visual elements |
|---|---|---|---|---|
| `/` | `Home.tsx` | 610 | Command centre / dashboard | 4 KPI tiles, pipeline stage bars, score split, 7-day bar series, lead sources, top industries, reachability panel, enrichment depth, registry provenance, top locations |
| `/products` | `ProductsPage.tsx` | 371 | Product + ICP CRUD | Product cards, add/edit dialog, empty state |
| `/leads` | `LeadsPage.tsx` | 1017 | Lead table, filters, bulk actions | Dense table, checkbox column, filter/sort controls, bulk action bar, discovery modal, two empty states |
| `/leads/:id` | `LeadDetailPage.tsx` | 1023 | Single lead dossier | Contact panel, research panel, web-research findings, verified-extract block, outreach composer, sequence steps, activity |
| `/lookup`, `/registry` | `CompanyLookupPage.tsx` | 806 | Official-registry lookup | Search form, result rows, provenance panel, jurisdiction chips, empty state |
| `/imports` | `ImportHistoryPage.tsx` | 294 | Bulk import history | Job rows with progress, score badges, empty state |
| `/pipeline` | `PipelinePage.tsx` | 139 | Kanban board | 6 stage columns, drag-and-drop cards, score badges |
| `/inbox` | `InboxPage.tsx` | 372 | Reply inbox | Reply list, sentiment + status filters with counts, AI suggestion view |
| `/templates` | `TemplatesPage.tsx` | 272 | Email template manager | Template list, editor, live preview, variable buttons, product scope selector |
| `/analytics` | `AnalyticsPage.tsx` | 158 | Analytics | 4 stat blocks, funnel bars, score-split bars |
| `/activity` | `ActivityPage.tsx` | 85 | Activity log | Timeline rows with type badges |
| `/settings` | `SettingsPage.tsx` | 460 | Settings | AI provider card, outreach compliance card, troubleshooting card |
| `/404`, `*` | `NotFound.tsx` | 52 | Not found | Message + link |
| (unrouted) | `ComponentShowcase.tsx` | 1437 | Template demo page | Every shadcn component |

`ComponentShowcase.tsx` is template boilerplate and is not reachable from
navigation. It is excluded from the retrofit; restyling 1,437 lines of unreachable
demo markup would be waste.

## 2. Presentation-layer inventory

**Styling approach.** Tailwind 4 with `@theme inline`, plus shadcn/ui primitives in
`client/src/components/ui/` (68 files, untouched template code). `client/src/index.css`
is 311 lines and already carries **two** token systems: the shadcn oklch set
(`--primary`, `--background`, `--muted`…) and a second `--bd-*` "brutalist dashboard"
palette in raw hex. This duplication is the main source of colour-naming in the app.

**Existing design language.** International Typographic / Swiss: white canvas,
Swiss red `#E30613` (`oklch(0.57 0.235 27.5)`) as the single accent, black hairline
borders, and `--radius: 0rem` already set globally. Two target properties therefore
already hold — zero radius and hairline elevation. The genuine deltas are the dark
monolith default, white-as-accent, one monospace family for all roles, the motion
library, and the honesty layer.

**Typography.** Currently a sans stack for body with mono used selectively. The
target requires a single monospace family (`JetBrains Mono`) for both roles.

**Charts and visualisations.** There is **no charting library in use**. `recharts`
is present only via the unused template file `components/ui/chart.tsx`; no page
imports it. There is no D3 and no hand-written SVG chart on any page. Every
"chart" in the app is a CSS width-percentage `div`:

- `AnalyticsPage.tsx:84` — funnel bars, `width: ${(f.value / maxFunnel) * 100}%`
- `AnalyticsPage.tsx:126` — score-split bars, same technique
- `Home.tsx` — pipeline stage bars, score split, 7-day series, enrichment depth,
  all the same technique

**Icon library.** `lucide-react`.

**Shared presentational primitives.** `components/leadline/SwissBits.tsx` (165 LOC)
already centralises `PageHeader`, `ScoreBadge`, `StageBadge`, `MeetingBadge`,
`SourceTag`, `ProductSelector`, `EmptyState`, `StatBlock`. **This file is the single
highest-leverage target in the whole retrofit** — eight of the nine primitives the
new language needs already have a home here, imported by ten pages.

**Theme machinery.** `contexts/ThemeContext.tsx` toggles a `.dark` class on
`documentElement` and is mounted with `defaultTheme="light"` and `switchable` commented
out. The target contract uses `:root[data-theme='…']` attributes, so this needs
adapting, and there is currently **no pre-paint script** — theme is applied in a
`useEffect`, which means a flash on load.

## 3. File classification

### In scope — presentation only

`client/src/index.css`, `client/index.html`, `client/src/components/leadline/SwissBits.tsx`,
`client/src/pages/ActivityPage.tsx`, `client/src/pages/AnalyticsPage.tsx`,
`client/src/pages/NotFound.tsx`, `client/src/pages/PipelinePage.tsx`,
`client/src/components/DashboardLayoutSkeleton.tsx`, and new files added by the
retrofit (primitives, chart layout modules, design-system test).

### Untouchable — logic

Everything under `server/` (41 test files, all routers, `db.ts`, `emailSender.ts`,
`aiEngine.ts`, the new `unsubscribeToken.ts` / `outreachSettings.ts` /
`unsubscribeRoute.ts`), all of `drizzle/`, all of `shared/`, `client/src/lib/trpc.ts`,
`client/src/_core/hooks/useAuth.ts`, `client/src/contexts/ProductContext.tsx`,
`vite.config.ts`, `drizzle.config.ts`, `vitest.config.ts`, and every existing test.

`client/src/components/ui/**` (68 shadcn files) is treated as **effectively
untouchable**: it is template infrastructure consumed by prop contract across the
app. The retrofit reaches it through tokens, not edits.

### Mixed — markup and logic in one module (the risk register)

This is where the work is dangerous, and it is most of the app. Every page below
holds data fetching, derived state, handlers and JSX in a single file.

| File | LOC | Logic that must not move | Presentational lines |
|---|---|---|---|
| `pages/LeadDetailPage.tsx` | 1023 | ~15 tRPC hooks, enrichment/extract mutations, polling, clipboard handlers, form state | JSX from the first `return` onward; all `className`; panel wrappers; labels |
| `pages/LeadsPage.tsx` | 1017 | Filter/sort derivation, selection set, bulk mutations, CSV export string building, discovery modal state | Table markup, filter control markup, bulk bar markup, badges |
| `pages/CompanyLookupPage.tsx` | 806 | Registry search mutations, jurisdiction state, result normalisation | Result row markup, provenance panel, chips |
| `pages/Home.tsx` | 610 | 6 tRPC queries, all KPI derivation, `?? 0` coalescing (16 sites), stale/hot computation | Every tile, bar, and panel wrapper |
| `pages/SettingsPage.tsx` | 460 | AI-config + outreach-config queries and mutations, local field state, validation | Card markup, field layout, labels |
| `components/leadline/BulkImportDialog.tsx` | 382 | Parse/preview/commit mutations, column mapping state | Dialog layout, table preview markup |
| `components/leadline/BulkJobProgress.tsx` | 379 | Job polling, progress derivation | Progress bar markup, status labels |
| `pages/InboxPage.tsx` | 372 | Reply queries, sentiment/status filter state, suggestion mutations | List markup, filter chips |
| `pages/ProductsPage.tsx` | 371 | Product CRUD mutations, form state, field normalisation | Card markup, dialog layout |
| `components/DashboardLayout.tsx` | 345 | Auth gate, `useAuth`, nav active-route logic, sign-out | Sidebar markup, nav item rendering, user footer |
| `components/AIChatBox.tsx` | 335 | Streaming chat state, message handling | Bubble markup, composer layout |
| `pages/ImportHistoryPage.tsx` | 294 | Import job queries | Row markup, progress display |
| `pages/TemplatesPage.tsx` | 272 | Template queries/mutations, product scope state, preview query | Editor layout, variable buttons, preview pane |
| `components/leadline/VerifiedRow.tsx` | 256 | Verification status derivation | Row markup, status display |
| `components/leadline/SwissBits.tsx` | 165 | `ProductSelector` reads `ProductContext` and mutates selection | Everything else in the file |
| `contexts/ThemeContext.tsx` | 64 | Provider contract consumed by `App.tsx` | The class-vs-attribute application mechanism |
| `components/ManusDialog.tsx` | 89 | Dialog state | 5 hex literals — the app's only component-level hardcoded colours |

Fifteen mixed files against three cleanly in-scope ones is the true shape of this
project. Any claim that this is a "stylesheet change" would be false.

## 4. Colour audit

Grepping pages and non-`ui` components for hex literals returns **5 matches, all in
`components/ManusDialog.tsx`**. Component-level colour naming is therefore almost
absent already — the Swiss retrofit that produced the current look did this
properly. The real colour-naming lives in `index.css`'s `--bd-*` block, which is a
stylesheet and in scope.

Semantic Tailwind classes (`bg-primary`, `text-muted-foreground`, `border-border`)
are used throughout. These are token roles, not colours, so they satisfy §9's
"no component names a colour" rule provided the tokens are re-pointed.

## 5. Honesty gaps

### 5.1 Zeros that may mean "unknown"

33 `?? 0` coalescing sites: `Home.tsx` (16), `AnalyticsPage.tsx` (14),
`LeadsPage.tsx` (2), `LeadDetailPage.tsx` (1), `InboxPage.tsx` (1).

A critical distinction, verified by reading `analytics.overview`
(`server/leadgenRouter.ts:726-741`): that procedure computes its counts by iterating
real rows and returns genuine integers. **Its zeros are true zeros, not unknowns.**
The `?? 0` there is guarding the *loading* state, where `stats` is `undefined`.

So the honest fix on those sites is not an em-dash for the value — it is to stop
rendering `0` while the query is in flight, and render `—` with reason "loading"
or a dimension-matched skeleton instead. Rendering `—  no data` for a real zero
would be a *new* dishonesty.

Genuinely-unknown cases that should become em-dash with reason:

- `scoreDist.unscored` — leads with `scoreLabel === null`. Currently rendered as a
  count in the score split, which is correct, but the *other* buckets imply a
  denominator that excludes them. Needs ratio-first treatment.
- Reachability panel (`no route` bucket) — a lead with no email and no phone is
  unknown-contactability, not zero-contactability.
- Enrichment depth — `contacts enriched: 0` conflates "ran, found nothing" with
  "never ran". **The payload does not distinguish these.** Presentation cannot fix
  this; deferred to `RETROFIT-NOTES.md`.
- `deliverability.suppressed` and registry `provenance` — both render `0` before
  their query resolves.
- Reply rate / meeting rate on `AnalyticsPage` — computed as a percentage with a
  zero denominator when no outreach exists, which yields `0%` where the truth is
  "not yet measurable". Needs ratio-first typography with the denominator shown.

### 5.2 Numbers lacking provenance

**Every number in the app currently lacks a provenance caption.** All four KPI tiles
on `/`, all four stat blocks on `/analytics`, every stage count, every score bucket,
the registry entity counts, and the enrichment counters. None state their source or
derivation. This is the largest single body of Phase 4 work.

### 5.3 Generic empty states

`EmptyState` from `SwissBits.tsx` is used at nine sites (`ActivityPage:49`,
`AnalyticsPage:23`, `CompanyLookupPage:696`, `Home:183`, `ImportHistoryPage:162`,
`InboxPage:193`, `LeadsPage:434`, `LeadsPage:713`, `PipelinePage:62`,
`ProductsPage:190`). Because they all flow through one component, upgrading it to the
**state badge → why → literal fix** contract fixes every site at once. This is the
single best leverage point in the honesty layer.

Note a real constraint: the literal fix for several of these is *not* an environment
variable — it is a user action ("add a product first"). §7's demand to "name the exact
environment variable, scope, credential, or file path" applies where a credential is
genuinely the blocker (the AI stack, `RESEND_API_KEY`, the local model endpoint). For
action-blocked states the honest equivalent is the exact route and control to use.
I will use whichever is true per site rather than forcing env-var phrasing everywhere.

### 5.4 Buttons that fail on click rather than reporting capability

Verified candidates: outreach send when `RESEND_API_KEY` is absent or the lead has
no email (currently falls back with a toast *after* the click); "Find Contact Info"
and "Extract verified info" when the local AI stack is not reachable; discovery when
no product is selected. These should render their incapability as a `no creds` /
`no email` badge state before being pressed.

## 6. Scope corrections against the spec

Two, both grounded in §6.3's own instruction to skip archetypes the app has no
equivalent for, and §1's instruction to defer rather than force logic changes.

**§6.3 archetypes largely do not apply.** The app has no force-directed graph, no
layered network, no orbiting stage flow, no radar, no camera-driven visualisation, no
week calendar, no hierarchy tree, and no process chain. Building them would require
inventing data, which §6.3 forbids. Applicable archetypes: **bar series** (Home's
7-day counts), **donut with legend table** (lead sources / top industries — a real
categorical distribution that currently renders as a list), **kanban board**
(PipelinePage, already a real board), **gravity lanes** (InboxPage's triage, already
a real priority ordering), **sparkline**, and **stage spine with conversion
percentages** (the funnel on `/analytics` and `/`). §6.1 and §6.2 apply in full to
every one of those.

**Parts of §7 are unreachable without logic edits.** Where the payload does not
distinguish "ran and found nothing" from "never ran", presentation cannot invent the
distinction. Those land in `RETROFIT-NOTES.md` per §1 rule two.
