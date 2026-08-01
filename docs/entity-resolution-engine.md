# What "entity" means, and how the verified-entity engine would be built

## Part 1 — What I mean by "entity"

An **entity** is one real-world organisation that legally exists, identified by the number a government register gave it.

That sounds obvious, but your database does not currently work this way. Today a lead is a *row containing a company name string*. If web research returns "Acme Technologies", "Acme Technologies Pvt Ltd" and "ACME Tech" you get three rows, and nothing in the system knows they are one company — or whether any of them exists at all.

An entity is different in three ways:

| | Lead (today) | Entity (proposed) |
|---|---|---|
| Identified by | A name string the AI produced | A registry number: CIN, company number, SIREN |
| Exists? | Assumed | Confirmed against a register |
| Duplicates | Silent and frequent | Impossible — the number is unique |
| Survives rebrand | No | Yes, the number never changes |

So the distinction is: a **lead** is your interest in doing business with someone, while an **entity** is the legally real company that lead points at. One entity can carry many leads — several contacts at the same firm, or the same firm found three times through different searches. Right now those concepts are collapsed into one table, which is why you see duplicates and cannot trust the firmographics.

Concretely, an entity record holds: the registry identifier, the exact legal name, current status, incorporation date, registered address, activity codes, capital or size band, officer list where available, the source register, and the date that data was captured. Nothing inferred. Every field traceable to a filing.

## Part 2 — What already exists, so we don't rebuild it

I audited the code before designing this. Two things matter:

`server/contactVerification.ts` already does real verification — syntax checking, disposable-domain rejection, a live **MX DNS lookup**, free-provider classification, and India-aware phone normalisation with mobile and landline classification. This is genuinely useful and stays.

One correction I owe you: that pipeline is **syntax plus MX only — there is no SMTP mailbox probe**. So when the app currently labels an email "verified", it means *the domain can receive mail*, not *this mailbox exists*. Those are very different guarantees, and the current label overstates it.

`server/verifiedExtraction.ts` already defines `legalName`, and a person `role` of founder, current or both. The registry layer slots into fields that already exist rather than introducing new concepts.

## Part 3 — How the engine works

Five stages. The hard part is stage 2, and I want to be upfront that it is where this kind of project usually fails.

**Stage 1 — Registry store.** A new `companyEntity` table holding the registry facts, keyed by jurisdiction plus registry number, with a captured-at date and a snapshot date. Populated from the UK bulk file, the French API, and whichever Indian channel Phase 0 establishes is legitimate. This is a cache of public filings, not derived data.

**Stage 2 — Resolution: matching a messy name to the right entity.** Given "Acme Technologies, Bangalore" plus possibly a website and phone, decide which registry record it is. The approach:

*Candidate generation* — normalise the name (strip Pvt Ltd, Limited, LLP, punctuation, case), then retrieve plausible registry rows using a trigram or full-text index, restricted by jurisdiction and, where known, state or postcode. Aim for tens of candidates, not thousands.

*Scoring* — score each candidate on independent signals rather than name alone: normalised-name similarity, token overlap, geography agreement, postcode match, activity-code plausibility against the lead's industry, and whether a previous name matches (Companies House carries up to ten). Domain and phone agreement help where present.

*Decision with three outcomes, not two* —

- **Auto-accept** when the score is high and the margin over the runner-up is clear. Link the lead to the entity.
- **Needs review** when two candidates are close, or the best score is middling. Surfaced in the UI for you to pick. This queue is the honest part of the design; pretending it won't exist is how these systems end up quietly wrong.
- **No match** when nothing scores adequately. The lead stays explicitly unverified.

Two failure modes deserve naming. **Common names** — dozens of Indian companies contain "Sharma Enterprises", and a wrong auto-accept is worse than no match, because it stamps false confidence on a lead. **Shared addresses** — company formation agents and co-working spaces host thousands of registrations, so address agreement must count for less when the address is high-density. I would rather this engine under-claims and routes more to review than over-claims.

**Stage 3 — Merge with provenance.** The entity does not overwrite your lead. Each field carries its origin — registry, Places, AI, or you — and the UI shows which. Registry wins for legal name, status, incorporation date, capital and officers. Places keeps website, phone and location. AI keeps pain points, fit and scoring. Conflicts are displayed rather than silently resolved, because a mismatch between the registry address and the Places address is often information, not error.

**Stage 4 — Deduplication.** Once leads carry an entity ID, duplicates collapse deterministically. Your 129 leads almost certainly contain repeats that string matching would miss.

**Stage 5 — Contact discovery, on verified entities only.** This is the part that answers your earlier question. With a confirmed officer name and a confirmed domain, candidate addresses can be generated by pattern, then put through the existing MX pipeline. To claim a mailbox actually exists you need an added **SMTP RCPT probe** stage — connect to the mail server and ask, without sending. That upgrades "domain accepts mail" to "this mailbox exists". It has to be rate-limited and reputation-aware, and some providers such as Google reject probes wholesale, so certain domains will stay unconfirmable. Any address derived by pattern is labelled *inferred*, never *verified*, until a probe succeeds.

## Part 4 — Effort and sequence

| Stage | Work | Value |
|---|---|---|
| 1. Registry store + UK/FR loaders | Moderate | Foundation |
| 2. Resolution engine + review queue | **Largest single piece** | Everything depends on it |
| 3. Provenance merge and UI badges | Moderate | Makes trust visible |
| 4. Entity dedupe | Small | Immediate cleanup |
| 5. Pattern inference + SMTP probe | Moderate, with reputation risk | The contacts you actually want |

Stage 2 is where I would spend the most care and the most tests — precision measured on a hand-labelled sample of your own leads, before it is allowed to auto-accept anything.

## Part 5 — What I would not promise

- Resolution will not reach 100%. Sole traders, unregistered firms and foreign companies have no registry record by definition.
- Some leads will land in the review queue permanently, and that is the correct outcome for genuinely ambiguous cases.
- SMTP probing cannot confirm every mailbox, and aggressive probing damages sending reputation, so it must be conservative.
- India may not permit officer or registered-email access in bulk. If Phase 0 shows that, I will not build a scraper around the restriction.

## The short version

An entity is a legally real company identified by its registry number, as opposed to a name string somebody guessed. The engine matches your messy leads onto those real companies, keeps a review queue for the ambiguous ones, records where every field came from, and only then attempts contact discovery — so that email inference runs against confirmed people at confirmed companies instead of against names the AI invented.
