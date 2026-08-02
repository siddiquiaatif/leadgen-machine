# Leadline — data inventory as at 02 Aug 2026

Counted directly from the production database. Physical database size: **0.04 MB**.
All lead data belongs to a single account (user 1); first lead created 2026-07-25,
most recent 2026-08-01.

## Table row counts

| Table | Rows | What it holds |
|---|---|---|
| leads | 129 | The prospect records themselves |
| activities | 230 | Audit trail of every action taken on a lead |
| company_officers | 97 | Directors/officers pulled from registers |
| company_entities | 24 | Cached verified company records from registers |
| users | 3 | Accounts (only user 1 has data) |
| outreach_messages | 12 | Generated email/LinkedIn/SMS copy |
| sequence_steps | 9 | Day 1 / Day 3 / Day 7 follow-up steps |
| email_deliverability | 7 | Per-address deliverability evidence |
| products | 2 | Products/ICPs configured |
| import_jobs | 1 | Bulk file imports |
| replies | 0 | No captured replies yet |
| email_templates | 0 | No custom overrides (built-in defaults in use) |
| bulk_jobs | 0 | — |
| app_settings | 0 | — |

## Leads by source and data completeness

| Source | Leads | Has email | Has phone | Has contact name | Scored | Researched | Enriched |
|---|---|---|---|---|---|---|---|
| places (Google Places, verified) | 53 | 0 | 50 | 0 | 48 | 48 | 0 |
| csv_import | 33 | 4 | 2 | 3 | 22 | 22 | 2 |
| web_search (AI suggestions) | 29 | 1 | 1 | 1 | 25 | 25 | 1 |
| manual | 14 | 14 | 14 | 14 | 3 | 3 | 13 |
| **Total** | **129** | **19** | **67** | **18** | **98** | **98** | **16** |

## Pipeline and scoring

- Stage: researched 96, new 30, follow_up 2, meeting_booked 1
- Score: hot 64, warm 28, cold 6, unscored 31

## Registry cache (verified company records)

| Jurisdiction | Cached companies |
|---|---|
| IN (India, MCA) | 11 |
| CZ (Czechia, ARES) | 5 |
| NO (Norway, Brønnøysund) | 5 |
| GB (UK, Companies House) | 2 |
| FI (Finland, PRH) | 1 |

97 officer records across 5 of those companies (67 marked current). Officers only
come from registers that publish director names — India's MCA company master data
does not, which is why the 11 Indian records carry none.

## Deliverability evidence

All 7 assessed addresses graded **risky**; none graded safe, and no send-proof
evidence exists yet because no live campaign has run from this data.
