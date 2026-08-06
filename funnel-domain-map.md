# Funnel Screen — LeadLine Domain Mapping

## Extraction Pipeline Stages (5 hubs)
The Flow/Radial canvas shows leads moving through the EXTRACTION pipeline, not the sales pipeline.

| Hub index | Hub label | Condition on lead row |
|---|---|---|
| 0 | Imported | Lead exists (researchStatus=pending) |
| 1 | Researched | researchStatus=done |
| 2 | Contacts Found | enrichmentStatus=done |
| 3 | Verified | verifiedExtractStatus=done |
| 4 | Hot Lead | verifiedExtractStatus=done AND scoreLabel=hot |

Stage mapping for funnelSpaceModel:
- Hub 0 (Imported): researchStatus=pending or researching
- Hub 1 (Researched): researchStatus=done, enrichmentStatus=none or enriching
- Hub 2 (Contacts Found): enrichmentStatus=done, verifiedExtractStatus=none or extracting
- Hub 3 (Verified): verifiedExtractStatus=done, scoreLabel != hot
- Hub 4 (Hot): verifiedExtractStatus=done AND scoreLabel=hot

## Acquisition Segments (6 wedges for Radial)
| Segment | Source |
|---|---|
| 0 | places (Google Verified) |
| 1 | web_search (AI Discovery) |
| 2 | csv_import (CSV Import) |
| 3 | manual (Manual) |
| 4 | Inferred from sourceDetail (e.g. IndiaMart, JustDial) |
| 5 | Unknown / Direct |

## Relationship mapping
- scoreLabel=hot → relationship='hot'
- scoreLabel=warm → relationship='warm'  
- scoreLabel=cold → relationship='cold'
- scoreLabel=null → relationship='cold'

## Likelihood mapping
- scoreValue (0-100) → likelihood directly
- null → 20 (floor)

## Decay model
- STALL_DAYS = 7 (quiet longer → node runs red)
- DECAY_DAYS = 90 (quiet longer → leaves canvas)
- DECAY_FADE_START = 21

## Key spec constants
- Canvas Flow: W=1100, H=460, CY=216, HUB_X0=100, HUB_GAP=225
- Hub radii: 24px (hubs 0-3), 34px (hub 4 = Hot)
- Canvas Radial: W=1100, H=680, CX=550, CY=340
- RING = [288, 228, 170, 114, 48]
- ENTER_DELAY=500, HOP_MS=950, DWELL_MS=420, PULSES=9
- GOLDEN=2.399963
- ATTENTION_CAP=4, PUSH_LIKELIHOOD=70
- Node radius: 2.5 + (likelihood/100)*3 → range 2.5-5.5px

## CSS tokens already defined
--funnel-s0 through --funnel-s6 (dark+light)
--funnel-hot, --funnel-warm, --funnel-cold
--ok, --err, --warn, --accent-t, --surface-2, --surface-3, --border-t, --text-2, --text-3, --bg

## Live polling strategy
- Funnel page polls listActive (bulk jobs) every 3s when jobs running
- Also polls listLeads every 5s to get updated per-lead statuses
- When bulk job is running: show "Live · extracting N/M" in header
- When no active job: show "as of [last verifiedExtractAt]"

## tRPC procedure needed: leadgen.funnel.journeys
Input: { productId?: number }
Returns: {
  journeys: FunnelJourney[],
  activeJob: { id, kind, processed, total, status, label } | null,
  lastRunAt: Date | null,
  excludedCount: number
}

## Touch synthesis rule (critical for decay honesty)
Each lead synthesizes touches based on which stages it has passed:
- Touch 0 at createdAt: stage=imported
- Touch 1 at researchStartedAt or updatedAt: stage=researched (if researchStatus=done)
- Touch 2 at enrichmentStartedAt or updatedAt: stage=contacts_found (if enrichmentStatus=done)
- Touch 3 at verifiedExtractAt or updatedAt: stage=verified (if verifiedExtractStatus=done)
Last touch date = most recent stage entry date → drives decay honestly
