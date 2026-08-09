# Registry identity cache: officers cached as zero (09 Aug 2026)

## Measured facts

Tofler answers every CIN tested, reliably and fast (direct adapter probe):

| CIN | Company | Officers | Time |
|---|---|---|---|
| L93030DL2010PLC198141 | Eternal (Zomato) | 9 | 2486ms |
| L85110KA1981PLC013115 | Infosys | 9 | 980ms |
| L17110MH1973PLC019786 | Reliance Industries | 14 | 1121ms |
| U74999MH2017PLC291558 | Nykaa | 6 | 1032ms |

So the adapter is NOT the fault.

## The defect

Cached identity rows, read back via `getCachedIdentity`:

| Search name | Cached CIN | Cached officers |
|---|---|---|
| Infosys Limited | L85110KA1981PLC013115 | **0** |
| Reliance Industries Limited | L17110MH1973PLC019786 | **0** |
| Zomato Limited | L93030DL2010PLC198141 | 9 |
| Tata Consultancy Services Limited | L22210MH1995PLC084781 | 8 |

A resolution whose officer fetch happened to fail (or return empty) was written to
the cache anyway, WITH the empty officer list. Because the cache TTL is 30 days, that
empty list is then served for 30 days — so one transient Tofler miss becomes a
month of "no named person found" for that company, even though a direct probe
returns 9 officers a second later.

This is the same class of error as the original bug: caching an ABSENCE that was
actually a transport failure. The cache must only store an identity whose officer
leg genuinely completed, and a CIN-bearing Indian entity with zero officers should
be treated as incomplete rather than as a fact.

## Fix

Do not cache an identity when a CIN is present but the officer fetch returned
nothing — that combination is a signature of a failed second hop, not of a company
with no directors. Every Indian company on the register has at least one director.
