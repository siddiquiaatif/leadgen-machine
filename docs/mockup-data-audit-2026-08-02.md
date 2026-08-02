# Stitch mockup → real data audit (02 Aug 2026)

Verdict: **the layout is 100% reproducible. The numbers in it are ~70% invented.**

Visual system is fully buildable — square corners, hairline borders, red #E5342A
accent, mono numerals, sidebar, funnel clip-paths, footer. All CSS, no data
dependency. Two font swaps needed (mockup uses Bebas Neue + Archivo Narrow +
JetBrains Mono; project uses Archivo + IBM Plex Mono) — either is fine, but pick
one, because mixing gives you two type systems.

## Panel-by-panel

| # | Panel | Layout | Data | Note |
|---|---|---|---|---|
| 1 | Needs Attention | ✅ | ⚠️ relabel | All 4 labels unsupported as written |
| 2 | Pipeline Funnel | ✅ | ✅ | Values wrong, shape right |
| 3 | Score Split | ✅ | ✅ | Values wrong |
| 4 | Contactability | ✅ | ✅ | Values wrong |
| 5 | Enrichment Funnel | ✅ | ✅ | Values very wrong |
| 6 | Send Readiness | ✅ | ❌ metrics | Active/Paused/Health don't exist |
| 7 | Suppression List | ✅ | ❌ | Shows CSV *files*; we store addresses |
| 8 | Register Health | ✅ | ⚠️ | Registers named are not ours |
| 9 | Coverage 7.2M/5.4M | ✅ | ⚠️ | Mislabelled "License Utilization" |
| 10 | Source Mix | ✅ | ✅ | Legend labels wrong |
| 11 | Top Industries % | ✅ | ⚠️ | Have counts; % needs deriving |
| 12 | Top Locations | ✅ | ⚠️ | Continents invented; we store cities |
| 13 | Momentum 7-bar | ✅ | ✅ | Mon–Sun labels are fake |
| 14 | Recent Activity | ✅ | ✅ | Fake orgs/users; real feed exists |
| 15 | Footer latency/uptime | ✅ | ❌ | No monitoring exists |
| 16 | Quick search header | ✅ | ❌ | No global search procedure |

## Real values (live DB, this moment)

- leads 129 · new 30 · researched 96 · sent 0 · follow-up 2 · meeting 1 · closed 0
- hot 64 · warm 28 · cold 6 · unscored 31
- emailable 20 · phone-only 50 · no route 59
- researched 98 · enriched 17 · verified 2
- places 53 · csv 33 · web_search 29 · manual 14
- deliverability rows 10 · replies 0 · activities 232 · imports 1
- 16 distinct industries · 44 distinct locations

## The five real problems

1. **Send Readiness is the wrong panel.** Mockup shows Active 412 / Paused 08 /
   Opt-Out 114 / Health 89% — campaign-management metrics this app has no concept
   of. Replace with our four: confirmedDeliverable, assessedOnly,
   confirmedInvalid, suppressed. Keep the frame exactly.
2. **Suppression list shows files, we have addresses.** `competitor_block_list.csv
   2.4k` implies uploaded block lists. `deliverability.suppressed` returns
   individual addresses + reason. Same visual rows, different content.
3. **Attention cards need relabelling.** "Unopened Sequence" needs open-tracking
   we don't aggregate; "DNC Flag Requests" isn't a request queue; "Data Decay
   Warning" needs a staleness rule. Replace with the four derivable triggers.
4. **Locations are continents; we store cities.** 44 distinct city strings, no
   continent mapping. Either show cities or add a country→region map.
5. **Footer + quick search are pure decoration.** No latency/uptime monitoring, no
   global search procedure. Drop, or wire search to leads-only filtering.

## Recommendation

Build it as "pixel-faithful to the layout, honest in the data" — every frame,
border, clip-path and grid preserved; contents swapped to real queries; panels
with no backing either relabelled or dropped rather than hardcoded.

The one thing not to do is keep 412 / 89% / 2.4k as literals. A dashboard whose
entire selling point is verified data cannot ship with invented figures.
