# Application Description and Data Access Request

Prepared for submission to the **Ministry of Corporate Affairs (MCA), Government of India** and to **OpenCorporates**.

---

## 1. Applicant and Application Summary

| Field | Detail |
|---|---|
| Application name | LEADLINE — AI Lead Generation Machine |
| Live URL | https://leadg.manus.space |
| Operator | Aatif Siddiqui (siddiquiaatif115@gmail.com) |
| Category | Business-to-business (B2B) sales research and outreach software |
| Intended users | Our own sales team and business customers who sell products or services to registered companies |
| Data requested | Company registration master data and directors/signatory details for Indian registered entities (MCA); company records, officer records and corporate identifiers for entities across jurisdictions (OpenCorporates) |
| Access mode requested | Programmatic access to current, regularly refreshed records — bulk data or API, as your terms permit |

---

## 2. What the Application Does

LEADLINE is a business-to-business sales research platform. A user first describes the product or service they sell and the type of company that would buy it — industry, company size, geography and the job titles of the people who make purchasing decisions. The application then helps that user build and qualify a list of prospective corporate customers, and prepares professional outreach for each one.

The workflow has four stages. **Discovery** compiles a list of candidate companies that match the user's stated customer profile. **Verification and enrichment** establishes that each company is a real, currently registered legal entity and attaches its officially published business identity — legal name, registration identifier, registered office, incorporation date, current status and the names and designations of its directors or officers. **Qualification** produces a short written summary of the company and a relevance score, so the user can prioritise which prospects to approach first. **Outreach** drafts a personalised introductory message addressed to the correct, properly designated decision-maker, and tracks whether that company replied, requested a meeting, or asked not to be contacted again.

Crucially, the application is a research and correspondence tool. It does not resell records, does not expose a company-lookup or directory service to the public, and does not make automated decisions about any company or individual.

---

## 3. Why Authoritative Registry Data Is Required

Our need for official registry data comes from a specific, practical failure mode we have already encountered and are trying to eliminate.

Business information gathered from general web sources — directories, aggregator listings, and unstructured company websites — is frequently **stale, incomplete, or simply wrong**. We routinely observed pages listing companies that had been struck off or dissolved, trading names that did not match any registered entity, masked or partially redacted contact details, and — most seriously — named "directors" or "managing directors" who no longer held, or never held, that office. Approaching a company in the name of a person who has resigned or was never an officer is both commercially embarrassing and a legitimate data-quality concern.

> Authoritative registry data is what allows us to state, with a verifiable source, that a company is currently registered and that the person we are addressing genuinely holds the office we attribute to them.

Accordingly we treat registry data as the **verification layer**, not as a source of leads in itself. Concretely, we require it in order to:

1. **Confirm legal existence and current status.** Before any outreach, we need to know that the entity is active rather than dormant, struck off, amalgamated or under liquidation, and to record the correct registered legal name rather than a trading alias.
2. **Anchor each record to a stable, official identifier.** For Indian entities this is the Corporate Identity Number (CIN) — for entities in other jurisdictions, the equivalent registry identifier and OpenCorporates company number. A stable identifier is the only reliable way to deduplicate records, prevent us from contacting the same company twice under two spellings, and re-check a record later against the source.
3. **Identify the correct officers and their current designations.** We need the officially recorded directors, designated partners or authorised signatories, with designation and appointment status, so that correspondence is addressed to a person who actually holds decision-making authority.
4. **Establish the registered office and jurisdiction.** This determines which of our customers' territories a prospect falls into, and which regulatory and communication rules apply to it.
5. **Keep records current.** Company status, officers and registered addresses change continually. **Updated data is therefore essential rather than optional**: a one-time snapshot decays quickly and would reintroduce exactly the stale-officer and dissolved-company problems described above. We would like to re-verify records on a periodic schedule so that a prospect's status and officer list are checked again before any further contact is attempted.
6. **Provide provenance to the end user.** Every verified field shown in our interface is labelled with its source and the date it was obtained, so the user can see which facts are registry-backed and which are merely web-derived, and can trace any figure back to the register.

---

## 4. Precise Data Fields Requested

| Category | Fields | Purpose |
|---|---|---|
| Entity identity | Registered legal name, CIN or equivalent registry identifier, former or alternate names | Canonical identification and deduplication |
| Entity status | Current status (active, dormant, struck off, under liquidation, amalgamated), date of incorporation, date of last status change | Suppress outreach to entities that are not active |
| Classification | Company category and sub-category, class of company, principal business activity code and description | Match prospects to the user's stated target industry |
| Registered office | Registered office address, state or province, jurisdiction, registrar office | Territory assignment and jurisdictional rules |
| Officers | Names of directors, designated partners or authorised signatories, designation, date of appointment, current or ceased status | Address correspondence to the correct decision-maker |
| Filing currency | Date of latest annual return or financial statement filed, authorised and paid-up capital where published | Coarse indicator of company scale and whether the record is current |
| Record metadata | Source register, retrieval timestamp, record version | Provenance display and scheduled re-verification |

We are requesting only information that is already published by the register as a matter of public record. We are **not** requesting, and have no use for, personal contact details of directors, identity document numbers such as DIN-linked personal identifiers beyond the officer's public designation, residential addresses of individuals, or any document not published as public record.

---

## 5. Volume, Frequency and Technical Approach

Our expected usage is modest and research-driven rather than extractive. Verification is triggered by a user's own prospect list, so requests are proportional to genuine sales activity, not to an attempt to mirror the register.

| Parameter | Expected pattern |
|---|---|
| Initial verification | One lookup per prospective company added by a user, typically in batches of a few dozen |
| Re-verification | Periodic status and officer re-check per stored company, on a scheduled basis rather than continuously |
| Access method | Server-side requests from a single application backend, rate-limited and queued in small batches |
| Caching | Verified fields cached with their retrieval timestamp so we do not re-request unchanged data unnecessarily |
| Attribution | Source register named in the interface alongside every registry-derived field |

Our backend already implements a rate-limited job queue with per-record checkpointing for exactly this kind of workload, so we can comply readily with any rate limit, batch size or refresh-frequency condition you wish to impose.

---

## 6. Compliance, Security and Data Handling Commitments

We undertake to use the data strictly within the purpose described above and in accordance with your terms of use. Specifically:

- Registry data is used **only** to verify and enrich companies that a user has entered as sales prospects, and to address correspondence correctly.
- We will **not** republish, resell, redistribute, or expose the data as a public search, directory or bulk download, whether free or paid.
- Access is restricted to authenticated users, and each user sees only the records within their own account.
- Data is transmitted over TLS and stored in an access-controlled database; retrieval source and timestamp are retained for auditability.
- We honour opt-out and do-not-contact requests, suppress outreach to entities recorded as inactive, and remove records on request.
- Attribution to the source register is displayed wherever registry-derived data appears, and we will adopt any specific attribution wording you require.
- We will comply with applicable Indian law, including the Companies Act, 2013 and its rules on the use of information obtained from the register, as well as the Digital Personal Data Protection Act, 2023 in respect of any personal data of named officers.

---

## 7. Request

We respectfully request access to current company master data and officer records for the purposes set out above — from the **Ministry of Corporate Affairs** in respect of Indian registered entities, and from **OpenCorporates** in respect of company and officer records across jurisdictions — under whichever licence, subscription tier or data-access arrangement you consider appropriate for this use case.

We are glad to provide further information on our architecture, security controls or intended volumes, to accept usage caps or auditing conditions, and to adjust our implementation to meet any requirement you specify.

---

*Contact: Aatif Siddiqui — siddiquiaatif115@gmail.com — https://leadg.manus.space*
