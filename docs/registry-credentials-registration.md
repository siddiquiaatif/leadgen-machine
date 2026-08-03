# Registering for the three free registry credentials

Verified against the official sites on 04 August 2026. Every URL below was fetched
live; where a page is JavaScript-rendered and cannot be completed programmatically,
that is stated so you know to finish it in a browser.

All three are free of charge. Once you have the values, send them to me and I will
wire the adapters in; the environment variable names I will use are listed with each.

---

## 1. Australia — ABR / ABN Lookup web services authentication GUID

**Start here:** <https://abr.business.gov.au/Documentation/WebServiceRegistration>

**Steps**

1. Open the registration page above and read the "Limitations" section (it is short).
2. Follow the link to the [web services agreement](https://abr.business.gov.au/Tools/WebServicesAgreement).
   The agreement page hosts the registration form itself, and the form is rendered
   by JavaScript — it must be completed in a normal browser.
3. Accept the agreement, which unlocks the registration form, and submit it.

**What you get:** the ABR emails you an *authentication GUID* — a UUID-shaped string
such as `b8e045a0-0cf9-...`. No turnaround time is published; it is typically quick.

**What to give me:** the GUID string. I will store it as `ABR_AUTH_GUID`.

**Things worth knowing before you register**

| Point | Detail |
|---|---|
| Cost | Free, stated explicitly on the ABR pages |
| Contact details | ABR uses them to notify you of outages; keep them current via the [contact form](https://abr.business.gov.au/ContactUs/Form), quoting your GUID |
| JSON coverage | JSON support is "limited" to ABN and name search; the richer queries are SOAP only |
| Trading names | The user guide warns trading names were frozen in 2012 and were retired on 1 November 2025 — that date has passed, so we will match on legal and business names only |
| Not available | You cannot apply for or update an ABN through the API — it is read-only for our purposes, which is what we want |

**Endpoints I will use once the GUID arrives**

- SOAP/WSDL: `https://abr.business.gov.au/abrxmlsearch/abrxmlsearch.asmx`
- Limited JSON: `https://abr.business.gov.au/json/`

---

## 2. Japan — NTA corporate number (法人番号) Web-API application ID

**Start here:** <https://www.houjin-bangou.nta.go.jp/webapi/> (overview and terms)
**Application form:** <https://www.invoice-kohyo.nta.go.jp/web-api/index.html#cmsprereg>

The form lives on the National Tax Agency's *invoice* site even though we want the
corporate-number API. This is the single most confusing part of the process, and
getting it wrong means the ID is issued against the wrong API.

**Steps**

1. Read the 利用規約 (terms of use) linked from the overview page. The API is open to
   anyone who accepts them.
2. Submit the アプリケーションID発行届出 (application ID notification) form at the
   invoice-site link above.
3. **Then send a follow-up email** — this step is mandatory for our use case. Write to
   the 国税庁軽減税率・インボイス制度対応室 at **invoice-web-api@nta.go.jp** stating three
   things, exactly as the NTA asks:
   - the name you entered on the application form,
   - the email address you entered on the application form,
   - that you want the corporate number Web-API only —
     「法人番号システムWeb-APIのみ利用希望である旨」.

   Without this email, the ID is provisioned for the invoice API rather than the
   corporate-number API.

**What the form asks for**

> Individuals: name, name in katakana, phone number, email address.
> Corporations: corporate number (法人番号), corporate name, department name, contact
> person's name, contact person's name in katakana, phone number, email address.

Register as an individual unless you hold a Japanese corporate number.

**Turnaround:** the NTA states **2 weeks to about 1 month**. This is the long pole of
the three, so it is worth submitting first. Check the
[invoice site notices](https://www.invoice-kohyo.nta.go.jp/news/index.html) before
applying — the form is occasionally offline.

**What to give me:** the application ID. I will store it as `NTA_HOUJIN_APP_ID`.

**Two commitments that come with it**

1. **Mandatory attribution.** If we publish a service built on this data we must
   display, in a place users can see, the NTA's wording — which in English says the
   service is built on information obtained via the NTA corporate number system
   Web-API, but its content is not guaranteed by the NTA:

   > このサービスは、国税庁法人番号システムのWeb-API機能を利用して取得した情報をもとに
   > 作成しているが、サービスの内容は国税庁によって保証されたものではない

   Note this differs from the invoice-API wording; ours is the 法人番号システム version.
   I will add it to the Japan provenance record so it renders wherever JP data appears.

2. **Version choice.** I will request Ver. 4.0. Ver. 2.0 and above is what returns the
   English commercial name and address, which our UI needs; Ver. 3.0 adds name kana and
   Ver. 4.0 adds excluded-entity information.

**Capabilities and limits:** lookup by corporate number (up to 10 numbers per request),
lookup by name, and changed-entity retrieval over a date range of at most 50 days.
A full-database pull is explicitly *not* available through the API. A test environment
with fictitious entities exists and also needs the application ID.

---

## 3. New Zealand — NZBN API subscription key

**This one needs a correction to the original plan.** The "Companies Register API" is
the wrong product for us. Its own product page says it is for reserving company names,
incorporating companies, filing annual returns and maintaining companies "that they
have authority over" — it requires three-legged OAuth plus RealMe consent from someone
with authority over each specific company, and it directs read-only users elsewhere:

> Use the NZBN API for retrieving public details of New Zealand companies and other
> business types.

So we want the **NZBN API**, which is free and covers a superset of the Companies
Register: all companies and other entity types from Companies Office registers, all
public sector entities, plus sole traders, partnerships and trusts that opted in.

**Start here:** <https://portal.api.business.govt.nz/api/nzbn>

**Steps**

1. Create an account or log in at <https://portal.api.business.govt.nz/>.
2. Subscribe to the NZBN API product:
   <https://portal.api.business.govt.nz/product#product=nzbn>
3. Choose the **plain subscription-key** method. You do not need OAuth. From the docs:

   > For most users who only need to search and get public information from the
   > register the subscription key method is all that's needed.

   Two-legged OAuth is optional extra security for when a key might be exposed in a
   client; three-legged OAuth is only for a business updating its own private data.
4. Generate the subscription key following
   <https://support.api.business.govt.nz/s/article/cloud-subscriptions>
   (JavaScript-rendered, so use a browser).

**What to give me:** the production subscription key. I will store it as
`NZBN_SUBSCRIPTION_KEY`. You will also be issued a sandbox key — worth keeping, but see
the warning below.

**Verified behaviour.** I probed the live gateway without a key to confirm the shape:

```
GET https://api.business.govt.nz/gateway/nzbn/v5/entities/9429000106078
→ HTTP 401 "Access denied due to missing subscription key."
```

The header is `Ocp-Apim-Subscription-Key` (the gateway is Azure API Management).

**Things worth knowing**

| Point | Detail |
|---|---|
| Approval | MBIE notes the support team "may request further information before the subscription can be approved", so it may not be instant |
| Sandbox is not a mirror | Sandbox holds test cases plus pre-2010 Companies Register data, and sandbox NZBNs can collide with unrelated production NZBNs. Fine for wiring, never for verifying real data |
| Mandatory disclaimer | Data is drawn from other registers and agencies, and "MBIE is not liable for the accuracy of this information" — this goes into the NZ provenance record |
| ETags | Responses carry an `ETag`; sending `If-None-Match` returns `304 Not Modified` when unchanged. I will use this in the refresh loop so re-checking a company costs nothing when nothing changed |
| Separate products | Director/shareholder search and disqualified-director search are distinct API products, if we want them later |
| Bulk data | Monthly JSON/CSV of every business exists but needs separate approval — deferred with the rest of the bulk work |

---

## Suggested order

Submit **Japan first** (2 weeks to a month), then New Zealand (possible manual review),
then Australia (email, usually fast). Send me each credential as it arrives and I will
wire that jurisdiction in without waiting for the others.
