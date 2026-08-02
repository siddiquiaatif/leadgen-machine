# Do we actually have searchable access to ~14 million companies?

Probed live, 02 Aug 2026. **Short answer: partly — and the honest number is
lower than 14 million, for three different reasons per register.**

The 14.8M figure in the earlier feasibility note was the size of those registers
*if bulk-loaded*. That is not the same as what we can search on demand today.

## What the live probes actually returned

| Register | Probe result | Searchable reach today |
|---|---|---|
| Norway — Brønnøysund | **1,170,318 total entities**, name search works (`navn=Equinor` → 179 matches, HTTP 200) | **Full register, ~1.17M** |
| Finland — PRH | **682,144 results** on a broad name probe, HTTP 200 | **Full register, ~0.68M** |
| Czechia — ARES | Returns records, but `pocetCelkem` came back `None`; the total-count field is not populated as expected | Works, **total unconfirmed** |
| India — MCA (data.gov.in) | **All probes timed out at 20s, 45s and 50s**, repeatedly | **Degraded right now** |
| UK — Companies House | Not re-probed (key is server-side only) | Full register, ~5.4M, previously verified |
| France — Sirene | Wired, never exercised with a real lookup | **Unproven** |

Latency is worth noting even where things work: `example.com` took 8s, Brønnøysund
12–15s. The sandbox egress is slow today, which inflates every number above.

## The three honest caveats

**1. India is not a live register search — it is 37 separate state snapshot files.**
The adapter holds 37 `resourceId` entries, one per state, each with its own
cut-off date (mostly 2021-03-31; Lakshadweep is 2019-02-28). Critically, when no
region hint is given the adapter does **not** search all 37 — it queries only
10 `PRIORITY_STATES` (Maharashtra, Delhi, West Bengal, Tamil Nadu, Karnataka,
Uttar Pradesh, Gujarat, Telangana, Haryana, Rajasthan). A company registered in
Kerala or Punjab, searched without a region, will simply not be found. That is a
deliberate speed trade-off — the code comment says querying all states is "the
difference between a 2-second lookup and an unusable one" — but it does mean
reach is narrower than "India".

And today, even the priority states are timing out. The adapter already
anticipates this (one 12s attempt, one 20s retry, then give up), so the app
degrades to `unavailable` rather than lying — but Indian lookups are unreliable
right now.

**2. "Searchable" is not "fetchable in bulk".**
Every adapter is a per-name query with `limit: 10`. There is no endpoint that
would let us enumerate 1.17M Norwegian companies, and rate limits would stop us
long before. We can reach *any one* of those companies by name; we cannot pull
*all* of them. For lead generation that distinction matters — you cannot ask this
system "give me all plastics manufacturers in Norway".

**3. Officers are still absent from three of the six.**
India, Czechia and Finland publish no director names, so roughly half the
searchable reach yields firmographics only.

## The defensible claim

> We can search **~7.2 million companies** by name on demand — Norway 1.17M,
> Finland 0.68M, UK ~5.4M — plus Czechia (working, total unconfirmed), India
> (10 of 37 states, 2021 snapshot, currently timing out), and France (wired,
> unproven).

Not 14 million. Not zero. And critically: **one company at a time, by name,
never in bulk.**

## What would make this claim stronger

- Exercise the France adapter once against a real SIREN/name lookup so it stops
  being theoretical.
- Fix the ARES total-count parse so Czech reach is a number, not a guess.
- Decide what to do about India: either accept 10-state coverage and say so in the
  UI, or search all 37 states when a region is absent and accept the latency.
- Surface "10 of 37 states searched" in the lookup result for region-less Indian
  queries, so a no-match is not mistaken for "company does not exist".
