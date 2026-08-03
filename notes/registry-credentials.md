# Free-credential registry registrations (verified 04 Aug 2026)

Sources fetched live from the official sites on the date above. Where a page was
partly JS-rendered the fact is noted rather than guessed at.

## 1. Australia — ABR / ABN Lookup web services (authentication GUID)

- Landing page: https://abr.business.gov.au/Tools/WebServices
- Registration instructions: https://abr.business.gov.au/Documentation/WebServiceRegistration
- Agreement page that carries the actual form: https://abr.business.gov.au/Tools/WebServicesAgreement
  (the form body is JS-rendered; the text content served to a plain fetch is only
  the heading plus a maintenance banner, so the form must be completed in a browser)
- Cost: explicitly "free of charge" on both pages.
- Flow, verbatim from the ABR page: read the limitations -> review the web services
  user guide -> "accept the web services agreement in order to complete the
  registration form" -> "We will process your application and e-mail you an
  authentication GUID (Globally Unique Identifier) which is required to access
  the ABN Lookup web services."
- Delivery: by email, no stated turnaround time.
- Endpoints once we hold the GUID:
  - SOAP/WSDL: https://abr.business.gov.au/abrxmlsearch/abrxmlsearch.asmx
  - SOAP RPC variant: https://abr.business.gov.au/abrxmlsearchRPC/abrxmlsearch.asmx
  - Limited JSON: https://abr.business.gov.au/json/  (ABN + name search only)
  - Schema zip + sample code (VB, C#, Java, php, Python) linked from the Tools page.
- Documented limitation: cannot update ABN details or apply for an ABN via the API.
  Search of the website itself needs no registration.
- Note for us: JSON support is "limited" to ABN and name searching, so officers
  are not available from this source — same shape of caveat as GLEIF.
- Keep-in-touch: ABR uses the contact details to notify of outages; changes are
  submitted via https://abr.business.gov.au/ContactUs/Form quoting the GUID.

## 2. Japan — NTA 法人番号システム Web-API (application ID / アプリケーションID)

- Landing page: https://www.houjin-bangou.nta.go.jp/webapi/
- Cost: free — "アプリケーションIDの発行に費用は掛かりません".
- Open to anyone: "Web-API機能は、どなたでもご利用いただけます" subject to accepting
  the 利用規約 (terms of use).
- The application-ID form lives on the *invoice* site, not the corporate-number site:
  https://www.invoice-kohyo.nta.go.jp/web-api/index.html#cmsprereg
- IMPORTANT extra step if we only want the corporate-number API (which is our case):
  after submitting the form, email the 国税庁軽減税率・インボイス制度対応室 at
  invoice-web-api@nta.go.jp stating three things:
    1. the name entered on the application-ID form,
    2. the email address entered on the form,
    3. that we want the 法人番号システム Web-API ONLY
       ("法人番号システムWeb-APIのみ利用希望である旨").
  Without this email the ID is issued for the invoice API instead.
- Turnaround, stated: 2 weeks to about 1 month ("２週間から１か月程度要します").
- Versions: use Ver.4.0 — it adds excluded-entity info on top of Ver.3.0 (name
  kana), Ver.2.0 (English name/address) and Ver.1.0. Ver.2.0+ is what gives us
  English commercial name and address, which matters for our UI.
- Functions available: lookup by corporate number (up to 10 at once), lookup by
  name, and changes within a date range (max 50 days). Full-database download is
  NOT available via the API.
- MANDATORY attribution if we publish a service using it, verbatim requirement:
  「このサービスは、国税庁法人番号システムのWeb-API機能を利用して取得した情報を
  もとに作成しているが、サービスの内容は国税庁によって保証されたものではない」
  (i.e. built on NTA corporate-number Web-API data, but the NTA does not warrant
  the service content). Placement is free as long as users can see it.
  -> This must go into our provenance record for JP.
- A test/verification environment with fictitious entities exists and also needs
  the application ID; procedure is in 「Web-APIの利用手続について（共通編）」.
- Contact/registration changes: https://www.invoice-kohyo.nta.go.jp/web-api/contact

## 3. New Zealand — NZBN API subscription key (NOT the Companies Register API)

Important correction to the original plan: the "Companies Register API" is the
WRONG product for us. Verified from the official product pages:

- Companies Register API (https://portal.api.business.govt.nz/api/companies-register)
  is for reserving names, incorporating companies, filing annual returns and
  maintaining companies "that they have authority over". It requires 3-legged
  OAuth with a RealMe consent from a user who has authority over that company,
  and it explicitly says: "Use the NZBN API for retrieving public details of New
  Zealand companies and other business types." It is a filing API, not a search API.

- The right product is the NZBN API (https://portal.api.business.govt.nz/api/nzbn).
  "There is no fee for using this API." The NZBN Register contains all companies
  and other entity types from Companies Office registers, all public sector
  entities, plus sole traders/partnerships/trusts that opted in.

Auth, verified empirically against the live gateway (04 Aug 2026):
- Host/path shape: GET https://api.business.govt.nz/gateway/nzbn/v5/entities/{nzbn}
  and .../v5/entities?search-term=...
- Unauthenticated call returns HTTP 401 with
  "Access denied due to missing subscription key."
- Header name is `Ocp-Apim-Subscription-Key` (Azure APIM), confirmed by the
  worked ETag example in the official docs.
- For plain public search/get, the subscription key ALONE is sufficient — no
  OAuth needed. Quoting the docs: "For most users who only need to search and get
  public information from the register the subscription key method is all that's
  needed." 2-legged OAuth is optional extra security; 3-legged is only for
  updating an entity's own private data.

Registration steps:
1. Create an account / log in at https://portal.api.business.govt.nz/
2. Subscribe to the NZBN API Product: https://portal.api.business.govt.nz/product#product=nzbn
   Choose the plain subscription-key method (not 2-legged, not 3-legged).
3. Generate the subscription key; instructions at
   https://support.api.business.govt.nz/s/article/cloud-subscriptions
   (that page is JS-rendered and returned no text to a plain fetch, so follow it
   in a browser).
4. Both sandbox and production keys are issued. Sandbox is NOT a mirror of
   production — it holds test cases plus pre-2010 Companies Register data, and
   sandbox NZBNs may collide with unrelated production NZBNs. So sandbox is only
   good for wiring, never for verifying real data.
- MBIE note: "Our API support team may request further information before the
  subscription can be approved", so approval is not always instant.
- API definition: https://portal.api.business.govt.nz/api-details#api=nzbn

Data/licensing notes to carry into provenance:
- MANDATORY disclaimer, from the NZBN API page: information is drawn from other
  registers and government agencies and "MBIE is not liable for the accuracy of
  this information."
- ETag support: responses carry an `ETag`; sending `If-None-Match` yields
  304 Not Modified when unchanged. Worth using for our refresh loop to avoid
  burning quota re-fetching unchanged entities.
- Bulk data (monthly JSON/CSV of all businesses) exists but needs separate
  approval: https://www.nzbn.govt.nz/using-the-nzbn/nzbn-services/bulk-data/
  Deferred along with the other bulk work.
- Also available if ever needed: company director/shareholder search and
  disqualified-director search are SEPARATE API products.

## Addenda verified 04 Aug 2026

### Japan — what the application-ID form actually asks for
From https://www.invoice-kohyo.nta.go.jp/web-api/index.html the "登録情報"
(registration details) held against an application ID are, verbatim:
- Individuals: name, name in katakana, phone number, email address.
- Corporations: corporate number (法人番号), corporate name, department name,
  contact person's name, contact person's name in katakana, phone number, email.
So register as a corporation only if we have a Japanese 法人番号; otherwise the
individual path is the applicable one.

Also confirmed: an application ID issued for the INVOICE Web-API can be used for
the corporate-number Web-API as well ("同じIDで利用することが可能"), but the
reverse is not true — since 2023-01-20 a corporate-number-only ID cannot call the
invoice API without submitting the separate 発行申請書 and getting NTA approval.
We only need the corporate-number API, so the cheaper path stands: submit the
application-ID form, then email invoice-web-api@nta.go.jp saying corporate-number
Web-API only.

Note the attribution string differs per API. Ours (corporate number) is the
法人番号システム wording already recorded above, NOT the 適格請求書 wording shown
on the invoice site.

### Australia — extra caveat found in the user guide
https://abr.business.gov.au/Documentation/Default warns: "We recommend that you
avoid using trading names as these have not been updated since 2012 and will be
retired on 1 November 2025." That date has already passed, so ABR trading names
must be treated as gone — match on legal/entity name and business names only.
The guide also confirms the web services expose searches the website does not:
ABNs by postcode with date filters, control over how many matching names return,
and advanced name-search queries. Useful later for discovery, not just lookup.

Registration page (the actual form is reached from here, JS-rendered):
https://abr.business.gov.au/Documentation/WebServiceRegistration
Methods reference: https://abr.business.gov.au/Documentation/WebServiceMethods
