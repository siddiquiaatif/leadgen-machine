# Global, ID-Anchored Company Lookup: Assessment of the Current Pipeline and What Restructuring Would Actually Buy

**Author:** Manus AI
**Date:** 04 August 2026
**Scope:** `server/registry/` (registry lookup), `server/aiEngine.ts`, `server/verifiedExtraction.ts`, `server/contactEnrichment.ts` (lead discovery and enrichment)

---

## Summary

The short answer to your first question is that **this project already contains the architecture you are describing, and it already works the way you want — but only for six countries, and it is not the pipeline that produces your leads.** There are two distinct pipelines in the codebase. The registry pipeline is ID-anchored, jurisdiction-routed, provenance-tagged, and refuses to guess. The lead discovery and enrichment pipeline is broad web search plus LLM extraction. Both are real, both are wired to the UI, and conflating them is the main source of confusion about what the product currently proves.

The answer to your second question is that restructuring is **technically workable and worth doing, but it will not be uniformly faster or more accurate, and in most of the world it cannot replace web search at all.** Authoritative registries are excellent at legal identity and poor at commercial contactability. Of the nineteen jurisdictions already catalogued in the code, only six can be queried live from a web request without credentials. The single highest-value addition available today is GLEIF, because it is the only global, keyless source that returns the *local* registry number and therefore acts as a jurisdiction router rather than just another data source.

---

## Part 1: What the pipeline does today

### The registry pipeline is already ID-anchored and jurisdiction-aware

This is not aspirational; it is implemented and constrained by types. The contract in `server/registry/types.ts` opens with an explicit prohibition:

> Rule for all adapters: return ONLY what the register actually filed. Never infer, never fill gaps from web knowledge. If a register does not publish a field, leave it undefined so the UI can say "not published" instead of showing a guess.

Six adapters are live and registered in `server/registry/index.ts`: India (MCA via data.gov.in), the United Kingdom (Companies House), France (Recherche d'entreprises), Norway (Brønnøysundregistrene), Finland (PRH/YTJ), and the Czech Republic (ARES). The `Jurisdiction` type is deliberately narrower than the nineteen-country provenance catalogue, and the comment explains why: *"Keeping the two types separate stops us from advertising a register we cannot actually search."*

Jurisdiction routing behaves exactly as you proposed — detect from context, otherwise ask. In `lookupCompany`:

```ts
const jurisdiction = input.jurisdiction || inferJurisdiction(input.region) || inferJurisdiction(name);
if (!jurisdiction) {
  return { outcome: "jurisdiction_unknown", explanation:
    "The country could not be established from the name or location given, and " +
    "guessing risks searching the wrong national register. Choose one of: ..." };
}
```

There is **no web-search fallback** anywhere in this path. If the register is unavailable, the call fails honestly with `outcome: "unavailable"` rather than silently substituting search results. Every returned field is wrapped in a `ProvenancedField` carrying `registry`, `derived`, or `not_published`, and the code deliberately never uses the word "verified" — `matchWording()` says *"Matches the {register} record as at {date}"*, because Companies House itself warns that its data should not be taken as validated.

Two further pieces go beyond what you asked for. `server/registry/provenance.ts` declares licence and marketing status per jurisdiction as data, with `requireProvenance()` turning a missing licence into a startup failure rather than a silent compliance breach; `MarketingStatus` treats `unclear` as prohibited, on the principle that ambiguity is not permission. And `decisionMaker.ts` ranks officer seniority while excluding auditors, company secretaries, nominees, liquidators and receivers from ever being presented as a commercial contact.

### The lead pipeline is broad web search, and that is where your leads come from

`aiEngine.ts`, `verifiedExtraction.ts`, `contactEnrichment.ts` and `placesDiscovery.ts` take the opposite approach: general search queries (now against your self-hosted SearXNG) followed by LLM extraction. This is the path behind product-details generation and contact enrichment. So when you ask whether the pipeline does "broad web search and filter afterward" — for lead generation, yes, and by design, because registries do not publish the things a salesperson needs.

| Concern | Registry pipeline | Lead pipeline |
|---|---|---|
| Source | Official government registers | General web search + LLM |
| Anchored on | Registry number, LEI-style IDs | Company name string |
| Jurisdiction routing | Explicit, asks when unknown | None |
| Provenance per field | Yes, three-state | No |
| Licence gate | Enforced at startup | Not applicable |
| Officers | Where the register publishes them | LLM-extracted, unverified |
| Phone / email | Almost never published | Primary purpose |

---

## Part 2: Feasibility of restructuring, with measured evidence

I probed the endpoints you named directly from this sandbox today. The results determine what is buildable rather than merely plausible.

### GLEIF is the strongest available addition

GLEIF works keylessly, is CC0-licensed, and — critically — returns the **local registry identifier**, which no other global source does for free:

```
GET https://api.gleif.org/api/v1/lei-records?filter[entity.legalName]=Siemens+Aktiengesellschaft
    &filter[entity.legalAddress.country]=DE
-> HTTP 200 in 3.9 s

lei                             W38RGI023J3WT1HWRP32
registeredAs                    HRB 6684          <- German Handelsregister number
registeredAt                    RA000304          <- registration authority code
jurisdiction                    DE
status                          ACTIVE
registration.corroborationLevel FULLY_CORROBORATED
registration.lastUpdateDate     2025-08-27
```

This is why GLEIF is architecturally interesting: it turns "which register do I query?" from a guess into a lookup. Feed it a name, get back the jurisdiction *and* the national registry number, then route to the local adapter with an ID instead of a fuzzy string. That directly attacks the weakest link in the current design, which is name-based matching.

Its limits are equally clear. GLEIF holds roughly 2.7 million entities globally — mostly those with financial-market obligations — so it covers large and mid-size companies well and the typical SMB not at all. It publishes no officers, no phone, and no email. Latency is 2.5 to 4 seconds per call.

### The other identifiers you listed are weaker than they appear

**SEC EDGAR** returned HTTP 403 with a generic User-Agent and HTTP 200 (48 KB) once I sent a contact address, as the SEC's fair-access policy requires. But EDGAR contains only SEC *filers* — public companies and funds. The United States has no federal company register; incorporation is per-state, and those portals are mostly captcha-gated, scrape-only or paid. **US private-company verification is effectively unsolved through open channels.**

**EU VAT (VIES)** validates but does not disclose. `GET .../vies/rest-api/ms/DE/vat/129273398` returned `isValid: true` with `"name": "---"` and `"address": "---"` — Germany masks the registered name. VIES is a confirmation tool for a number you already hold, cannot be searched by name, and is explicitly unsuitable for bulk use.

**Germany's Handelsregister** timed out entirely (25 s, no response), and the OffeneRegister community mirror returned HTTP 502. There is no viable German open channel; the HRB number is reachable only via GLEIF.

**DUNS** is commercial and paid, with no open API. **GSTIN** has no free programmatic path — the GST portal is captcha-gated and third-party APIs charge per lookup. **India's own MCA data**, already integrated, is a per-state snapshot dated 31 March 2021 with no director columns at all, though it uniquely publishes the company's filed `email_addr`.

### Registry coverage tiers

| Tier | Jurisdictions | Access reality |
|---|---|---|
| **Live keyless name search, working** | Norway, Finland, Czech Republic, France, UK, India | All six built. Norway and Finland also publish officer roles. India is a 2021 snapshot with no officers. |
| **Live but caveated** | Denmark, Singapore | Denmark works via `cvrapi.dk`, a third-party mirror whose ToS is unchecked, but it returns phone, email and the `protected` suppression flag. Singapore's full-text `q` matches any column — "DBS BANK" returned "WOH HENG OIL MILLS" — so it needs client-side filtering. |
| **Number-only, no name search** | Canada, Brazil | Usable as verification when you already hold a corporation number or CNPJ. Brazil's `qsa[]` does return partners with roles. |
| **Free credentials required** | Australia (ABR GUID), Japan (NTA application ID), New Zealand (API key) | Buildable as soon as you register. Australia currently returns *"The GUID entered is not recognised as a Registered Party"*. |
| **Bulk-only — needs a persistent VM** | Estonia, Latvia (34 MB CSV), Sweden, Netherlands, Belgium | Cannot run inside this Autoscale app: 512 MiB RAM and a 180 s request cap. The Netherlands open set is additionally marked `low_utility` — no company name, no full address. |
| **Blocked or absent** | Spain, Germany, United States | Spain's registry WAF rejects datacentre IPs. Germany has no public API. The US has no federal register. |
| **Global overlay** | GLEIF | Keyless, CC0, ~2.7 M entities, returns local registry number. Not yet integrated. |

### Would it be faster or more accurate?

More accurate on legal identity, unambiguously: a registry number is a real anchor, and provenance per field is defensible in a way LLM extraction is not. **Less complete on contactability**, equally unambiguously: most registers publish neither phone nor email, so a registry-only pipeline would return legally impeccable records that a salesperson cannot act on.

On speed, expect it to be *slower per lookup*, not faster. A GLEIF call plus a national register call plus resolution is two sequential network round-trips of 2 to 4 seconds each. What you gain is that a failure is now honest rather than a fabricated answer. The real constraints are jurisdictional fragmentation — nineteen registers means nineteen field shapes, and `RegistryEntity` already absorbs that variance — and the licence question, which the code takes more seriously than most commercial vendors: four of the nineteen registers **prohibit** marketing use outright, and several more are `unclear`, which the gate treats as prohibited.

---

## Recommendation

Keep both pipelines and make the boundary visible to the user rather than trying to collapse one into the other. Registry data should establish *who this legal entity is*, and web enrichment should find *how to reach them*, with the UI never presenting the second as if it carried the authority of the first.

If you want a concrete next step, add GLEIF as a global pre-resolution layer: name in, jurisdiction plus local registry number out, then hand off to the existing adapter by number instead of by name. It needs no credentials, its licence is CC0, it improves match precision in all six live jurisdictions, and it is the only change on this list that makes the *other* adapters better rather than merely adding a seventh.

After that, the cheapest coverage wins are the three free-credential registries — Australia, Japan, New Zealand — which need a registration from you rather than engineering from me. The bulk-only Nordics and Benelux need a persistent VM with Postgres and should be scoped as a separate ingestion service, not squeezed into this web app.
