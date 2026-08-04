# Verified request shapes — Australia (ABR), Japan (NTA), New Zealand (NZBN)

Probed live from the sandbox on 04 Aug 2026 while wiring the three credential-gated
adapters. Recorded because none of these can be re-derived once the credential is in
place: the failure responses below are exactly what the adapters must recognise.

## Australia — ABR JSON

Source: <https://abr.business.gov.au/Documentation/WebServiceRegistration>

Two JSON endpoints exist; both take `guid` as a query parameter.

```
GET https://abr.business.gov.au/json/MatchingNames.aspx?name=<name>&guid=<GUID>
GET https://abr.business.gov.au/json/AbnDetails.aspx?abn=<abn>&guid=<GUID>
```

**Two traps confirmed live.**

1. **JSONP, not JSON.** The body is wrapped in `callback(...)`. A bare
   `res.json()` throws. Observed verbatim:
   `callback({"Message":"The GUID entered is not recognised as a Registered Party","Names":[]})`
2. **Failures return HTTP 200.** A bad GUID answered `[HTTP 200]` with the message
   inside the payload. Checking `res.ok` is therefore not enough — the `Message`
   field must be inspected, or a rejected credential looks like an empty result set.

`AbnDetails` field names (from the live empty response): `Abn`, `AbnStatus`,
`AbnStatusEffectiveFrom`, `Acn`, `AddressDate`, `AddressPostcode`, `AddressState`,
`BusinessName[]`, `EntityName`, `EntityTypeCode`, `EntityTypeName`, `Gst`, `Message`.

Note: JSON coverage is limited to ABN lookup and name search; richer queries are SOAP
only. ABR trading names were retired 01 Nov 2025, so match legal/business names only.

## Japan — NTA corporate number (法人番号) Web-API

Source: <https://www.houjin-bangou.nta.go.jp/webapi/> (read live)

Three functions: by corporate number (max **10 numbers per request**), by name, and
changed-entities over a period (max **50 days**). A full-database pull is explicitly
NOT available via the API.

Versions matter for what comes back: Ver.2.0 adds English name/address, Ver.3.0 adds
name furigana, Ver.4.0 adds excluded-entity info. We target **Ver.4.0** because the UI
needs the English commercial name.

Probed without an application ID — every path returned **HTTP 404 with an HTML body**,
including `/4/num`, `/4/name` and `/2/num`. So a missing/invalid app ID does not produce
a JSON error; it produces an HTML 404. The adapter must not try to parse it as JSON.

**Mandatory attribution** (法人番号システム wording, distinct from the invoice-API text):

> このサービスは、国税庁法人番号システムのWeb-API機能を利用して取得した情報をもとに
> 作成しているが、サービスの内容は国税庁によって保証されたものではない

Application ID turnaround is stated as **2 weeks to about 1 month**. A test environment
with fictitious entities exists and also needs the ID.

## New Zealand — NZBN API

Source: <https://portal.api.business.govt.nz/api/nzbn>

```
GET https://api.business.govt.nz/gateway/nzbn/v5/entities/<nzbn>
Header: Ocp-Apim-Subscription-Key: <key>
```

Probed without a key — returns proper JSON, unlike the other two:

```
HTTP 401 {"statusCode":401,"message":"Access denied due to missing subscription key. ..."}
```

Gateway is Azure API Management, hence the `Ocp-Apim-` header prefix and the `ETag` /
`If-None-Match` support used to make an unchanged refresh free.

Correction carried over from the registration research: the **Companies Register API is
the wrong product** (three-legged OAuth, only for companies you have authority over).
The NZBN API is the read-only public one and covers a superset.

Compliance: NZ provenance is `marketingStatus: "prohibited"` — the Bulk Data Access
Agreement bars marketing use and mailing-list compilation. So an NZ adapter may verify
and enrich a company the user already has, and must never feed a prospect list. Same
posture as Finland.
