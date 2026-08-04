# RETROFIT-PLAN — screen sequencing, archetypes, collisions

Phase 2 deliverable. Follows `RETROFIT-AUDIT.md`. No code changed to produce this.

## 1. Primitives to build in Phase 3

All live in `client/src/components/terminal/` as stateless, server-renderable
components. `SwissBits.tsx` keeps its exported names so its ten importing pages
need no edits to their import lines — its internals are re-pointed at these.

| Primitive | Contract | Consumers |
|---|---|---|
| `Dot` | 6px square, four states `ok\|warn\|err\|off`, `pulse` opt-in. `off` is hollow via inset box-shadow | Kanban headers, settings, status rows, nav footer |
| `Badge` | 9.5px uppercase, `0.14em`, `color-mix` 35% border on 9% fill, `ghost` dashed variant | Score, stage, meeting, source, capability |
| `SectionLabel` | 10px/700/uppercase/`0.26em`, optional count, trailing hairline rule | Every panel on every screen |
| `SectionHeader` | `SectionLabel` plus right-aligned actions slot | Panels with controls |
| `PageHeader` | `//` eyebrow, large uppercase title, **no description**, optional `caret` | All 13 screens |
| `Keycap` | square, `border-bottom-width: 2px` | Leads table shortcuts, command hints |
| `Sparkline` | 72×22, polyline 1.5px + 0.1-opacity polygon fill, both `var(--accent)` | KPI tiles |
| `Metric` | ratio-first: large value + muted denominator + provenance caption + `unknown` reason | Every KPI on `/` and `/analytics` |
| `EmptyState` | state badge → why → **literal fix** (env var *or* exact route+control) | 10 existing call sites |
| `CapabilityButton` | wraps a button; renders `no creds` / `no email` / `no product` badge and disables when incapable | Outreach send, enrich, extract, discover |

`Metric` and `EmptyState` carry the honesty layer for the whole app. They are the
two components that matter most.

## 2. Screen → archetype mapping

Per §6.3, archetypes with no existing equivalent are skipped rather than invented.
Six of the sixteen archetypes have a real basis in this app.

| Screen | Archetype(s) applied | Skipped, and why |
|---|---|---|
| `/` Home | **Bar series** (7-day counts), **Donut + legend table** (lead sources, top industries), **Stage spine with conversion %** (pipeline), **Sparkline** (KPI tiles) | Force-directed graph, reprojection, radar, process chain, week calendar, hierarchy tree — no such data exists |
| `/analytics` | **Stage spine with conversion %** (funnel), **Donut + legend table** (score split), **Multi-line trend plot** only if a time series exists in the payload; audit found none, so omitted | Radar, camera, fullscreen portal |
| `/pipeline` | **Kanban board** — LED column headers, right-aligned counts, struck-through completed cards, empty space left empty | — |
| `/inbox` | **Gravity lanes** — position encodes triage priority, printed gravity rule, `quiet` for an empty lane | — |
| `/leads` | Dense table. No archetype; §6.2 rules 1, 4, 5, 6 apply (provenance, fold, glyphs, counts) | — |
| `/leads/:id` | **Process chain** for the sequence steps — edges labelled with the artefact, realised vs proposed as solid vs dashed | Graph portal |
| `/lookup` `/registry` | Result rows + provenance panel. §6.2 rules 1 and 6 | — |
| `/imports` | Row list with progress. §6.2 rule 1 | — |
| `/templates` | Editor + preview. Furniture and honesty only | — |
| `/products` | Card list. Furniture and honesty only | — |
| `/activity` | Timeline rows with glyph channels per activity type | — |
| `/settings` | **Concentric status core** is tempting but there are no subsystem volumes to sample; use a plain status matrix with `Dot` instead | Status core — would need invented volumes |
| `/404` | Furniture only | — |

**Assistant dock.** `AIChatBox.tsx` exists but is not currently mounted as a dock.
§6.3's dock archetype (resizable, persisted width, pushes via margin) is a real
addition and is scheduled last, after the screens, since it changes the shell.

## 3. Work order

Highest-traffic first, most chart-heavy last, per §8.

1. **Foundation + shell** — tokens, both themes, motion library with reduced-motion, pre-paint script, primitives, design-system test, `DashboardLayout` sidebar/topbar/footer.
2. **`/leads`** — highest traffic, 1017 LOC, sets the table idiom every other list follows.
3. **`/leads/:id`** — 1023 LOC, second-highest traffic, introduces the process chain.
4. **`/pipeline`** — kanban, small file, proves the LED language.
5. **`/inbox`** — gravity lanes.
6. **`/products`**, **`/templates`**, **`/activity`**, **`/imports`**, **`/404`** — furniture + honesty, low risk, batched.
7. **`/lookup`** — 806 LOC, provenance-heavy.
8. **`/settings`** — status matrix, capability reporting.
9. **`/` Home** — most chart-heavy, four archetypes, built last so the chart modules are proven.
10. **`/analytics`** — shares Home's chart modules, so it follows immediately.
11. **Assistant dock** — shell change, last.

Chart layout maths goes in `client/src/lib/viz/` as pure modules with a colocated
test file: `barSeries.ts`, `donut.ts`, `stageSpine.ts`, `sparkline.ts`, `seed.ts`.
All coordinates rounded to 2dp; all randomness from an FNV-1a seed, never `Math.random`.

## 4. Collisions and presentation-only resolutions

Each is a place the language fights existing behaviour. Every resolution below is
presentation-only; anything that could not be resolved that way is deferred.

**Theme mechanism is a class, the contract wants an attribute.** `ThemeContext`
toggles `.dark` on `documentElement`; the token contract keys off
`:root[data-theme='…']`. Also `App.tsx` mounts `defaultTheme="light"`, but the new
default is the dark monolith. *Resolution:* set both `data-theme` and the legacy
class in the same effect so the 68 shadcn files keyed on `.dark` keep working, add
the pre-paint script, and register `mono` first. The provider's public contract
(`theme`, `toggleTheme`, `switchable`) is preserved exactly.

**Tailwind's radius tokens versus `* { border-radius: 0 !important }`.** The global
rule would override shadcn's rounded variants. `--radius` is already `0rem` here so
the visual result is identical, but the `!important` sledgehammer would also flatten
`Avatar`'s circle. *Resolution:* apply the rule, then exempt genuinely-circular
affordances (`.rounded-full` avatars) with a narrow allowlist comment explaining why.

**Two token systems in `index.css`.** The `--bd-*` hex palette duplicates the oklch
set. *Resolution:* re-point `--bd-*` at the new role tokens rather than deleting
them, so no consumer breaks, then delete only once grep confirms zero references.

**Swiss red is currently the accent; the new accent is white.** `--primary`,
`--destructive`, `--ring` and `--chart-1` all carry `oklch(0.57 0.235 27.5)`.
*Resolution:* `--primary` → `--accent` (white on mono), `--destructive` → `--err`.
Red stops being decorative and becomes error-only, which is the point of §2.

**Hover currently lifts and shadows.** Cards across the app use `hover:shadow` and
translate. *Resolution:* strip to `border-color` transitions per §5.1. This is the
rule most likely to be violated by reflex, so it goes in the design-system test.

**`?? 0` guards a loading state, not an unknown.** Verified: `analytics.overview`
iterates real rows, so its zeros are true. Rendering `— no data` for them would be a
*new* dishonesty. *Resolution:* `Metric` takes an explicit `loading` prop and renders
`—` with reason `loading` only while the query is in flight; a resolved zero stays `0`
with its provenance caption.

**Empty states blocked by user action, not credentials.** §7 demands the literal env
var; several states are blocked by "no product exists yet". *Resolution:* `EmptyState`
takes a discriminated `fix` — `{kind:'env', name, scopes}` or
`{kind:'action', route, control}` — so each site states whichever is *true*. Forcing
env-var phrasing onto an action-blocked state would be false precision.

**Charts are CSS width divs with no geometry module.** *Resolution:* build the pure
modules and re-render the same numbers through them. No new data, no new queries.

**Sequence steps as a process chain need per-step cost and owner.** The payload has
neither. *Resolution:* build the chain from what exists — step number, channel,
status, timestamp, artefact label — and omit cost/owner chips rather than fabricate
them. Logged in `RETROFIT-NOTES.md`.

**Enrichment depth cannot distinguish "ran, found nothing" from "never ran".**
Payload-level gap; presentation cannot fix it. **Deferred to `RETROFIT-NOTES.md`
as a recommendation**, per §1 rule two. This is the one honesty gap that will remain
open at handover, and it will be stated plainly rather than quietly rendered as `0`.

**No client test harness exists.** The design-system test §8 mandates needs jsdom.
*Resolution:* add a `client`-scoped vitest project alongside the existing server one
so all 674 server tests keep running unchanged under the same command.

**`data-testid` / `aria-*` preservation.** Table rows, dialogs and bulk controls carry
them. *Resolution:* every screen edit is a `className`/wrapper change; a final
`git diff` grep confirms no identifier attribute was dropped.
