# Funnel Screen Replication Prompt — Flow and Radial Projections on Live Bulk-Extraction Data

**Author:** Manus AI
**Purpose:** Paste this entire document into a coding agent working on your project. It is self-contained; no companion files are required.

---

## How to use this document

Everything below is the prompt. Fill the three bracketed placeholders in section 2 with your own domain vocabulary, then hand the whole thing over. Every numeric constant quoted here was read out of the running implementation rather than remembered, and every derived figure was verified against the live screen.

Three placeholders, all in section 2:

| Placeholder | What it is | Reference value |
|---|---|---|
| `[STAGES]` | Your ordered pipeline stages, 5 recommended | first_touch → engaged → nurtured → opted_in → converted |
| `[SEGMENTS]` | Your acquisition sources, 6 recommended | Instagram, YouTube, Newsletter, X/LinkedIn, Forms, Word of mouth |
| `[SOURCES]` | Your extraction lanes | Attio, GoHighLevel, Trakyo, Meta Ads |

---

# PROMPT BEGINS

Build a Funnel screen with two interchangeable projections of one dataset — a left-to-right **Flow** view and an outside-in **Radial** view — driven by live bulk-extracted records rather than a static seed. Follow this specification exactly. Where it states a number, use that number. Where it explains a reason, that reason is the acceptance criterion, and if you find yourself deviating, the deviation must serve the stated reason better than the original.

## 1. The governing idea

This is not a funnel chart. A funnel chart shows aggregate volume per stage and answers one question: how many fell out. This screen shows **every individual record as a living node** and answers a different question: which specific records need attention today, and why.

That distinction drives every decision below. Node size, orbit distance, hue, opacity, ring style and pulse each encode a separate dimension, so an operator reads six facts about one record without clicking. The two projections re-encode the *same* nodes against two different axes:

| | Flow | Radial |
|---|---|---|
| Spatial axis | Stage, left → right | Acquisition source, by wedge |
| Depth axis | — | Stage, outside → in |
| Hue encodes | Current stage | Entry source |
| Answers | Where is everyone in the pipeline | Which sources produce which outcomes |

Both share one node vocabulary, one data model, one selection state and one detail card. Switching projections must never feel like navigating to a different screen — everything outside the canvas stays identical.

## 2. Domain model

Replace the bracketed vocabulary with yours. Keep the shapes.

### Stages — `[STAGES]`

Define an ordered array of five stages, outermost/leftmost first. The reference:

```ts
export const FUNNEL_STAGES: { id: FunnelStage; label: string }[] = [
  { id: 'first_touch', label: 'First touch' },
  { id: 'engaged',     label: 'Engaged' },
  { id: 'nurtured',    label: 'Nurtured' },
  { id: 'opted_in',    label: 'Opted in' },
  { id: 'converted',   label: 'Converted' },
];
const STAGE_INDEX = Object.fromEntries(FUNNEL_STAGES.map((s, i) => [s.id, i]));
```

Five is a deliberate ceiling, not an arbitrary count. The Flow view spaces hubs 225px apart across a 1100px canvas and the Radial view nests five rings between r=288 and r=48; at six stages the hubs crowd and the innermost rings collapse. If your pipeline has ten stages, **map them down to five canonical hubs** rather than adding rings. Section 9 shows exactly how the reference collapses a ten-stage CRM.

### Acquisition segments — `[SEGMENTS]`

Six wedges, in render order clockwise from twelve o'clock:

```ts
export const ACQUISITIONS = [
  { id: 'instagram',     label: 'Instagram' },
  { id: 'youtube',       label: 'YouTube' },
  { id: 'newsletter',    label: 'Newsletter' },
  { id: 'x_linkedin',    label: 'X / LinkedIn' },
  { id: 'form',          label: 'Forms' },
  { id: 'word_of_mouth', label: 'Word of mouth' },
];
```

The last entry is not a channel. It is the **honest catch-all for records whose origin nothing tracked**, and it must be labelled as a real thing rather than as "Other" or "Unknown". Naming it after the most likely untracked reality — word of mouth, referral, direct — tells the operator something true. A bucket named "Unknown" tells them only that you failed.

### The record shape

Every extraction lane must normalize into this single shape before anything renders. This is the seam that makes the screen source-agnostic.

```ts
type FunnelTouch = {
  id: string;
  contactId: string;
  seq: number;
  stage: FunnelStage;        // which hub this touch belongs to
  channel: 'organic' | 'ads' | 'dm' | 'email' | 'webinar' | 'call' | 'checkout' | 'crm';
  label: string;             // human sentence — also carries attribution hints
  source: string;            // which lane produced it
  at: string;                // 'YYYY-MM-DD'
};

type FunnelJourney = {
  id: string;                // prefix by lane: `attio-…`, `ghl-…`, `apify-…`
  name: string;
  status: FunnelStage;       // current stage
  relationship: 'hot' | 'warm' | 'cold';
  likelihood: number;        // 0–100, ICP fit
  product: string | null;
  amountUsd: number | null;
  url: string | null;        // deep link back to the source record
  email: string | null;
  phone: string | null;
  person: string | null;
  company: string | null;
  role: string | null;
  linkedin: string | null;
  createdAt: string;         // 'YYYY-MM-DD'
  touches: FunnelTouch[];    // chronological
};
```

Validate every row against a schema (Zod or equivalent) at the boundary and **skip malformed rows individually inside a try/catch**. One bad record from a scraped source must never blank the screen.

## 3. Time constants and the decay model

These three numbers govern every colour, queue and archive decision:

```ts
export const STALL_DAYS = 7;         // quiet longer than this → the node runs red
export const DECAY_DAYS = 90;        // quiet longer than this → leaves the canvas
export const DECAY_FADE_START = 21;  // fade toward red begins here
```

```ts
export function decayFactor(days: number, status: FunnelStage): number {
  if (status === 'converted') return 0;
  return Math.min(1, Math.max(0, (days - DECAY_FADE_START) / (DECAY_DAYS - DECAY_FADE_START)));
}

export function journeyMeta(j: FunnelJourney, now: Date) {
  const lastAt = j.touches[j.touches.length - 1]?.at ?? j.createdAt;
  const days = Math.max(0, Math.floor(
    (now.getTime() - new Date(`${lastAt}T00:00:00Z`).getTime()) / 86_400_000));
  const canStall = j.status !== 'converted' && j.status !== 'first_touch';
  const state = j.status === 'converted' ? 'converted'
    : days > DECAY_DAYS ? 'decayed'
    : canStall && days > STALL_DAYS ? 'stalled'
    : 'active';
  return { daysSinceLastTouch: days, state };
}
```

Four decisions embedded here are easy to get wrong:

**Quiet time reads the last touch, not the creation date.** A record created in January and worked yesterday is fresh, not eleven months stale. Section 9's touch-synthesis rule exists entirely to keep this honest when the source system gives you only a current stage.

**`first_touch` records cannot stall.** Nobody has engaged them yet, so there is no silence to interpret. They still decay after ninety days — an untouched record eventually is a problem — but they must not run red at day eight for a conversation that never began.

**Converted records never decay.** A closed deal quiet for six months is not dying. Freeze it green permanently.

**Advancing a stage resets the clock,** because advancing writes a new touch. Movement is what keeps a node vivid, which is the behaviour you want the operator to internalise.

## 4. Deriving the node model

One function turns validated records into renderable nodes, and both projections consume its output.

```ts
export function funnelSpaceModel(journeys: FunnelJourney[], now: Date): FunnelSpaceNode[] {
  return journeys.map((j) => {
    const hubs: number[] = [];
    for (const t of j.touches) {
      const col = STAGE_INDEX[t.stage];
      if (hubs[hubs.length - 1] !== col) hubs.push(col);   // collapse repeats
    }
    if (hubs.length === 0) hubs.push(0);
    const meta = journeyMeta(j, now);
    return {
      ...j,
      state: meta.state,
      daysSinceLastTouch: meta.daysSinceLastTouch,
      hubs,                                  // the path travelled
      currentHub: hubs[hubs.length - 1],     // where it lives now
      radius: 2.5 + (j.likelihood / 100) * 3,  // 2.5–5.5 px
      decay: decayFactor(meta.daysSinceLastTouch, j.status),
    };
  });
}
```

The repeat-collapse matters: **a node travels sections, not touches.** Five emails inside one stage are one hub visit. Without this, a heavily-emailed record replays five identical hops in place and looks broken.

The radius range 2.5–5.5px looks impossibly small in isolation and is correct in context. These are constellation nodes at roughly 1/200th of canvas width. Larger and a hundred-record cluster becomes a solid disc.

The Radial view extends the same nodes rather than rebuilding them:

```ts
export function funnelRadialModel(journeys: FunnelJourney[], now: Date): FunnelRadialModel {
  const segments = ACQUISITIONS.map((a) => ({ ...a, count: 0, converted: 0 }));
  const acquisitionById = new Map(journeys.map((j) => [j.id, acquisitionFor(j)]));
  const nodes = funnelSpaceModel(journeys, now).map((n) => {
    const seg = SEGMENT_INDEX[acquisitionById.get(n.id) ?? 'word_of_mouth'];
    segments[seg].count++;
    if (n.state === 'converted') segments[seg].converted++;
    return { ...n, segment: seg, rings: n.hubs, currentRing: n.currentHub };
  });
  return { nodes, segments };
}
```

All six segments are always present in the returned array **even at count zero**, so the rim reads as a fixed compass. Verified live: the reference renders `Newsletter · 0`, `Forms · 0` and `Word of mouth · 0` alongside `Instagram · 10 ✓5`. A rim that reflows to fit the current dataset is unreadable across refreshes, and an absent channel is itself information.

## 5. Two different counts, both correct

This is the single most common place to introduce a lie, so implement it deliberately.

```ts
export function funnelSummary(journeys: FunnelJourney[]): FunnelSummary {
  const converted = journeys.filter((j) => j.status === 'converted');
  const stages = FUNNEL_STAGES.map(({ id }, i) => {
    const reached = journeys.filter((j) => STAGE_INDEX[j.status] >= i);  // >= not ===
    const firstChannel = (j: FunnelJourney) => j.touches[0]?.channel;
    return {
      stage: id,
      total: reached.length,
      organic: reached.filter((j) => firstChannel(j) === 'organic').length,
      ads: reached.filter((j) => firstChannel(j) === 'ads').length,
      conversionFromPrev: null as number | null,
    };
  });
  for (let i = 1; i < stages.length; i++) {
    const prev = stages[i - 1].total;
    stages[i].conversionFromPrev = prev > 0 ? Math.round((stages[i].total / prev) * 1000) / 10 : null;
  }
  return { clients: journeys.length, converted: converted.length,
           revenueUsd: converted.reduce((s, j) => s + (j.amountUsd ?? 0), 0), stages };
}
```

The hub readout counts records that **reached** a stage — furthest progress at or past it. The stage filter chips below the canvas count records **currently sitting** in that stage. These produce different numbers from the same data, and the reference's live figures show exactly why both are needed:

| Stage | Hub readout (reached) | Filter chip (currently) |
|---|---|---|
| First touch | 13 | 0 |
| Engaged | 13 · 100% | 2 |
| Nurtured | 11 · 84.6% | 1 |
| Opted in | 10 · 90.9% | 3 |
| Converted | 7 · 70% | 7 |

Thirteen records reached `Engaged`, but none are sitting at `First touch` right now. Conversion between stages is meaningful only against *reached*; a work queue is meaningful only against *currently*. Using one number for both purposes makes one of the two readings false. Note also that `>=` rather than `===` means a record that skipped an optional stage still counts as having progressed past it — otherwise every optional step manufactures a phantom drop-off.

Round conversion to one decimal: `Math.round(x * 1000) / 10`. Emit `null`, not `0`, when the previous stage is empty, and render nothing rather than `0%` — a division by zero is not a conversion rate of zero.

## 6. Attention queues

The screen must answer *what do I do today*, capped so the rail reads at a glance.

```ts
export const ATTENTION_CAP = 4;
export const PUSH_LIKELIHOOD = 70;

// hot and still moving — momentum is when a push closes
const pushNow = metas
  .filter(({ j, meta }) => meta.state === 'active' && j.status !== 'converted'
    && j.likelihood >= PUSH_LIKELIHOOD
    && decayFactor(meta.daysSinceLastTouch, j.status) === 0)
  .sort((a, b) => a.meta.daysSinceLastTouch - b.meta.daysSinceLastTouch
                || b.j.likelihood - a.j.likelihood)
  .slice(0, ATTENTION_CAP);

// visibly fading — highest likelihood first, because those are worth saving
const saveNow = metas
  .filter(({ j, meta }) => meta.state !== 'decayed' && j.status !== 'converted'
    && decayFactor(meta.daysSinceLastTouch, j.status) > 0)
  .sort((a, b) => b.j.likelihood - a.j.likelihood
                || b.meta.daysSinceLastTouch - a.meta.daysSinceLastTouch)
  .slice(0, ATTENTION_CAP);
```

The two queues sort on opposite primary keys and that asymmetry is the whole point. **Push** sorts by freshness ascending, so a 74% record quiet two days outranks an 84% record quiet three days — verified live in the reference rail. **Save** sorts by likelihood descending, because among records already fading, value decides who is worth the rescue. The explicit `decayFactor === 0` guard in `pushNow` keeps a fading record out of the push queue even when stalling cannot formally apply to it: a fading lead is a save, not a push.

Every rail row links to `?lead=<id>`, which pins that record's card in whichever projection is open.

## 7. Shared visual mathematics

Both canvases import these. All must be pure and deterministic — no `Math.random`, no `Date` — or server and client will disagree on first paint.

```ts
export const rnd = (i: number, salt: number): number => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return Math.round((x - Math.floor(x)) * 10000) / 10000;
};

export const easeInOut = (u: number): number =>
  u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;

export const smoothK = (dtMs: number, tauMs = 110): number =>
  1 - Math.exp(-Math.min(Math.max(dtMs, 0), 64) / tauMs);

export const decayedColor = (baseVar: string, decay: number, converted: boolean): string =>
  converted ? 'var(--ok)'
  : decay > 0 ? `color-mix(in oklab, var(--err) ${Math.round(Math.sqrt(decay) * 85)}%, ${baseVar})`
  : baseVar;

export const decayedOpacity = (decay: number): number => 0.95 - decay * 0.45;

export const orbitSpread = (clusterCount: number): number =>
  Math.min(2.4, Math.max(1, Math.sqrt(clusterCount / 12)));
```

Four of these carry non-obvious reasoning worth preserving verbatim.

**`rnd` is quantized to four decimals** because `Math.sin` differs in its final units-in-last-place between the V8 build running server-side and the one in the browser. Unquantized, those differences surface as hydration prop mismatches on `cx`/`cy`. The same reason forces the Radial view's `polar()` to round to two decimals. This is the kind of bug that appears only in production builds and wastes a day.

**`smoothK` is frame-rate independent.** A fixed per-frame lerp such as `pos += (target - pos) * 0.1` converges twice as fast at 120Hz as at 60Hz, so the animation is visibly different on different hardware. The exponential form closes the same *fraction of remaining distance per unit time* regardless of frame rate. The 64ms clamp means returning from a background tab glides instead of teleporting.

**`decayedColor` uses `sqrt(decay)`** so early decay is perceptible. Linear interpolation makes the first two weeks of fade nearly invisible, which defeats the purpose of an early warning.

**`orbitSpread` widens crowded clusters** by the square root of population, capped at 2.4×. Twelve records keep a tight constellation; a hundred-record cluster spreads into a readable field instead of a packed donut. Square root rather than linear keeps the growth sub-proportional so the cluster never overruns its neighbours.

## 8. Canvas specifications

### 8a. Flow projection

```ts
const W = 1100, H = 460;
const CY = H / 2 - 14;                          // 216 — spine above centre
const HUB_X0 = 100;
const HUB_GAP = (W - 200) / (FUNNEL_STAGES.length - 1);   // 225
const hubX = (i: number) => HUB_X0 + i * HUB_GAP;         // 100, 325, 550, 775, 1000
const hubR = (i: number) => (i === FUNNEL_STAGES.length - 1 ? 34 : 24);
const SEGMENT_COLOR = ['var(--funnel-s0)','var(--funnel-s1)','var(--funnel-s2)',
                       'var(--funnel-s3)','var(--funnel-s4)'];   // hue per STAGE
const ENTER_DELAY = 500, HOP_MS = 950, DWELL_MS = 420, PULSES = 9;
const GOLDEN = 2.399963;
const staggerMs = (count: number) => Math.min(340, 5000 / Math.max(1, count));
```

The spine sits 14px above centre so hub labels can live below without colliding. The conversion hub is 34px against 24px — the destination should look like one. The stagger formula guarantees the entire dataset finishes entering within about five seconds regardless of size, which matters when bulk extraction returns hundreds of records; a fixed per-node delay would take minutes.

Resting position, once a node has arrived:

```ts
function orbitTarget(n, i, tMs, spread) {
  const speed = (0.0001 + rnd(i, 2) * 0.00012) * (rnd(i, 3) > 0.5 ? 1 : -1);
  const a = i * GOLDEN + rnd(i, 4) * 0.5 + tMs * speed;
  const r = hubR(n.currentHub) + 5 + ((1 - n.likelihood / 100) * 20 + rnd(i, 1) * 7) * spread;
  const yFlat = 0.85 / Math.sqrt(spread);
  return {
    x: hubX(n.currentHub) + Math.cos(a) * r + Math.sin(tMs * 0.0007 + i * 2.1) * 1.6,
    y: CY + Math.sin(a) * r * yFlat + Math.sin(tMs * 0.0009 + i * 1.3) * 2.2,
  };
}
```

Note the inversion in `r`: `(1 - likelihood/100)` means **hotter records orbit closer to the hub**. Distance from centre encodes fit, so the eye finds the best records by looking at the middle of each cluster. Each node gets its own speed and direction from `rnd`, so the field never pulses in lockstep. `yFlat` flattens the ellipse as it widens, keeping wide orbits away from the labels above.

Entry replay:

```ts
function replayPos(n, i, tMs, stagger) {
  let t = tMs - (ENTER_DELAY + i * stagger);
  if (t <= 0) return { x: hubX(n.hubs[0]) - 60 - rnd(i, 5) * 30, y: CY + (rnd(i, 6) - 0.5) * 80 };
  for (let leg = 0; leg < n.hubs.length - 1; leg++) {
    if (t < HOP_MS) {
      const u = easeInOut(t / HOP_MS);
      const x0 = hubX(n.hubs[leg]), x1 = hubX(n.hubs[leg + 1]);
      return { x: x0 + (x1 - x0) * u,
               y: CY - Math.sin(u * Math.PI) * (18 + rnd(i, 7) * 22) * (rnd(i, 8) > 0.5 ? 1 : -1) };
    }
    t -= HOP_MS;
    if (t < DWELL_MS) return { x: hubX(n.hubs[leg + 1]), y: CY };
    t -= DWELL_MS;
  }
  return null;   // finished — hand over to orbit
}
```

Each hop arcs by up to 40px, with the direction chosen deterministically per node so paths separate visually. Returning `null` when the replay ends is the hand-off signal; the render loop does `replayPos(...) ?? orbitTarget(...)`, and `smoothK` easing makes the transition seamless rather than a snap.

Nine pulses travel the spine continuously to signal live machinery:

```ts
const leg = p % (FUNNEL_STAGES.length - 1);
const u = (t * (0.00008 + rnd(p, 9) * 0.00005) + rnd(p, 10)) % 1;
cx = hubX(leg) + (hubX(leg + 1) - hubX(leg)) * u;
cy = CY + Math.sin(u * Math.PI * 2 + p) * 2;
opacity = 0.5 * Math.sin(u * Math.PI);          // r = 1.8, fill var(--funnel-warm)
```

Hub rendering, per stage: a breathing dashed ring at `r + 10` (`stroke-dasharray="3 7"`, opacity 0.45, class `funnel-hub-ring`, `animationDelay: i * 0.6s`); the disc at `r` filled `var(--surface-2)`, stroked in the stage hue at 0.6, width 1.2; a 2.5px centre dot; the label at `y = CY - r - 52` (10.5px, uppercase, letter-spacing 0.16em, `--text-2`); and the count at `y = CY - r - 36` (10px, `--text-3`) reading `${total} · ${conversionFromPrev}%`. **Labels go above the cluster**, because orbiting nodes will cover anything placed below.

### 8b. Radial projection

```ts
const W = 1100, H = 680, CX = 550, CY = 340;
const SEG_COUNT = ACQUISITIONS.length;          // 6
const SEG_SPAN = (Math.PI * 2) / SEG_COUNT;
const SEG_INSET = 0.13;                         // rad kept clear of each boundary
const TOP = -Math.PI / 2;                       // wedge 0 starts at 12 o'clock
const RING = [288, 228, 170, 114, 48];          // first_touch → converted core
const WEDGE_COLOR = ['var(--funnel-s0)','var(--funnel-s1)','var(--funnel-s2)',
                     'var(--funnel-s3)','var(--funnel-s5)','var(--funnel-s6)'];
const polar = (a: number, r: number) => ({
  x: Math.round((CX + Math.cos(a) * r) * 100) / 100,
  y: Math.round((CY + Math.sin(a) * r) * 100) / 100,
});
```

`WEDGE_COLOR` skips `--funnel-s4` deliberately: s4 is the conversion green, and no acquisition wedge may ever wear the colour that means "closed". If your palette has a status colour, exclude it from the categorical scale for the same reason.

Placement:

```ts
const wedgeAngle = (n, i) =>
  TOP + n.segment * SEG_SPAN + SEG_INSET + (SEG_SPAN - 2 * SEG_INSET) * rnd(i, 11);

function bandRadius(n, i, ring) {
  if (ring >= RING.length - 1) return 6 + rnd(i, 12) * (RING[4] - 16);  // core disc
  const outer = RING[ring] - 8;
  const inner = RING[ring + 1] + 12;
  const depth = 0.15 + 0.6 * (n.likelihood / 100) + rnd(i, 1) * 0.2;
  return outer - (outer - inner) * Math.min(0.95, depth);
}
```

`SEG_INSET` reserves angular margin at each wedge boundary so a wobbling node never appears to belong to its neighbour. Inside a band, higher likelihood sits deeper — the radial equivalent of Flow's closer orbit. In the core, likelihood is ignored entirely: they bought, fit no longer ranks them.

```ts
function orbitTarget(n, i, tMs) {
  if (n.currentRing >= RING.length - 1) {
    const a = i * GOLDEN + tMs * 0.00005 * (rnd(i, 3) > 0.5 ? 1 : -1);
    return polar(a, bandRadius(n, i, 4));        // free orbit in the shared core
  }
  const wobble = Math.sin(tMs * (0.00018 + rnd(i, 2) * 0.00014) + rnd(i, 4) * TAU) * 0.09;
  const breath = Math.sin(tMs * 0.0009 + i * 1.3) * 2.4;
  return polar(wedgeAngle(n, i) + wobble, bandRadius(n, i, n.currentRing) + breath);
}
```

**Converted nodes leave their wedge for the shared core.** Inside is inside; once closed, which channel sourced them stops governing where they live. The wedge tally still credits the source in the rim label, so attribution is not lost — it moves from position to text.

The entry replay spirals inward through the rings actually visited:

```ts
const stops = [RING[0] + 46, ...n.rings.map((ring) => bandRadius(n, i, ring))];
const twist = (rnd(i, 8) > 0.5 ? 1 : -1) * 0.07;
const coreDelta = ((((i * GOLDEN) % TAU) - a + TAU * 1.5) % TAU) - Math.PI;
// per leg: intermediate hops arc by Math.sin(u * Math.PI) * twist;
// the final hop into the core bends by coreDelta * u
```

`coreDelta` computes the **shortest angular path** into the core. Without it, a node entering at 350° and settling at 10° sweeps 340° the wrong way around the circle — visually absurd and instantly noticeable. Timing is identical to Flow: 500 / 950 / 420.

Static furniture:

- Rings: `RING.slice(0, -1)` circles, `stroke="var(--border)"`, `stroke-dasharray="2 6"`, each labelled at `x = CX + 9, y = CY - r + 13` (9px, uppercase, 0.14em, `--text-3`). Only four labels for five ring entries, because the fifth is the core disc with its own text.
- Spokes: from `polar(boundary, RING[4] + 12)` to `polar(boundary, RING[0])`, `--border` at 0.7 opacity.
- Rim dot: `polar(mid, RING[0])`, r=2.5, wedge hue.
- Rim label: `polar(mid, RING[0] + 24)`, y nudged by `Math.sin(mid) * 7 + 3`; anchor `start` when `cos > 0.35`, `end` when `cos < -0.35`, else `middle`; 10.5px, uppercase, 0.14em; fill `--text-2` when count > 0, `--text-3` when empty. Text reads `${label} · ${count}` plus a `<tspan fill="var(--ok)"> ✓${converted}</tspan>` when any converted.
- Core: dashed ring at `RING[4] + 10` (`"3 7"`, `--ok` at 0.45, class `funnel-hub-ring`), disc at 48 filled `--surface-2` stroked `--ok` at 0.55 width 1.2, the word `converted` at `CY - 2` (10px, 0.18em) and the count at `CY + 14` (13px, `--ok`).

### 8c. Node rendering — identical in both projections

```tsx
const color = decayedColor(HUE_FOR_THIS_PROJECTION, n.decay, n.state === 'converted');
const emphasized = hoverId === n.id || selectedId === n.id;
const pulses = n.state === 'converted' || (n.relationship === 'hot' && n.decay < 0.5);
```

```
halo (only when `pulses`)  r = radius + 3, class funnel-halo,
                           animationDelay (i % 6) * 0.4s,
                           animationDuration converted ? 3.4s : 2.6s
relationship ring          r = radius + 2.5, width 0.8,
                           opacity emphasized ? 0.9 : 0.35 * decayedOpacity(decay),
                           stroke-dasharray "2 3" when cold
hot outer ring             r = radius + 5, width 0.6, opacity 0.25 * decayedOpacity(decay)
body                       r = radius, fill color, stroke var(--bg) width 1,
                           opacity emphasized ? 1 : decayedOpacity(decay)
label (hover/pin only)     y = -radius - 9, 11px mono, centred
```

Only wins and fresh hot records breathe. If everything pulses, nothing signals. The `(i % 6) * 0.4s` delay desynchronises the halos so the canvas shimmers rather than throbbing as one.

Six independent encodings, readable simultaneously without a click: **size** = likelihood · **orbit distance** = likelihood · **hue** = stage or source, projection-dependent · **redness** = decay · **opacity** = decay · **ring style** = relationship · **pulse** = converted or hot-and-fresh.

### 8d. Required CSS

```css
.funnel-halo {
  transform-box: fill-box; transform-origin: center;
  animation: funnel-halo 2.6s ease-out infinite;
}
@keyframes funnel-halo {
  0%        { transform: scale(0.5); opacity: 0.65; }
  70%, 100% { transform: scale(2);   opacity: 0; }
}
.funnel-hub-ring {
  transform-box: fill-box; transform-origin: center;
  animation: funnel-hub 5.5s ease-in-out infinite;
}
@keyframes funnel-hub {
  0%, 100% { transform: scale(1);    opacity: 0.35; }
  50%      { transform: scale(1.06); opacity: 0.6; }
}
@media (prefers-reduced-motion: reduce) {
  .funnel-halo, .funnel-hub-ring { animation: none; }
  .funnel-halo { opacity: 0; }
}
.funnel-space-root:fullscreen { background: var(--bg); padding: 3vh 4vw; }
```

`transform-box: fill-box` is mandatory. Without it, SVG transform-origin resolves against the viewport rather than the element and every halo expands from the canvas corner.

Honour reduced motion in the render loop too, not just in CSS. When `matchMedia('(prefers-reduced-motion: reduce)').matches`, skip `requestAnimationFrame` entirely and place each node once at `orbitTarget(n, i, 0)`.

### 8e. Palette tokens

```css
--funnel-warm: #3f7fd9;   /* spine pulses */
--funnel-s0: #5ec9f8;  --funnel-s1: #8b7cff;  --funnel-s2: #e3d872;
--funnel-s3: #2dd4bf;  --funnel-s4: #3df08c;  /* s4 = conversion green */
--funnel-s5: #f096c8;  --funnel-s6: #f0a05a;
```

Light-theme equivalents darken every hue for contrast on white: s0 `#1d8fd6`, s1 `#7a5cf0`, s2 `#a98f1c`, s3 `#0f9c8a`, s4 `#0b8a52`, s5 `#c04a8a`, s6 `#b5651d`, warm `#2f5fa8`. Define all of them per theme; the components reference only `var(--funnel-*)`, `var(--ok)`, `var(--err)`, `var(--border)`, `var(--surface-2)` and the text ramp, so theming requires no component changes.

## 9. Live bulk extraction — normalization

Everything above is source-agnostic by construction. This section is where your extraction pipeline attaches.

### The provider contract

Each extraction lane implements one function with this exact signature and failure behaviour:

```ts
async function <lane>FunnelJourneys(now = new Date()):
  Promise<{ journeys: FunnelJourney[]; excluded: number; total: number } | null>
```

**Returning `null` means "this lane is unavailable"** — no credentials, API error, timeout. It must never throw and must never return `[]` to signal failure, because an empty array is a legitimate answer meaning "extraction succeeded, nothing matched". Conflating the two is how a screen ends up silently claiming a healthy pipeline is empty.

`excluded` counts rows deliberately dropped (lost, abandoned, disqualified). Surface it; never drop rows silently.

### Bulk pagination

```ts
// Attio: offset-based, 500/page, hard cap 2000
for (let offset = 0; offset < 2000; offset += 500) {
  const res = await fetch(url, { method: 'POST', headers,
    body: JSON.stringify({ limit: 500, offset }), cache: 'no-store' });
  if (!res.ok) return null;
  const page = (await res.json()).data ?? [];
  deals.push(...page);
  if (page.length < 500) break;      // short page = last page
}

// GoHighLevel: page-based, 100/page, cap 10 pages
for (let page = 1; page <= 10; page++) {
  const batch = (await res.json()).opportunities ?? [];
  opportunities.push(...batch);
  if (batch.length < 100) break;
}
```

Always cap total pages. An unbounded loop against a paginating API is a hang waiting for a bad response, and on a scraped source it is an unbounded bill.

### Contact enrichment, and finding contacts before verifying them

When records reference related entities, batch-fetch them. **Chunk related-ID queries at exactly 100** — verified against the live Attio API, which returns HTTP 400 (`too many constraint values`) beyond that per filter. Most CRM and enrichment APIs impose a comparable cap; discover yours empirically rather than assuming.

```ts
for (let i = 0; i < ids.length; i += 100) {
  const res = await fetch(url, { method: 'POST', headers,
    body: JSON.stringify({ filter: { record_id: { $in: ids.slice(i, i + 100) } }, limit: 500 }) });
  if (!res.ok) return out;     // partial join beats no join — never throw
  out.push(...((await res.json()).data ?? []));
}
```

Order the enrichment stages correctly: **discover the contact first, then verify the discovered details.** Verification is only meaningful against a candidate that already exists, and running it first means verifying nothing. Two consequences for this screen. Records mid-pipeline must render with `email`/`phone` as `null` rather than being withheld until enrichment completes — the funnel shows pipeline state, not enrichment state. And the detail card must distinguish *not yet found*, *found but unverified*, and *verified*, because "no email" and "an email we do not trust" require different actions from the operator.

### Stage mapping

Collapse the source system's stages onto your five canonical hubs with an explicit table:

```ts
export const ATTIO_STAGE_MAP: Record<string, FunnelStage> = {
  'New Lead': 'first_touch',
  Contacted: 'engaged',
  Nurture: 'nurtured',
  Discovery: 'opted_in',
  'Technical Scoping': 'opted_in',
  'Generating Proposal': 'opted_in',
  'Proposal Sent': 'opted_in',
  Onboarding: 'converted',
  'Closed Won': 'converted',
  // 'Closed Lost' deliberately absent → excluded and counted
};
const canonical = ATTIO_STAGE_MAP[title];
if (!canonical) continue;    // renamed or new stage → skip, never crash
```

Many-to-one is expected: four proposal-ish stages all mean `opted_in` for funnel purposes. An unmapped stage must be skipped rather than bucketed into a guess — someone renaming a stage in the CRM must not silently reclassify records or take the screen down.

Where a source exposes only ordinal position, derive a fraction but let explicit names win:

```ts
function stageFor(fraction: number, stageName: string): FunnelStage {
  if (/nurtur/i.test(stageName)) return 'nurtured';   // name beats position
  if (fraction <= 0) return 'first_touch';
  if (fraction < 0.4) return 'engaged';
  if (fraction < 0.75) return 'nurtured';
  return 'opted_in';
}
```

The reference's GoHighLevel pipeline parks its "Nurture 2 Weeks" stage late in the list, so position alone would classify it as `opted_in`. Explicit semantics beat inferred geometry every time.

### Touch synthesis — the rule that keeps quiet-time honest

Most source systems give you a current stage and a timestamp, not a full history. You must synthesize a plausible history, and **the last synthetic touch must carry the real stage-entry date**:

```ts
const touches = FUNNEL_STAGES.slice(0, hubIdx + 1).map((s, i) => ({
  id: `${id}-t${i + 1}`, contactId: id, seq: i + 1, stage: s.id,
  channel: i === hubIdx && converted ? 'checkout' : 'crm',
  label: i === 0 ? 'Deal created in Attio'
       : i === hubIdx ? `Attio stage: ${title}`
       : `Progressed to ${s.label}`,
  source: 'attio',
  at: i === hubIdx ? stageSince : createdAt,     // ← the critical line
}));
```

`journeyMeta` reads the last touch, so this makes "quiet days" mean **time sitting in the current stage** — the honest reading. Set every synthetic touch to `createdAt` and each record's quiet time becomes its age, so nothing ever appears stalled and the entire decay model silently dies. This single line is the difference between a screen that surfaces neglected records and one that cannot.

### Attribution hints

The Radial view classifies entry source by keyword-matching the first touch's label, so **write attribution into that label** during normalization:

```ts
const via = [...new Set([o.source, ...(o.attributions ?? []).flatMap((a) => [a.utmSource, a.medium])]
  .filter(Boolean)
  .filter((v) => !/^\d{4}-\d{2}-\d{2}T/.test(v)))];    // drop raw timestamps
label: `Opportunity created in GHL${via.length ? ` · via: ${via.join(', ')}` : ''}`
```

Some systems store junk in their source field; the reference explicitly discards ISO timestamps because they attribute nothing. Filter obvious non-attribution values rather than passing them through to be misclassified.

The classifier itself, first match wins, order significant:

```ts
const MATCHERS = [
  { id: 'youtube',       re: /youtube|\byt\b|long-form/i },
  { id: 'instagram',     re: /instagram|\big\b|insta\b|reel|tiktok|meta ad|manychat|facebook|\bfb\b/i },
  { id: 'newsletter',    re: /newsletter|beehiiv/i },
  { id: 'x_linkedin',    re: /twitter|\bx thread|\bx post|\bx dm|\bon x\b|linkedin/i },
  { id: 'word_of_mouth', re: /referr|word of mouth|recommend/i },
  { id: 'form',          re: /\bform\b|application|typeform|survey|landing page|opt.?in/i },
];
export function acquisitionFor(j) {
  const entry = j.touches[0];
  if (!entry) return 'word_of_mouth';
  for (const m of MATCHERS) if (m.re.test(entry.label)) return m.id;
  if (entry.channel === 'ads') return 'instagram';    // paid traffic → the ads machine
  return 'word_of_mouth';
}
```

Ordering is load-bearing: `youtube` precedes `form` so "long-form" is not captured by the form matcher, and `word_of_mouth` precedes `form` so "referral form" reads as a referral. Document your own ordering rationale in a comment, because the next person to add a matcher will otherwise append it to the end and break a case.

### Scoring

Keep fit scoring transparent and legible rather than clever:

```ts
export function icpScore(deal: AttioDeal): number {
  const has = (arr?: unknown[]) => Array.isArray(arr) && arr.length > 0;
  let score = 20;                                       // floor
  if (has(v.budget_range)) score += 20;
  if (has(v.pain_points)) score += 20;
  if (has(v.timeline) || has(v.timeline_2)) score += 15;
  if (has(v.project_description)) score += 10;
  if ((v.value?.[0]?.currency_value ?? 0) > 0) score += 15;
  return Math.min(100, score);
}
const relationship = score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold';
```

Each filled qualification field is evidence of fit. An operator can look at any node and reconstruct why it is that size, which they cannot do with an opaque model output. Replace it with a real model only once one exists, and say so in the UI when you do.

## 10. Live-data architecture

### Assembly

```ts
const [attioLive, ghlLive] = await Promise.all([attioFunnelJourneys(now), ghlFunnelJourneys(now)]);
const liveJourneys = [...(attioLive?.journeys ?? []), ...(ghlLive?.journeys ?? [])];
const isLive = liveJourneys.length > 0;
const excludedCount = (attioLive?.closedLost ?? 0) + (ghlLive?.excluded ?? 0);
const liveLabel = [attioLive?.journeys.length ? `Attio ${attioLive.total}` : null,
                   ghlLive?.journeys.length ? `GHL ${ghlLive.total}` : null]
  .filter(Boolean).join(' + ');

const allJourneys = isLive
  ? mergeAttributionTouches(liveJourneys, await attributionTouches()).filter(venturePredicate)
  : getSeed().journeys(venture);

const { active, archived } = splitFunnelJourneys(allJourneys, now);
const summary = funnelSummary(active);
const radial  = layout === 'radial' ? funnelRadialModel(active, now) : null;
const spaceNodes = layout === 'flow' ? funnelSpaceModel(active, now) : null;
```

Lanes run in parallel and union; **either alone is sufficient**. One dead credential degrades the screen rather than breaking it, and the source strip shows which lanes are contributing. Only the requested projection is modelled — computing both doubles the work for something never rendered.

### Choosing a cadence

The reference queries every provider at request time with `cache: 'no-store'`. That is correct at its scale — roughly 500 records, two APIs, sub-second — but **it does not survive bulk extraction**, where a run may take minutes and cost money per execution. If your pipeline is Apify-scale, or you are paying per run, invert the flow:

| | Request-time (reference) | Snapshot (bulk extraction) |
|---|---|---|
| Trigger | Every page load | Scheduled or webhook-driven run |
| Screen reads | The source API | The persisted snapshot |
| Latency | API round trip | Local query |
| Freshness | Always current | As of the last run — **must be displayed** |
| Cost | Per page view | Per run |
| Failure | Screen falls back to seed | Screen serves the last good snapshot |

The snapshot path:

1. **Extract** on a schedule or webhook. Never on page load.
2. **Normalize** into `FunnelJourney[]` using section 9 — the identical mapper, so both cadences share one code path and one set of tests.
3. **Persist** the normalized rows plus a run record: `startedAt`, `finishedAt`, per-lane row counts, `excluded` counts, and per-lane status.
4. **Serve** the screen from persisted rows. Derivation stays at request time, because `journeyMeta` depends on `now` — quiet days must be computed against the current clock, never frozen into the snapshot. Persist the timestamps; derive the ages.
5. **Label freshness** in the header: `live · Attio 412 + GHL 130 · as of 14:20`. A stale snapshot presented as current is the worst outcome available, worse than an empty screen, because it is confidently wrong.

For incremental runs, key on the source record ID and upsert. Records that vanish from the source should be marked absent with a timestamp rather than deleted, so a partial extraction cannot silently empty your funnel. Reconcile fully on a slower cadence.

Whichever cadence you choose, the components never learn about it. They receive `FunnelJourney[]` and nothing else.

## 11. Screen composition

The canvas is one section of a screen. Everything else stays identical across projections — verified live, only the canvas and its legend swap.

**Header:** title, then a state badge and a totals badge.

```
[demo data]  or  [live · Attio 412 + GHL 130]        [7/13 converted · $44,800]
```

**Control row:** filter tabs · source strip · projection toggle · live/archive toggle. Every control is a link that sets a URL parameter; no client state. The contract:

```
?venture=<filter>  ?view=live|archive  ?stage=<id>  ?layout=flow|radial  ?lead=<id>
```

The whole screen is server-rendered and every state is shareable — an operator can send a colleague a link to one record in one projection.

**Source strip:** one indicator per lane, showing configured/live status and row count. Unconfigured lanes still appear, greyed. Twenty-one connectors reading `not_configured` is honest; hiding them implies a completeness you do not have.

**Canvas.** **Legend, which must differ per projection** — Flow says `hue = its stage`, Radial says `hue = where they came from`. Same nodes, different encoding; one shared legend is a lie in one of the two.

**Attention rails:** `push now` and `save now`, four rows each, per section 6.

**Stage filter chips** with *currently-in-stage* counts, then the **journey table**: Record · Stage · Quiet · Relationship · Likelihood · Entry · Value · Contact, each row followed by its touch trail as dated glyph chips (`◉` organic, `▣` ads, `✉` dm, `@` email, `▶` webinar, `☎` call, `$` checkout, `◈` crm).

Expensive per-row enrichment must be gated behind a filter that bounds the row count:

```ts
if (stage && tableJourneys.length > 0) commsFeed = await gatherCommsFeed(200).catch(() => null);
```

**Archive tab:** records quiet past `DECAY_DAYS`, out of the canvas but never deleted. When empty, say why — `Nothing decayed — no lead has sat quiet past 90 days` — rather than rendering a blank panel.

## 12. Every on-screen figure, as its expression

| Figure | Expression |
|---|---|
| Header `X/Y converted` | `summary.converted` / `summary.clients` |
| Header revenue | `sum(amountUsd)` over `status === 'converted'` |
| Hub total | `count(STAGE_INDEX[status] >= i)` — reached |
| Hub percentage | `round(total[i] / total[i-1] * 1000) / 10`, `null` when prev is 0 |
| Stage chip count | `count(status === stage)` — currently in |
| Rim `· N` | `segments[i].count` — nodes whose entry classified here |
| Rim `✓N` | `segments[i].converted` |
| Core count | `sum(segments[].converted)` — equals header converted |
| Archive count | `count(state === 'decayed')` |
| Node radius | `2.5 + likelihood / 100 * 3` |
| Node decay | `clamp01((quietDays - 21) / 69)`, 0 when converted |
| Quiet days | `floor((now - lastTouch.at) / 86400000)` |
| `excluded` tooltip | `sum` of per-lane excluded counts |

Two invariants worth asserting in tests: rim counts sum to `summary.clients`, and rim converted counts sum to `summary.converted`. Both held live in the reference — 10+1+0+2+0+0 = 13 clients, 5+1+1 = 7 converted.

## 13. Acceptance checks

Rendering: hubs at x = 100, 325, 550, 775, 1000 with the last at r=34; five rings at 288/228/170/114/48 with only four ring labels; all six wedges present including empty ones; nodes 2.5–5.5px; converted nodes green in the core regardless of source wedge.

Behaviour: entire dataset enters within ~5s at any size; no node crosses a wedge boundary; the final radial hop takes the short way into the core; hot nodes orbit closer than cold; only converted and hot-fresh nodes pulse; reduced motion places nodes statically with no halos.

Data honesty: hub counts differ from chip counts and both are correct; conversion renders nothing rather than `0%` against an empty previous stage; excluded rows are counted and surfaced; unmapped stages are skipped without crashing; a lane failure degrades to the other lane; total failure falls back to seed **and says so**; quiet time measures the last touch, not creation.

Correctness under SSR: no hydration warnings — verify `rnd` is quantized and `polar` rounds to 2dp; no `Math.random` or `Date` inside render; identical first paint server and client.

## 14. The failure mode to watch for

Most defects in a screen like this are not crashes. They are figures that render cleanly and state something untrue: a stage count that looks plausible but answers a different question than its label implies; a quiet-time reading that measures record age instead of silence; a conversion rate computed against the wrong denominator; a rim total that no longer sums to the client count after a filter is applied.

A type checker cannot see any of these, and a test written from the same misunderstanding as the code will confirm the bug. The only reliable check is to render each screen and interrogate every number on it: *if someone asked me to defend this figure, could I derive it out loud from the data?* Where the answer is no, the figure is wrong even when the code is clean.

# PROMPT ENDS

---

## Verification note

Every constant in this document was read from the reference implementation's source rather than recalled, and every derived figure was verified against the running application at `/funnel` and `/funnel?layout=radial`.

**Source constants:** 112 mechanical checks, all passing. Each of the 53 quoted literals — timing constants, geometry, easing coefficients, colour tokens, pagination limits, scoring thresholds, CSS rules — was matched both against the reference source and against this document, so a value cannot be right in one place and wrong in the other. The derived values were recomputed independently: `hubX` from `100 + i * (1100 - 200) / 4` giving 100/325/550/775/1000, and `CY` from `460 / 2 - 14` giving 216.

**Live rendering:** confirmed against the running screen. The Flow canvas reports `viewBox="0 0 1100 460"` with hub discs at exactly those five x-positions and the conversion hub at r=34. The Radial canvas reports `viewBox="0 0 1100 680"` with four drawn rings at 288/228/170/114 and four stage labels, the fifth ring being the core disc.

**Live figures:** hub readouts 13, 13 · 100%, 11 · 84.6%, 10 · 90.9%, 7 · 70%; stage chips 0/2/1/3/7 summing to 13; rim counts 10/1/0/2/0/0 summing to 13 with converted 5/1/0/1/0/0 summing to 7, matching both the core count and the header badge. Both attention rails were confirmed in their asymmetric sort orders — push showing 74% at 2 days ahead of 84% at 3 days, save showing 25% at 71 days ahead of 15% at 22 days, with every save-queue entry past the 21-day fade threshold. These are observed output, not illustrations.

Two of the verification script's own assertions were wrong on first run and had to be corrected rather than the document: hub labels and their counts are separate `<text>` nodes, so a combined regex over page text never matches, and the header badge renders uppercase through CSS. Both produced twelve false failures against a document that was already correct — a reminder that a check written from the same assumption as the thing it checks will agree with itself.

One discrepancy is worth recording. The reference's own source comments describe "seven acquisition segments" in three separate places, while the `ACQUISITIONS` array defines six and the live rim renders six. The code is correct and the prose is stale; X and LinkedIn share a single wedge. This specification follows the code.
