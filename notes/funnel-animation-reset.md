# Funnel canvas animation instability — diagnosis

## Observed behaviour (from user screen recording, 2026-08-08)

Video analysed with `manus-analyze-video`. Verbatim findings for the **Flow** view:

- Nodes glide smoothly left→right while in motion, no jitter or flicker.
- **The animation abruptly resets roughly every 5 seconds.** Nodes in transit
  instantly disappear and reappear at the starting point.
- At the start of each cycle nodes are **overlapping in a dense pile at the left
  edge** (the IMPORTED stage), then spread out as they travel right.
- Timeline: cycle starts 00:00, resets at 00:05, resets again at 00:10, third
  cycle begins 00:11.
- Nodes never drift off-screen; they vanish mid-path at the reset instead.

Radial view was not clearly visible in the recording but shares the same code
shape, so it is assumed to have the same defect.

## Root cause

Three compounding problems, all in the two canvas components.

### 1. The rAF effect restarts on every poll

Both `FunnelFlowCanvas` and `FunnelRadialCanvas` declare the animation effect as:

```
React.useEffect(() => { ... startMs.current = performance.now(); ... },
  [journeys, reducedMotion]);
```

`FunnelPage` polls `leadgen.funnel.journeys` every **3000ms** while a job is
active (15000ms otherwise) and rebuilds `allJourneys` via `buildJourneys(...)`
on each response, producing a **new array identity every poll**. That tears
down and re-runs the effect, which resets `startMs` to now — so `elapsed`
returns to 0 and `replayPos` / `spiralEntry` replay the entry trajectory from
the beginning for *every* node. This is the visible ~5s reset.

### 2. Entry replay is not gated to new leads

`replayPos()` returns a non-null position for any node whose `elapsed` is still
within the entry window, and returns the pre-entry staging point
(`hubX(0) - 60 - …`, i.e. off to the left of the first hub) when
`t <= 0`. Because `elapsed` keeps resetting, every node is perpetually inside
its entry window, which is why they pile up at the left edge instead of sitting
in their stage orbits. Entry motion should play **once per newly-arrived lead**,
not for the whole set on every refetch.

### 3. Array index is used as the placement seed

`orbitTarget(j, idx, …)`, `replayPos(j, idx, …)`, `radialOrbitTarget(j, idx, …)`
and `spiralEntry(j, idx, …)` all derive angle/radius/jitter from the node's
**array index**. `posRef`/`polarRef` are correctly keyed by `j.id`, but the
*target* the node is lerping toward moves whenever the index changes.

`server/db.ts` `listLeads` orders by `desc(leads.updatedAt)` (line ~971), and
extraction bumps `updatedAt` — so during a live run the same lead set genuinely
arrives in a **different order every 3s poll**, silently reseating every node's
orbit. Placement must be seeded from the stable `j.id`, not `idx`.

## Fix plan

1. Keep the rAF loop mounted for the component's lifetime — depend only on
   `[reducedMotion]`, and read the latest `journeys` through a ref so fresh data
   is used without restarting the clock.
2. Track first-seen time per lead id in a ref. Replay entry only for ids seen
   for the first time after initial mount, using `now - firstSeen` as that
   node's own elapsed. Nodes present on first mount settle directly into orbit.
3. Replace every `idx` placement seed with a deterministic hash of `j.id` so
   ordering churn cannot move a node's target.

## Progress

### FunnelFlowCanvas.tsx — DONE

- Added `seedOf(id)` (`(id * 2654435761) % 100000`) and `ENTRY_WINDOW_MS`.
- `orbitTarget` and `replayPos` now take a `seed` instead of `idx`; all `rnd()`
  salts and the golden-angle term derive from it. Zero `idx` references remain
  in the file (verified by grep).
- Added `journeysRef` (assigned every render) so the rAF loop reads fresh data;
  the loop's dep array is now `[reducedMotion]` only, so polls no longer restart
  the clock.
- Added `firstSeenRef` + `didMountRef`: each lead's entry progress is
  `ts - firstSeen(id)`. Leads present at first data arrival are backdated by
  `ENTRY_WINDOW_MS` so they settle straight into orbit; only genuinely new ids
  replay the entry trajectory.
- Both refs are pruned when a lead leaves the filtered set.
- Render loop and halo `animationDelay` now use `seed`, not `idx`.

### FunnelRadialCanvas.tsx — TODO

Same four changes. Its equivalents are `radialOrbitTarget(j, idx, …)` and
`spiralEntry(j, idx, …)`; state map is `polarRef` (keyed by id already); the
rAF effect is at ~line 147 with deps `[journeys, reducedMotion]`; the seeding
effect is at ~line 135; reduced-motion effect at ~line 179; render loop uses
`idx` around lines 268-293. Note the radial loop lerps angle via
`coreDelta(prev.a, target.a)` — preserve that shortest-path behaviour.

## Note on an unrelated stale error

The dev server keeps reporting `server/aiEngine.ts:509:1: ERROR: Unexpected "*"`
from esbuild, timestamped 10:32:35Z. This is **stale** — `tsc --noEmit` reports
0 errors and line 509 is ordinary code (`asString(rec.sentiment, 30)`), with the
file ending cleanly at `});\n}`. Ignore it; do not "fix" line 509.
