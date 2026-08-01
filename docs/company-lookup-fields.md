# What a company search will return after the registry integration

## The short answer

No — a search will not return "all information" about a company, and any tool that claims it does is either guessing or reselling scraped data. What it will return is **every fact the official register holds, with a date and a source attached**, and that is a genuinely different thing from what LEADLINE returns today.

The practical way to think about it is that a company lookup will come back in three clearly separated layers:

| Layer | Where it comes from | How reliable |
|---|---|---|
| Layer 1 — Statutory record | Official register (MCA, Companies House, INSEE/RNE) | Authoritative. This is the legal record of the company |
| Layer 2 — Web-derived profile | Google Places, website, AI research (already built) | Usually right, occasionally stale or wrong |
| Layer 3 — Judgement | Your AI scoring, fit rationale, message drafting | Opinion, not fact |

The point of the integration is that Layer 1 stops being mixed in with Layers 2 and 3. Today everything in a lead record is effectively Layer 2 or 3 wearing a "verified" label.

All field lists below were confirmed against the live sources on 1 August 2026, not from memory.

---

## India (your home market) — MCA

A lookup on an Indian company returns the master data record:

- **CIN** — the 21-character Corporate Identity Number, which becomes the permanent deduplication key for that company
- **Registered company name** — the exact legal name as filed
- **Company status** — Active, Struck Off, Under Liquidation, Amalgamated, Dormant. This is the single most valuable field, because it is what stops you emailing a dead company
- **Company class** — Private or Public
- **Company category** — company limited by shares, by guarantee, and so on
- **Date of registration** — real incorporation date, so company age becomes a filter
- **Authorised capital (INR)** and **Paid-up capital (INR)** — a rough but real size and seriousness signal; paid-up capital of ₹1 lakh versus ₹10 crore tells you a lot about which company can afford you
- **Registered state** and **Registrar of Companies** — reliable geography, unlike a Places listing that may show a co-working address
- **Registered office address** — as filed with the RoC
- **Principal business activity** — the filed activity classification

**What India will not give you:** no director or DIN list in the bulk data, no email, no phone, no revenue, no employee count. Directors for Indian companies will continue to come from the existing AI extraction path and will be labelled as AI-inferred, not registry-confirmed.

**Freshness, stated honestly.** The MCA CDM portal still publishes "as on 30th June 2025". The same MCA data on the data.gov.in open-data portal shows "Updated On 22 July 2026". Phase 0 of the plan is to establish which is genuinely current, because it decides whether your Indian data is two weeks old or thirteen months old. Either way the lookup will display the snapshot date on screen rather than implying it is live.

---

## United Kingdom — Companies House (the richest of the three)

I downloaded the current bulk file today and confirmed it carries **55 columns**. A UK lookup returns:

- **Company number** and **exact registered name**
- **Company status** — Active, Dissolved, Liquidation, Administration — plus **dissolution date**
- **Incorporation date** and **company category** (Private Limited, PLC, LLP)
- **Full registered address** broken into address lines, post town, county, country and postcode
- **Up to four SIC activity codes with descriptions**, which is what makes precise industry targeting possible
- **Accounts category** — Dormant, Small, Medium, Full, Group. A practical size proxy, and "Dormant" is an instant disqualification signal
- **Accounts next-due and last-made-up dates**, and **confirmation statement dates** — overdue filings are a distress signal, and a company approaching its accounts deadline is a timing signal if you sell anything finance-adjacent
- **Mortgage and charge counts** — outstanding, satisfied, part-satisfied. Secured borrowing is a strong indicator of a company that raises and spends money
- **Up to ten previous company names with change dates** — rebrand history, and it explains why your database sometimes holds the same company twice
- **Official URI** for the company record

With a free Companies House API key, a lookup additionally returns:

- **Current and resigned directors and officers** — name, role, appointment date, resignation date, nationality, occupation. This is the direct fix for the problem you already hit, where outreach was addressed to someone who had resigned or never held office
- **Persons with significant control** — who actually owns more than 25 per cent of the company
- **Filing history** and **charges detail**
- **Insolvency history flag**

The API needs a key; my test call returned HTTP 401 without one. Registration is free.

---

## France — INSEE and RNE

I probed the French government API today and it returned a complete record for DANONE without any API key. A French lookup returns:

- **SIREN** (entity) and **SIRET** (establishment) identifiers
- **Legal name, trade name and acronym**
- **Administrative status** — active or closed — plus creation and closure dates
- **NAF activity code** in both the current and 2025 classifications
- **Employee band** and **enterprise category** — micro, SME, mid-cap or large. This is the cleanest size filter of the three countries
- **Head office address with latitude and longitude**, plus **every branch establishment** and a count of open ones
- **Directors** — surname, forenames, role such as Directeur Général, year of birth, nationality. Worth noting: I had earlier told you France provides no director data. That is true of the bulk files but wrong for the API, which draws on the RNE. I am correcting that
- **Financials where filed** — DANONE returned 2024 revenue of about €27.4 billion and net result
- **VAT number**, derived from the SIREN
- **Last-updated timestamps** from both INSEE and RNE. DANONE's record showed an update timestamp of today, so France is effectively same-day fresh
- **Diffusion status** — a company marked "P" is legally protected and must be suppressed from your database entirely

---

## What no register anywhere will give you

This matters, because it defines what your AI layer is still needed for:

- Email addresses and phone numbers
- Employee names and job titles beyond statutory officers
- Technology stack, hiring signals, funding rumours, intent data
- Anything about whether the company actually needs what you sell

So the finished lookup is a **merge**, not a replacement. Registry data supplies identity, legal status, size, age, geography, activity and officers. Your existing pipeline supplies contactability and commercial judgement. Each field carries a badge showing which layer it came from.

---

## What the lookup screen will actually look like

A single company view, with the registry block at the top:

> **ACME TECHNOLOGIES PRIVATE LIMITED**
> Registry-confirmed · CIN U72200KA2014PTC073456 · **Active** · Incorporated 12 Mar 2014 · Paid-up capital ₹45,00,000 · RoC Bangalore
> Source: MCA via data.gov.in · snapshot 22 Jul 2026 · retrieved 2 Aug 2026

Then the web-derived block, clearly marked as such, with website, phone, Places rating and category. Then the AI block with fit score, rationale and suggested messaging.

Three states are possible, and all three are useful:

1. **Registry-confirmed and active** — safe to pursue, and you can quote the registry number in a proposal
2. **Registry-confirmed but inactive** — struck off, dissolved or in liquidation. Outreach is blocked, and this is where the integration saves you from embarrassment
3. **No registry match** — the company may be a sole trader, unregistered, foreign, or an AI hallucination. Shown as unverified rather than silently presented as fact

That third state is the honest answer to your underlying question. Some searches will come back with less information than today, because a company that does not exist in any register will stop being described confidently. That is the feature, not a regression.
