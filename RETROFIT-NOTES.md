# Terminal Brutalism retrofit — closing notes

Third and final document of the presentation retrofit, after `RETROFIT-AUDIT.md` (Phase 1, what
existed and what was untouchable) and `RETROFIT-PLAN.md` (Phase 2, the intended sequence). This one
records what was actually built, the conventions a future editor must not re-derive, and the honesty
gaps left as recommendations rather than silently papered over.

Spec source: `THE-SINGLE-PROMPT.txt`. The binding constraint throughout was that the retrofit is
**presentation-only** — no `server/`, `drizzle/` or `shared/` logic changed, so no number on screen
changed meaning. That is why the suite stayed green across the whole pass rather than needing
expectation edits.

## Rules that had to hold, and did

| Rule | How it is enforced |
|---|---|
| Every number carries provenance | `Metric`/`Bar` take a `provenance` prop; `ProvenanceMark` prints measured/derived (ƒ)/estimate/unknown |
| An unknown value is never rendered as `0` | `NO_VALUE` (em dash) is the shared absence glyph; zero means a counted zero |
| Long tails fold, and totals close | `foldTail(rows, limit)` plus `TotalRow` with an `accounted` count |
| Categories separate by glyph, not hue | `CATEGORY_GLYPHS` in `Charts.tsx`; colour is reserved for role (ok/warn/err) |
| Motion stays under 300ms and is gated | Four tiers in `index.css`, `--ease: cubic-bezier(0.32, 0.72, 0, 1)`, all behind `prefers-reduced-motion` |
| Theme is correct before first paint | Pre-paint script in `client/index.html`; `ThemeContext` emits `data-theme` and keeps the legacy `.dark` class in sync for shadcn |

## Foundation

- `client/src/index.css` — token contract for both themes (mono, light), mono type system, page
  furniture utilities, the motion library, `.grid-bg`, `.nav-item-active`.
- `client/src/components/leadline/Terminal.tsx` — the primitive set: `PageHeader`, `SectionLabel`,
  `Panel`, `Metric`, `Bar`, `TotalRow`, `Badge`, `Dot`, `Keycap`, `EmptyState`, `Skeleton`,
  `NotConfigured`, `ProvenanceMark`, `foldTail`, `NO_VALUE`.
- `client/src/lib/viz/{seed,sparkline,barSeries,donut,stageSpine}.ts` — pure geometry, unit-tested
  independently of React so chart maths never needs a DOM to verify.
- `client/src/components/leadline/Charts.tsx` — `Sparkline`, `BarSeries`, `DonutChart`, `StageSpine`.
- `client/src/designSystem.test.ts` — contract test: default theme first, every theme defines every
  token, the pre-paint script covers all themes, bare `:root` matches the default.

## Conventions worth not rediscovering

- `PageHeader` prepends `// ` to `eyebrow` itself — pass the text without slashes.
- `Panel` has **no** `accent` prop. For an accent rule pass
  `style={{ borderLeftWidth: "3px", borderLeftColor: "var(--warn)" }}`.
- `.hoverable` brightens the border and moves nothing. Hover must not shift layout anywhere.
- Reuse `.link-t` (inline link) and `.kv-key` (9px uppercase key for key/value rows) instead of
  ad-hoc spans; `.code-t` boxes an inline literal and `.press-t` gives press feedback to non-`Button`
  tiles.
- Role tokens only: `--text/-2/-3`, `--surface/-2/-3`, `--border-t/--border-strong`, `--hairline`,
  `--accent-t/--accent-ink`, `--ok/--warn/--err`, `--viz-1..3`, `--ramp-0..6`.

## Screens

All routed screens were retrofitted: Home (Command Centre), Leads and Lead detail, Pipeline, Inbox,
Products, Templates, Activity, Imports, Lookup, Registry, Settings, Analytics, 404, plus the shell
(`DashboardLayout`) and the bulk-job surfaces (`BulkJobProgress`, `BulkImportDialog`).

The recurring editorial change was rewriting empty states to say what is **not known** instead of
implying a value. A few worth citing as the pattern:

- **Analytics** — reply and meeting rates render an em dash with "rate undefined" when the
  denominator is empty, rather than a misleading `0%`, and both carry the derived (ƒ) mark.
- **Pipeline** — an empty column says "No leads here" and the footer states plainly that an empty
  column is not a loss.
- **Imports** — counters distinguish duplicates (already existed) from skipped (unusable) from
  pending (outcome unknown); the unfilled part of a progress bar is captioned as work not yet
  attempted.
- **Templates** — provenance is explicit (product override / inherited·account / inherited·built-in /
  built-in default / unsaved), and the variable strip states that unfilled variables are dropped
  rather than sent as literal placeholders.
- **Inbox** — a missing sentiment renders a dashed "Unread" badge instead of defaulting to neutral.

`ComponentShowcase.tsx` was deliberately left on the legacy vocabulary: it is not routed in
`App.tsx`, is unreachable by users, and documents the shadcn defaults.

## Verification

- `npx tsc --noEmit` clean; `pnpm test` green at the close of the retrofit (727 tests / 48 files;
  the suite has since grown with later feature work).
- Screenshot sweep at 1280 wide across every route, plus a mobile sweep at 375 wide.
- Screenshot caveat that cost time and should be remembered: the capture browser is often faster
  than the session query, so dashboard routes can land on the auth skeleton. An empty capture is an
  auth-timing artefact, not a layout bug — verify such routes individually.

## Honesty gaps left as recommendations

These are presentation-visible but **not** presentation-fixable, so they were recorded rather than
disguised:

1. **Enrichment depth cannot distinguish "ran, found nothing" from "never ran."** Both arrive as an
   absent value, so the panel cannot honestly separate them. Fixing this needs a payload change
   (an explicit attempted-at / outcome field), which was out of scope for a presentation-only pass.
   Rendering a confident "0 found" would have been the dishonest shortcut.
2. **No assistant dock.** The spec described a dock that pushes content rather than overlaying it.
   This app has no assistant surface to dock, so building the container would have meant inventing a
   feature to justify a layout. Skipped deliberately.
