# How a company search is handled today

Traced from live code, 02 Aug 2026.
Entry point: `client/src/pages/CompanyLookupPage.tsx` → `trpc.registry.lookup`
→ `server/registryRouter.ts` → `server/registry/lookup.ts::lookupCompany()`.

## The pipeline, in order

**1. Decide the country — never guess it.**
`inferJurisdiction()` is tried against the region hint first, then the company name.
If neither establishes a country, the lookup stops and returns
`jurisdiction_unknown`, listing the registers you may pick from. The reason is
stated in code: guessing "risks searching the wrong national register". The list of
choices is derived from the adapter table, so the copy cannot drift as registers
are added.

**2. Check the register is actually reachable.**
`adapter.isAvailable()` gates the call. If the register is down or unconfigured,
the outcome is `unavailable` with the specific reason — never an empty result that
could read as "this company does not exist".

**3. Cache first, with a per-register TTL.**
`findCachedEntitiesByName()` looks for a normalised-name hit. Freshness is judged
per jurisdiction by `cacheTtlDays()` — deliberately different, because live
registers go stale quickly whereas India's MCA snapshot does not change at all.
A cached answer is only returned if it resolves to a confident match; otherwise the
code falls through to a live call. `refresh: true` skips the cache entirely.

**4. Call the national register live.**
`adapter.search(name, { region, limit: 10 })` against one of six adapters:
India (MCA), UK (Companies House), France (Sirene), Norway (Brønnøysund),
Finland (PRH), Czechia (ARES). Any thrown error becomes `unavailable` with the
error message surfaced — not a silent no-match.

**5. Score every candidate, 0–100.**

| Signal | Effect |
|---|---|
| Name token overlap | up to +70 |
| Exact legal name (ignoring legal-form suffix) | +12 |
| Registered location agrees with your hint | +12 |
| …but address looks like a serviced/virtual office | +2 only |
| Location contradicts your hint | −6 |
| Company active on the register | +6 |
| Struck off / dissolved | −15 |
| In liquidation | −10 |
| Register lists a current officer | +4 |

The serviced-office discount matters in practice: a shared address in Regus/WeWork
/"c/o" form is weak evidence of identity, so it earns 2 points instead of 12.

**6. Apply conservative thresholds.**

| Rule | Value | Result |
|---|---|---|
| `ACCEPT_SCORE` | 72 | auto-accept as `matched` |
| `REVIEW_SCORE` | 45 | below this → `no_match` |
| `AMBIGUITY_MARGIN` | 8 | top two within 8 points → never auto-accept |

So five outcomes are possible: **matched**, **needs_review**, **no_match**,
**unavailable**, **jurisdiction_unknown**. A near-tie is forced to `needs_review`
rather than picked for you — this is why the CSV batch produced two honest
no-matches instead of plausible-looking wrong companies.

**7. Cache what came back, match or not.**
The top five candidates are written via `cacheEntity()`, because they are all real
register data even when none resolved. Cache-write failures are warned, not fatal.

**8. Render with provenance attached to every field.**
Each field carries a `ProvenancedField` — value plus where it came from. The UI
renders that verbatim. Three consequences visible on screen:
- `sourceLabel()` shows the register **and its as-of date**.
- `freshnessWarning()` flags stale snapshots (this is what surfaces the
  2021-03-31 MCA date).
- `registerLimitations()` states up front what a register structurally does not
  publish — so **NONE ESTABLISHED** for an Indian director reads as a register
  limitation, not our failure.
- `toMarketabilityView()` renders **MARKETABLE** or **DO NOT MARKET** with the
  legal basis, independent of whether the data was found.

**9. Confirming a review candidate.**
Picking from a `needs_review` list calls `registry.getByNumber`, which re-fetches
that exact company by its register number — an exact-identifier fetch, no fuzzy
matching involved.

## The design bet

Every branch prefers admitting uncertainty over producing a confident-looking
answer: unknown country asks, unreachable register says so, a near-tie defers to
you, and a low score returns nothing rather than the closest name. The cost is more
"no match" outcomes than a fuzzy matcher would show. The benefit is that a
`matched` result can be trusted without re-checking it by hand.

## Known rough edges

- Only name search is exposed in the UI; Brazil and Canada work by registry number
  only and are not wired into this page.
- One company at a time — no bulk CSV mode, which is why the 11-company batch was
  run one by one.
- The 82-score pattern seen repeatedly on Indian matches comes from name overlap
  plus active status with no officer bonus available; it clears 72 comfortably but
  the ceiling is structurally lower for officer-less registers.
