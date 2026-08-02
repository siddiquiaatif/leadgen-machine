# Is holding OpenCorporates-scale data actually difficult?

Analysis for Leadline, 02 Aug 2026. Short answer: **the storage is easy and cheap.
The acquisition, the refresh, and the licensing are the hard parts — and they are
hard in ways money and better code do not fully solve.**

## Storage is genuinely not the obstacle

220 million companies plus 300 million officers, normalised, with indexes:

| Component | Size |
|---|---|
| Company rows (~900 bytes each) | 184 GB |
| Officer rows (~300 bytes each) | 84 GB |
| Secondary indexes (~45%) | 121 GB |
| **Total** | **~389 GB (0.38 TB)** |

At managed-database rates that is **$39–97/month** in storage. A single ordinary
database server holds it. Initial bulk load at 5,000 rows/sec finishes in about
**29 hours**. None of this is exotic — people run larger tables routinely.

So if someone says "220 million rows is too much data", that is wrong. It is a
third of a terabyte.

## What is actually difficult

**1. Acquisition — 140 different problems, not one.**
This is the real wall. There is no single feed. Each jurisdiction is its own
project: a different format, language, identifier scheme, update cadence, and
legal gate. Our own research already proves the shape of it — of 19 registers
studied, only 6 permit live keyless name search. The rest split into 6 bulk-only,
4 demanding credentials, 1 with no machine access at all. Multiply that friction
by 140 and you have a permanent engineering department, not a feature.

**2. Refresh — the data rots continuously.**
Companies incorporate, dissolve, change address, and swap directors every day. At
a conservative 2% monthly change rate, that is **4.4 million records per month**
needing re-fetch and upsert, forever. Miss it and you are shipping a stale
snapshot — precisely the weakness our Indian records already carry, where the MCA
dataset is dated 2021-03-31. Freshness, not volume, is what makes register data
worth trusting.

**3. Entity resolution.** "Škoda Auto a.s." appearing in five registers is one
company or five records depending on matching quality. Cross-jurisdiction
deduplication and corporate-group linkage is a research problem in itself, and
getting it wrong is worse than not having the data.

**4. Licensing.** Several registers permit lookup but forbid wholesale
redistribution. OpenCorporates' own bulk data is licensed commercially. Bulk-holding
and reselling other registers' data can put you on the wrong side of terms we
currently comply with cleanly.

**5. Runtime.** This app deploys to a serverless container: 1 vCPU, 512 MiB RAM,
180-second request ceiling, scales to zero. Bulk ETL cannot run there at all. It
would need a persistent machine with real disk — a different hosting tier and a
standing monthly cost.

## The realistic middle path

You do not need 140 jurisdictions. Bulk-loading the seven registers that actually
matter for an India/Europe B2B motion looks like this:

| Register | Companies | Officers | Size | Load time |
|---|---|---|---|---|
| UK — Companies House | 5.4 M | 12 M | 11.4 GB | 1.0 h |
| Czechia — ARES | 3.0 M | — | 3.6 GB | 0.2 h |
| India — MCA | 2.6 M | — | 3.2 GB | 0.1 h |
| Sweden — Bolagsverket | 1.6 M | 2.5 M | 3.0 GB | 0.2 h |
| Norway — Brønnøysund | 1.1 M | 2.0 M | 2.1 GB | 0.2 h |
| Denmark — CVR | 0.8 M | 1.5 M | 1.6 GB | 0.1 h |
| Estonia | 0.3 M | 0.5 M | 0.6 GB | 0.0 h |
| **Total** | **14.8 M** | **18.5 M** | **25.5 GB** | **~2 h** |

That is **6.7% of OpenCorporates' company count** and probably **90%+ of what any
one seller in these markets will ever query** — at 25 GB, loadable in an afternoon,
on infrastructure costing single-digit dollars a month in storage.

Note what it does *not* fix: India and Czechia still contribute no officers,
because their registers publish none. Bulk loading cannot manufacture data the
source does not contain.

## Recommendation

Do not pursue parity. It is not a volume problem we would be solving, it is a
140-way acquisition-and-freshness problem, and the current architecture is
deliberately the opposite bet: fetch on demand, cache what was asked, cite the
source and its as-of date, refuse to guess.

If lookup latency or coverage gaps become a real complaint, the proportionate step
is bulk-loading **one** register — UK Companies House is the best candidate, since
it publishes officers, offers a clean monthly bulk product, and permits reuse. That
is a contained, measurable project. Chasing 220 million is not.
