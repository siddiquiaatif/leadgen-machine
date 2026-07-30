# Product insert failure (RydLoad) — diagnosis

User screenshot (live site, 2026-07-30): "Failed query: insert into `products` ..." with params:
- name=RydLoad, long description, long valueProposition
- icpIndustry = "Logistics, Transportation, E-commerce fulfillment, Retail (last-mile delivery), Manufacturing (raw material/finished goods movement), Construction (material transport)" → ~160+ chars, near/over? Actually count: this is ~170 chars — under 255. BUT:
- icpCompanySize = "1–50 employees (small businesses, local transporters, fleet owners, individual merchants who need regular goods movement)" → ~120+ chars vs varchar(100) → OVERFLOW (data too long)
- icpGeography = "Tier-2 and Tier-3 cities in India (currently operational in Karnataka — Hubli-Dharwad region), with expansion targets across Maharashtra, Goa, and other Indian states" → ~165 chars, under 255 but close.

DB (information_schema): icpCompanySize varchar(100), icpIndustry varchar(255), icpGeography varchar(255).
icpCompanySize value is >100 chars → MySQL strict mode "Data too long for column 'icpCompanySize'" → insert fails.

Fix plan:
1. Widen columns: icpIndustry → text, icpCompanySize → varchar(500) or text, icpGeography → varchar(500) or text. Use text for all three for safety.
2. Update drizzle/schema.ts + generate migration + apply via webdev_execute_sql (ALTER TABLE).
3. Also guard: no maxLength on the form; zod input has no max either (check). Server should accept long values once columns are text.
4. NOTE: production DB is same TiDB database (dev/prod share DATABASE_URL) — applying ALTER here fixes live too. Verify.
