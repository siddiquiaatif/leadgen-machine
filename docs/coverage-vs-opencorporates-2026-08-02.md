# Our coverage vs OpenCorporates — honest comparison, 02 Aug 2026

## The blunt answer

| | OpenCorporates | Leadline (this app) |
|---|---|---|
| Companies held | ~220–230 million (their own figures; 200m+ commonly cited) | **24** |
| Officers held | ~276–310 million | **97** |
| Jurisdictions with data | 140+ (registers list claims 145+) | **5** |
| Jurisdictions we could query live | — | **6 wired** (IN, GB, FR, NO, FI, CZ) |
| Model | Bulk-harvested warehouse, continuously crawled | On-demand lookup, cached only when asked |

We are not remotely comparable in volume, and it is worth being clear why:
they are a **warehouse**, we are a **lookup**. OpenCorporates has spent fifteen
years bulk-ingesting entire registers. This app queries a register at the moment
you ask about one company, then caches that single answer. Our 24 rows are 24
companies someone actually looked up — not a coverage ceiling.

## What we hold today

| Jurisdiction | Register | Companies | Officers |
|---|---|---|---|
| IN — India | MCA via data.gov.in | 11 | 0 |
| CZ — Czech Republic | ARES | 5 | 0 |
| NO — Norway | Brønnøysundregistrene | 5 | 44 |
| GB — United Kingdom | Companies House | 2 | 53 |
| FI — Finland | PRH | 1 | 0 |
| **Total** | | **24** | **97** |

## Country coverage we can reach, in three honest tiers

19 jurisdictions are researched and documented in `provenance.ts`. They are not
equal — access mode is what matters:

| Access mode | Count | Jurisdictions | Meaning |
|---|---|---|---|
| `live_name_search` | 6 | FR, CZ, GB, IN, NO, FI | Search by company name, keyless, verified working. **These are the real capability.** |
| `live_number_only` | 2 | BR, CA | Works, but only if you already know the CNPJ / corporation number |
| `bulk_only` | 6 | NL, DK, SG, SE, LV, EE | Data is open but only as full-register downloads — warehouse work, not a live call |
| `credentials_required` | 4 | AU, JP, BE, NZ | Register exists but demands registration/API keys we do not hold |
| `blocked` | 1 | ES | No machine-readable public access |

So the truthful statement of reach is: **6 countries searchable by name, 8 reachable
live in some form, 19 researched, 5 with data actually cached.** Of the 6 live-search
registers, only GB, FR and NO publish officer names at all — IN, CZ and FI structurally
do not, which is why 19 of our 24 companies have zero officers.

## Should we chase 200 million?

No, and not because it is hard. Three reasons:

1. **Cost and infrastructure.** Bulk register ingestion is terabyte-scale ETL with
   per-jurisdiction parsers and refresh cycles. This app runs on a serverless
   container with 512 MiB RAM and a 180-second request ceiling.
2. **It does not serve the use case.** You do not need 220 million companies. You
   need the 50–500 in your ICP, verified, with a named decision-maker and a
   contactable address. Volume is OpenCorporates' product; precision is ours.
3. **Licensing.** OpenCorporates' bulk data is licensed, not free to redistribute.
   Our per-register GODL-India / Companies House / Brønnøysund terms permit the
   on-demand use we make of them.

## The gap that actually matters

Not company count — **officer coverage**. 90 of our 97 officers are usable
decision-makers, but they come from just 5 companies. If named decision-makers are
the goal, the productive move is adding registers that publish officers (Denmark,
Sweden, Estonia, New Zealand all do) rather than inflating company rows.
