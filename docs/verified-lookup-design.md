# Verified Company Lookup — design and the two constraints

## What you asked for

Search a company, get back: the verified entity, verified domain, **one** current director, **one** working email. No lists of five directors, no seven phone numbers, nothing out of date, each fact verified against a source that can actually confirm it.

That is the right product instinct. A single confident answer is worth more than a wall of maybes, and it is what the current UI gets wrong. Almost all of it is buildable. Two parts are not buildable exactly as stated, and I would rather say so now than hand you a confident-looking screen that is quietly guessing.

## Constraint 1 — "current director, verified up to date" depends on the country

"Current" is only meaningful if the source records resignations. Verified against the live sources today:

| Source | Officer data | How current | Verdict |
|---|---|---|---|
| France (`recherche-entreprises.api.gouv.fr`) | Yes — my DANONE call returned 13 officers, no API key needed | `date_mise_a_jour` was **2026-08-01T09:55**, same day | Genuinely current |
| UK (Companies House API) | Yes — officers with `appointed_on` and `resigned_on` | Live API, per-company | Genuinely current |
| India (MCA) | Uncertain — access question unresolved | Bulk snapshot said "as on 30 June 2025" | **Cannot promise "current"** |

So for France and the UK, "current director" is a real claim: I filter out anyone with a resignation date and pick the most senior remaining officer. For India, if the only lawful channel is a dated snapshot, the honest label is "current as of 30 June 2025", not "current". A director may have resigned since. I will display the snapshot date on the field rather than imply live accuracy.

Note also: UK officer access needs a free Companies House API key — unauthenticated calls return **401**, which I confirmed. I will request that key.

## Constraint 2 — "verified working email" cannot mean guaranteed working

This is the important one. There are three different things people mean by a verified email, and only two are achievable:

1. **Published on the company's own domain** — genuinely verifiable. It appears on the real site, on the real domain, and the domain accepts mail. Strong claim.
2. **Mailbox confirmed by SMTP probe** — connect to the mail server and ask whether the address exists, without sending. Good, but Google, Microsoft and many others deliberately accept everything or reject probes, so it fails silently on a large share of domains.
3. **Guaranteed to reach a human who reads it** — not verifiable by any technical means. Nobody can promise this. Providers offering "verified emails" are selling category 1 or 2 with better marketing.

There is also a hard structural fact: **no registry anywhere publishes a director's personal email.** MCA publishes a company registered email; Companies House and INSEE publish none. So "current director + their working email" cannot both come from the registry. The director name comes from the register; the email is either a published company address or an inferred pattern.

My rule, which I will not bend: an address is labelled **Verified** only when published on the company domain or SMTP-confirmed. A pattern guess like `firstname.lastname@domain` is labelled **Inferred** with the confidence shown. Never dressed up as verified.

I also need to correct something already live in your app: the existing pipeline does syntax plus MX only, with no SMTP probe, yet labels results "verified". That means "the domain can receive mail", not "this mailbox exists". I am fixing that label as part of this work.

## What the lookup will actually return

One result card, one fact per row, each with its source and date:

- **Identity** — legal name, registry number (CIN / company number / SIREN), status, incorporation date, registered address. From the register.
- **Domain** — the company's real website, confirmed reachable and matched to the entity. From Places plus a live check.
- **Decision-maker** — exactly one. Most senior current officer, resigned officers excluded. Name, role, appointment date. From the register.
- **Best contact route** — exactly one email, chosen by a strict preference order: SMTP-confirmed personal address, then published company-domain address, then MCA registered email for India, then inferred pattern clearly marked as such. Plus one phone from Places where available.
- **Freshness** — every field stamped with its source and as-of date, with a visible warning when a snapshot is older than a threshold.

When nothing resolves confidently, the card says so plainly instead of filling the space with a guess. That empty state is a feature.

## Selection logic, so "just one" is principled rather than arbitrary

Picking one is easy; picking the *right* one needs stated rules.

*Director* — rank by seniority (Managing Director, then Director, then Designated Partner, and so on), require no resignation date, and break ties by earliest appointment, since the longest-serving officer is usually the substantive one. Officers with a resignation date are excluded outright — this is the direct fix for the resigned-director problem you originally hit.

*Email* — the preference order above, strongest evidence first. Downgrade role addresses like `info@` relative to a confirmed personal address, but prefer a verified `info@` over an inferred personal guess, because a real shared inbox beats an imaginary private one.

## Honest summary

Deliverable as asked: one entity, one director, one contact route, clean UI, per-field provenance and dates, no duplicate lists.

Not deliverable as asked: guaranteed-working emails (nobody can do this), live-current Indian directors if MCA only offers a dated snapshot, and personal director emails from any registry. Those become clearly labelled inferences or dated facts, not silent guesses.
