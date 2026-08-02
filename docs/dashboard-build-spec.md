# Dashboard rebuild spec (mockup → real data)

Mockup saved at: docs/mockups/dashboard-stitch-mockup.html (627 lines)

## Design tokens from mockup
- bg page #f9f9f9 · card #ffffff (surface-container-lowest) · border #c4c7c7
- surface-container #eeeeee · high #e8e8e8 · highest #e2e2e2 · low #f3f3f4
- primary (ink) #1a1c1c · on-surface-variant #454747 · secondary/accent RED #E5342A
- radius 0 everywhere · gutter 1px (grid gap trick: gap-px + bg-outline-variant)
- fonts mockup: Bebas Neue (headline), Archivo Narrow (body), JetBrains Mono (labels)
  → DECISION: keep project fonts Archivo + IBM Plex Mono; map headline→swiss-heading
- .brutalist-border = 1px solid #c4c7c7
- .red-accent-border = border-left: 4px solid #E5342A
- .funnel-clip = polygon(0 0, 90% 0, 100% 50%, 90% 100%, 0 100%, 10% 50%)
- .funnel-first = polygon(0 0, 90% 0, 100% 50%, 90% 100%, 0 100%)
- .funnel-last = polygon(10% 50%, 0 0, 100% 0, 100% 100%, 0 100%)
- custom-scrollbar: 4px, thumb #1a1c1c, track #f1f1f1

## Layout order (main, p-6 space-y-6)
1. Needs Attention Today — grid 1/md:4, each cell red-accent-border, 42px black number
2. grid lg:3 → Pipeline Funnel (lg:col-span-2, h-240, 6 clip segments + conversion row)
   + Score Split (h-240, 2x2 grid: Hot=red bg, Warm, Cold, Unscored)
3. Contactability & Enrichment — grid lg:2, left=Route Distribution (3 bars),
   right=Enrichment Funnel (3 rows h-10, opacity .2/.5/solid red)
4. grid lg:2 → Send Readiness (4-col stat strip + suppression list)
   + System Matrix (grid 2: Register Health dots / Coverage numbers)
5. Source & Sector Mix — grid lg:3: Source Mix (h-32 stacked horizontal bar + legend),
   Top Industries (ranked 01-04 with % chip), Top Locations (ranked w/ counts)
6. grid lg:2 → Momentum (h-280, 7 vertical bars + day labels)
   + Recent Activity (h-280, scrollable, time + uppercase title + detail)
7. Footer — border-t, left status items, right build tag

## REAL VALUES (live DB 02 Aug 2026)
leads=129 | new=30 researched=96 sent=0 followup=2 meeting=1 closed=0
scores: hot=64 warm=28 cold=6 unscored=31
contact: email=20 phoneonly=50 none=59
funnel: researchStatus done=98 enrichmentStatus done=17 verifiedExtractStatus done=2
sources: places=53 csv_import=33 web_search=29 manual=14
deliverability rows=10 | replies=0 | activities=232 | imports=1
16 distinct industries · 44 distinct locations

## Procedure map (all EXISTING, no new backend)
- trpc.leadgen.analytics.overview {totalLeads, scoreDist{hot,warm,cold,unscored}, stageDist, outreachSent, replies, meetingsBooked}
- trpc.leadgen.analytics.activities → listActivities(userId, 30)
- trpc.leadgen.leads.list → full lead rows (derive contactability, sources, industries, locations, momentum, staleness)
- trpc.leadgen.inbox.openCount → {count}
- trpc.leadgen.inbox.sentimentCounts → {all,positive,neutral,negative,objection}
- trpc.deliverability.stats → {confirmedDeliverable, confirmedInvalid, suppressed, assessedOnly}
- trpc.deliverability.suppressed → EmailDeliverability[] (email + reason + sendEvidenceAt)
- trpc.registry.availability → [{jurisdiction,label,sourceRegister,available,reason}]
- trpc.registry.provenance → {registries[], marketable[], nonMarketable[], totalEntityCount, marketableEntityCount}
- trpc.leadgen.imports.history / trpc.leadgen.bulkActions.list → job lists

## Panel substitutions (mockup metric → real metric)
1. Needs Attention: Lapsed High Intent→hot leads w/ no outreach; Unopened Sequence→open replies awaiting;
   DNC Flag Requests→suppressed addresses; Data Decay Warning→leads not updated in 14d
2. Send Readiness 4 stats: Active/Paused/Opt-Out/Health → Deliverable/Assessed/Invalid/Suppressed
3. Suppression list: CSV filenames → real suppressed email addresses + reason
4. Register Health: fake register names → registry.availability real 6 adapters w/ available flag
5. Coverage: 7.2M/5.4M → provenance totalEntityCount / marketableEntityCount w/ correct labels
6. Source Mix legend: DB/IN/SCR/OT → Places/CSV/Web Search/Manual
7. Top Locations: continents → real city strings from leads.location
8. Momentum: Mon–Sun fake → last 7 days real createdAt counts w/ real weekday labels
9. Footer latency/uptime → DROP, replace w/ honest data-freshness line
10. Quick search → wire to /leads navigation (or drop); no global search procedure exists

## Responsive requirement (user request)
- Must work on mobile: app bar + hamburger drawer nav (DashboardLayout already has
  useIsMobile + SidebarTrigger at h-14; needs restyling to brutalist + app title +
  inbox badge). Grids collapse 1-col, funnel becomes vertical stack on mobile.
