# `pnpm db:push` cannot be used on this database as-is

## Symptom
`pnpm db:push` (= `drizzle-kit generate && drizzle-kit migrate`) fails with:

```
ER_TABLE_EXISTS_ERROR 1050: Table 'mwv8hWrsnXDEZpkMutNZBc.email_templates' already exists
```

It is not the new migration that fails. Drizzle is replaying migration `0009`
(or thereabouts) from the beginning of the journal, and dies on the first
`CREATE TABLE` whose table is already there.

## Cause
The journal and the database disagree about how much has been applied:

| Source of truth | Count |
|---|---|
| `drizzle/meta/_journal.json` entries | 14 (`0000`–`0013`) |
| `__drizzle_migrations` rows in the live DB | 1 |

Only one migration was ever *recorded* as applied, while all fourteen were in
fact applied — most of them out of band via `webdev_execute_sql`, which changes
the schema without writing a tracking row. So `drizzle-kit migrate` believes
almost everything is outstanding and re-runs it.

## Consequence for schema work
`drizzle-kit generate` is still correct and still useful — it diffs
`drizzle/schema.ts` against the migration history and writes an accurate `.sql`.
Only the `migrate` half is unusable. The working procedure is therefore:

1. Edit `drizzle/schema.ts`.
2. Run `pnpm drizzle-kit generate` — this writes e.g. `drizzle/0013_bizarre_ego.sql`.
   (`pnpm db:push` also gets this far before failing, so its generated file is
   fine to use.)
3. Read that `.sql` and apply its statements with `webdev_execute_sql`.
4. Verify against `INFORMATION_SCHEMA.COLUMNS` rather than trusting the exit code.

## Worked example — `0013`, the stale-job start columns
Generated:

```sql
ALTER TABLE `leads` ADD `researchStartedAt` timestamp;
ALTER TABLE `leads` ADD `enrichmentStartedAt` timestamp;
ALTER TABLE `leads` ADD `verifiedExtractStartedAt` timestamp;
```

Applied by hand, then confirmed present:

```sql
SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_NAME='leads' AND COLUMN_NAME LIKE '%StartedAt';
-- researchStartedAt, enrichmentStartedAt, verifiedExtractStartedAt
```

## Why this is not repaired here
Backfilling `__drizzle_migrations` with the thirteen missing hashes would restore
`db:push`, but it asserts "these exact files were applied" for migrations that
were in practice applied by hand and may have drifted from their `.sql` text. A
wrong row there is worse than no row: it would let a later `migrate` skip a
statement the database never actually received. Reconciling it needs a
column-by-column audit of all fourteen migrations against the live schema, which
is its own task and should not be smuggled into a bug fix.

Until then: generate, apply by hand, verify.
