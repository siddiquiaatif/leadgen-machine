# Stitch version — Leadline dashboard redesign

## Why the original prompt does not fit Stitch

The prompt in `dashboard-redesign-prompt.md` was written for a coding agent with
repo access. Roughly 60% of it is meaningless to Stitch:

| Original instruction | Stitch |
|---|---|
| "No new tRPC procedures, no migrations" | No concept of a backend |
| "useMemo over leads.list, stable query refs" | Writes no React logic |
| "Extract panels into components/dashboard/*.tsx" | No file system |
| "Add vitest coverage for derivation helpers" | Cannot test |
| "Take screenshots, run tests, save checkpoint" | No tooling |
| Nine dense rows in one prompt | Google's own guide says **one screen, one or two changes per prompt** |

Per Google's official prompt guide, Stitch wants: a short scene-setting prompt,
adjectives for the vibe, then **incremental, targeted refinements** — not a spec.

Also important: Stitch invents placeholder numbers. Since this dashboard's whole
point is honest figures, **give it your real values** so the mockup reads true.

## How to actually use Stitch here

Send prompt 1, then iterate with 2–10 one at a time. Do not paste them together.

### Prompt 1 — establish the screen and vibe

```
A dense, data-heavy dashboard for a B2B lead generation tool called Leadline,
used by one salesperson to find and verify company leads.

Brutalist-industrial aesthetic: pure white background, near-black text, one
strong red accent (#E5342A) used sparingly for emphasis and alerts. Square
corners everywhere, zero border radius. Hairline 1px grey borders instead of
drop shadows. Condensed uppercase sans-serif headings with wide letter-spacing,
each preceded by a small solid red square bullet. Monospaced font for all
numbers, dates and labels. Left sidebar navigation, fixed, with: Dashboard,
Products, Leads, Registry Lookup, Imports, Pipeline, Inbox, Templates,
Analytics, Activity. Sidebar has the user's name and email pinned at the bottom.

Desktop layout, information-dense, no decorative imagery, no illustrations,
no gradients.
```

### Prompt 2 — the attention band (the most valuable addition)

```
At the top of the dashboard, below the page title, add a full-width row of four
alert cards under the heading "NEEDS ATTENTION TODAY". Each card has a large
monospaced number, a short description, and a thin red left border. The cards
read: "3 replies awaiting response", "21 hot leads with no outreach sent",
"110 leads have no email address", "7 addresses risky or suppressed".
```

### Prompt 3 — funnel

```
Below that, add a section titled "PIPELINE FUNNEL" taking two thirds of the
width. Show a horizontal funnel with six descending stages: New 25,
Researched 42, Outreach Sent 0, Follow-Up 1, Meeting Booked 0, Closed 0.
Between each stage show the drop-off percentage in small grey monospaced text.
Above the funnel show one large headline figure: "0% new to meeting booked".
```

### Prompt 4 — score split beside the funnel

```
To the right of the funnel, in the remaining third, add a section titled
"SCORE SPLIT" with four stacked boxes: Hot 21 in red, Warm 16, Cold 5,
Unscored 26. Below them add a small horizontal histogram of lead scores from
0 to 100 in ten buckets.
```

### Prompt 5 — contactability (your real bottleneck)

```
Add a full-width section titled "CONTACTABILITY". On the left, three large
segments with counts and percentages: "Emailable 19", "Phone only 48",
"No contact route 62". On the right, a three-step enrichment funnel showing
Researched 98, Contact enriched 34, Verified extract 12, each with a small
"failed" count underneath in red.
```

### Prompt 6 — send readiness

```
Add a section titled "SEND READINESS" with four monospaced figures across:
Confirmed deliverable 0, Assessed only 7, Confirmed invalid 0, Suppressed 0.
Above them, one sentence in bold: "0 of 7 assessed addresses are proven
deliverable". Below, a short list of suppressed email addresses with a reason
column.
```

### Prompt 7 — registry health and licence

```
Add two side-by-side panels. Left panel titled "REGISTER HEALTH": a list of six
rows, each with a small status dot, a country name, and the register name in
grey monospace — United Kingdom / Companies House (live), Norway /
Brønnøysundregistrene (live), Finland / PRH (live), Czech Republic / ARES
(live), India / MCA data.gov.in (degraded, amber dot), France / Sirene
(untested, grey dot). Right panel titled "COVERAGE AND LICENCE": two large
figures side by side, "7,200,000 searchable" and "5,400,000 marketable", with
the second emphasised, and below a small list of non-marketable jurisdictions
with the legal basis in grey text.
```

### Prompt 8 — source mix and geography

```
Add a section titled "SOURCE MIX" with a single horizontal stacked bar split
into four labelled segments: Google Places 53, CSV import 33, AI suggested 29,
Manual 14. Beside it, two compact ranked lists titled "TOP INDUSTRIES" and
"TOP LOCATIONS", each with six rows of a label and a right-aligned count.
```

### Prompt 9 — momentum and activity

```
Add two panels side by side. Left titled "MOMENTUM": a small vertical bar chart
of leads added per day over 14 days, with the total "129 leads added" above it,
and below it a line reading "38 leads going stale". Right titled "RECENT
ACTIVITY": a list of eight rows grouped under date subheadings, each row with a
small icon, a monospaced timestamp, and a one-line description.
```

### Prompt 10 — mobile

```
Show the mobile version of this dashboard. Single column, sidebar collapsed to
a hamburger menu, and the "Needs attention today" cards stacked first at the
top.
```

## The honest limitation

Stitch gives you a **visual mockup**, not a working dashboard. Its exported code
is standalone HTML/Tailwind that will not drop into this project — it does not
know tRPC, shadcn/ui, your `index.css` tokens, or `DashboardLayout`. Community
reports also note the Figma export is imperfect (nested divs, spacing drift).

So the sensible workflow is:

1. Use Stitch to explore **layout and visual direction** quickly.
2. Screenshot the version you like.
3. Send me that screenshot and say "build this against the existing data" — I
   implement it properly with real queries, keeping the original prompt's
   constraints.

If you would rather skip the detour, the original prompt already produces a
working dashboard directly. Stitch is worth it only if you want to compare
several visual directions before committing.
