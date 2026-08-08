# Zauba / Tofler / MCA / directory probe — measured 2026-08-08

All probes from the sandbox with a real desktop User-Agent, following redirects.

## Direct fetch

| Source | HTTP | Bytes | Verdict |
|---|---|---|---|
| ZaubaCorp company page | **403** | 5,825 | Blocked |
| ZaubaCorp search | **403** | 5,677 | Blocked |
| **Tofler company page** | **200** | **411,152** | **Real data** |
| MCA portal (viewCompanyMasterData) | **403** | 414 | Blocked (POST + session/captcha) |
| IndiaMART search | 404 | 42,501 | Wrong URL shape; not a usable search |
| Justdial | connection failed | 0 | Blocked at network level |

## Via Jina Reader (does the proxy get past the block?)

| Source | Result |
|---|---|
| ZaubaCorp | `Title: Just a moment...` — Cloudflare "Performing security verification". Jina even emits its own CAPTCHA warning. |
| Tofler | `Title: 403 Forbidden` — nginx. **Jina is blocked where direct fetch succeeded.** |

Two things worth noting. First, Jina is not a universal unblocker — for Tofler it
is strictly worse than fetching directly. Second, both blocked responses return
HTTP 200 through Jina with an error *inside the body*, which is exactly the
silent-failure shape that would poison a pipeline trusting status codes. The
existing soft-404 title guard catches these, which is reassuring.

## What Tofler actually yields (the one that worked)

Officers parse deterministically from an HTML table with headers
`Designation | Name | DIN/PAN | Tenure`. Extracted with pure regex, no LLM:

| Designation | Name | DIN | Tenure |
|---|---|---|---|
| Managing Director | Falguni Sanjay Nayar | 00003633 | 14 years |
| CEO | Falguni Sanjay Nayar | HIDDEN | 8 years |
| CFO | Padmanabhan Ganesh | HIDDEN | 3 years |
| Director | Anita Ramachandran | 00118188 | 11 years |
| Director | Anchit Nayar | 08351358 | 7 years |
| Director | Seshashayee Sampathiyengar Sridhara | 09247644 | 5 years |
| Director | Sanjay Omprakash Nayar | 00002615 | 5 years |
| Director | Milind Shripad Sarwate | 00109854 | 5 years |
| Director | Milan Bhagwandas Khakhar | 00394065 | 11 years |
| Director | Pradeep Parameswaran | 07206780 | 5 years |
| Director | Adwaita Sanjay Nayar | 07931382 | 9 years |
| Additional Director | Dipak Gupta | 00004771 | 1 years |
| Director | Santosh Desai | 01237902 | 2 years |

13 rows, 11 unique DINs, with **designations including CEO and CFO** — the exact
fields asked about. This is a genuinely structured source: no LLM needed to read
it, and the DIN gives a stable identity key that a name string cannot.

Caveats that matter for honesty:
- `DIN/PAN` shows `&lt;HIDDEN&gt;` for CEO/CFO rows (KMP have PAN, not DIN, and Tofler masks it).
- Financials are paywalled (`GET PRO`), so revenue is not available here.
- Tenure is a duration, not an appointment date, and there is no cessation column —
  so this supports "currently listed" but not a verified cessation history.

## Consequences for the design

1. **Zauba and MCA cannot be adapters.** Both are hard-blocked; building them
   would ship code that always fails. MCA's real integration path is the
   existing `registry/indiaAdapter.ts`, not portal scraping.
2. **Tofler is worth a deterministic adapter**, fetched directly (not via Jina),
   parsed by regex. It answers the officer question better than any page we have.
3. **Directories (IndiaMART/Justdial) are not reachable** and their value was
   always masked phone numbers. Not worth building.
4. Robots/ToS: **checked, and the path we need is explicitly allowed.**
   `tofler.in/robots.txt` for `User-agent: *` contains:
   - `Allow: /*/company/*`
   - `Allow: /*/company/*/directors*`
   while disallowing the paid/paywalled and account areas (`/companyinfo/*`,
   `/buycompanyreport`, `/researchreport?cin=*`, `/plus/*`, `/exim*`, ...).
   Our target URL is `/<slug>/company/<CIN>`, which matches an `Allow` rule and
   no `Disallow`. There is no `Crawl-delay` directive.

   Notable: `GPTBot` and `MJ12bot`/`YandexBot`/`Amazonbot` are fully disallowed,
   while `OAI-SearchBot` and `ChatGPT-User` are allowed. They clearly think about
   automated access deliberately, which is another reason to stay on the allowed
   path, identify honestly, cache aggressively, and keep volume to one request
   per company.

   The Jina 403 is therefore not a ToS signal — it is Tofler blocking a
   third-party proxy's datacenter range. Direct fetch is both permitted and the
   only thing that works.

5. Reproducibility: the company page was re-fetched successfully (HTTP 200,
   411,152 bytes, officer table present) on a second request, so the first
   success was not a fluke.

## Tofler adapter ground truth (measured, for the parser)

**URL is CIN-addressed; the slug is decorative.** All three of these returned the
identical 411,152-byte page:

- `/nykaa/company/L52600MH2012PLC230136`
- `/company/L52600MH2012PLC230136`
- `/x/company/L52600MH2012PLC230136`

That is the property the adapter needs: given a CIN (which GLEIF supplies), the URL
is deterministic and no name-to-slug guessing is required. Use `/company/<CIN>` —
shortest, and still matches the `Allow: /*/company/*` rule.

**Officer table markup:**

```html
<section id="people-module">
  <table>
    <thead><tr><th>Designation</th><th>Name</th><th>DIN/PAN</th><th>Tenure</th></tr></thead>
    <tbody>
      <tr><td>Director </td>
          <td class="flex-col gap-8"><a href="/anita-ramachandran/director/00118188">Anita Ramachandran</a>
              <div class="badge success"> <div></div> Shareholder </div></td>
          <td>00118188</td><td>11 years</td></tr>
      <tr><td>Ceo </td>
          <td class="flex-col gap-8">Falguni Sanjay Nayar</td>
          <td>&lt;HIDDEN&gt;</td><td>8 years</td></tr>
```

Parser requirements this dictates:
- Scope to `id="people-module"` — the page has other tables.
- The name cell may or may not be an `<a>`; KMP rows are plain text.
- Strip the `<div class="badge">Shareholder</div>` that lives *inside* the name cell,
  or the name becomes "Anita Ramachandran Shareholder".
- Designation arrives title-cased oddly (`Ceo`, not `CEO`) and with trailing space.
- `DIN/PAN` is `&lt;HIDDEN&gt;` for KMP rows — must not become a literal identifier.

**Registered-details block also parses**, from a label/value sequence:

| Field | Value |
|---|---|
| CIN | L52600MH2012PLC230136 |
| PAN | AABCF9661J |
| Incorporation | 2012, 14.3 years |
| Company Email | `nykaacompanysecretary[at]nykaa[dot]com` |
| Paid up Capital | ₹ 286.2 Cr |
| Authorised Capital | ₹ 325.0 Cr |
| AGM | Aug 2025 |
| Type | Public |

Two notes. The **company email is obfuscated** as `[at]`/`[dot]` — it must be
de-obfuscated before it reaches the email harvester, which would otherwise never
match it. And `nykaacompanysecretary@nykaa.com` is a genuinely useful corporate
mailbox that does not appear anywhere on Nykaa's own website.

What is NOT available: financials are behind `Details available with Tofler Pro
subscription`, and there is no cessation/appointment-date column — only a tenure
duration. So this source supports "currently listed as" and must not be presented
as a verified appointment history.
