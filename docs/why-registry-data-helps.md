# If registries hold no contact details, what do they actually solve?

## The honest framing

Registry data does not find you contacts. It never will. If the only thing standing between you and revenue is "I need more email addresses", then this integration is not the highest-value work available and you should say so — I would build contact discovery instead.

But that is not what your database says the problem is. I measured all 129 leads currently in the system before writing this, and the numbers reframe the question.

## What your data actually looks like today

| Field | Leads with it | Share |
|---|---|---|
| Job title | 114 | 88% |
| Phone | 67 | 52% |
| Website | 33 | 26% |
| Any email | 19 | 15% |
| Non-generic email | 11 | 8.5% |
| Named human contact | 18 | 14% |

Two findings stand out.

**96 leads have a job title but no person's name.** That is 74% of your database carrying "Managing Director" or "Founder" with nobody attached. The AI is not identifying real people — it is emitting the role you asked it to target. This is the same failure that produced the resigned-director outreach problem you already hit.

**62 leads — 48% — have neither a website nor a phone number.** Half your database is not actionable through any channel today, before we even discuss email quality.

So the contact gap is real and severe, but note that it is *not caused by missing registry data*, and it will not be closed by registry data.

## What registry data does solve

Five things, in descending order of value to you.

**1. It stops you spending money on companies that no longer exist.** This is the largest immediate saving. Every lead in your system consumes a slow web-grounded AI call for research, scoring, contact-finding and extraction. A struck-off or dissolved company consumes exactly the same cost and returns nothing. Registry status is a hard filter applied *before* the expensive work runs. On a typical Indian company set, single-digit percentages will be struck off or dormant, and the UK register carries millions of dissolved records that web search happily surfaces as if trading.

**2. It gives real named officers for the UK and France.** This directly attacks the 96-titles-with-no-name problem. Companies House returns current *and* resigned officers with appointment and resignation dates, so you can both address the right person and detect that last month's contact has left. France returns the same through the RNE. India does not offer this in bulk, which is why I flagged the access question separately.

**3. It makes your scoring mean something.** Right now `companySize` is an AI guess. After the integration you filter on paid-up capital, accounts category, employee band and incorporation date — filed figures, not inferences. A "Hot" score derived from real firmographics is a different product from one derived from a language model's impression of a company.

**4. It gives you a permanent identity key.** CIN, company number or SIREN lets you deduplicate reliably, survive rebrands (Companies House carries up to ten previous names), and re-check the same company later without matching on fuzzy strings. Your database currently has no stable company identity at all.

**5. It makes email inference defensible rather than reckless.** This is the connection you are asking about. Guessing `firstname.lastname@domain` requires two things you mostly lack: a confirmed person and a confirmed company domain. Registry gives you the verified legal entity and its officers; Places gives you the domain. Together they make pattern inference worth attempting. Without them you are guessing a name against a domain you are not sure belongs to the company.

## Where contact details will actually come from

To be explicit, since this is the part registry data cannot cover:

| Need | Source | Status |
|---|---|---|
| Website, phone, address | Google Places | Already built, needs better coverage — only 26% have websites |
| Company registered email | MCA, India only | Subject to the unresolved access question |
| Person's name and role | Companies House and RNE for UK and France; AI for India | Registry integration delivers this |
| Personal email address | Pattern inference plus SMTP verification, or a paid provider | **Not built. Separate work.** |
| Direct dial | Paid provider only | Not planned |

That fourth row is the honest gap. If you want personal email addresses at volume, that is its own project: derive candidates from a verified name plus verified domain, then verify deliverability via MX and SMTP probing before anything is sent. It is buildable, and registry data makes it materially more accurate, but it is not the same piece of work.

## The sequence I would recommend

Given what your data shows, I would order it like this:

1. **Registry status suppression first.** Cheapest to build, immediately stops wasted AI spend and prevents embarrassing outreach.
2. **Officer names for UK and France next.** Fixes the titles-without-names problem where the data exists to fix it.
3. **Firmographic fields and CIN dedupe.** Makes filtering and scoring trustworthy.
4. **Then contact discovery.** Widen Places coverage, add pattern inference with SMTP verification, on top of a lead set you now know is real.

Doing step 4 first would mean building an email-finding engine that spends its effort on dissolved companies and imaginary contacts. Doing it fourth means it runs against verified entities with real named officers, which is where inference actually works.

## The one-line answer

Registry data does not tell you *how to reach* a company. It tells you *whether the company is worth reaching, who legally runs it, and how big it really is* — and it makes the contact-finding you build afterwards accurate instead of speculative.
