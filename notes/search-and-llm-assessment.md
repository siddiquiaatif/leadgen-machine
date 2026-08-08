# Can we restore the 68af2aa1 method without the built-in LLM? And is an LLM needed at all?

Author: Manus AI. Date: 08 August 2026.
Everything below is measured from this environment today, not recalled.

## Question 1 — Can the 68af2aa1 method be restored without built-in LLM dependency?

**No, not the method itself.** Its engine was not the prompt; it was Google's
search index, reached through the built-in LLM's provider-side `web_search` tool.
Remove that and the three-pass design has nothing to search with.

I probed every free alternative I could reach. Twelve endpoints, all effectively
dead from a datacenter IP:

| Endpoint | HTTP | What the body actually contained |
|---|---|---|
| `s.jina.ai` | 403 | Blocked — now requires a key |
| `r.jina.ai` wrapping Bing | 403 | Blocked (this **used to work** in this project) |
| `r.jina.ai` wrapping DuckDuckGo | 403 | Blocked |
| `lite.duckduckgo.com` | 202 | "anomaly" x67, "challenge" x13 — bot wall, zero links |
| `html.duckduckgo.com` | 202 | Same wall |
| `mojeek.com` | **200** | "Captcha… Verification required" |
| `searx.be?format=json` | **200** | HTML titled "Verifying your browser…" |
| `search.brave.com` | 429 | Rate-limited |
| `ecosia.org` | 403 | Blocked |
| `priv.au` (SearXNG) | 429 | Rate-limited |
| `startpage.com` | 200 | No usable results |
| `marginalia` | 302 | Redirect |

Two things worth flagging. First, **HTTP 200 means nothing here** — Mojeek and
searx.be both returned 200 with a captcha body, which is exactly the failure mode
that would silently poison a pipeline that trusts status codes. Second,
`r.jina.ai` search-wrapping — the trick the current pipeline was built on — **has
since been blocked**. Direct URL fetch (`r.jina.ai/<url>`) still works fine; only
search-engine wrapping is gone.

So restoring 68af2aa1's breadth requires either a paid search API or the user's
own BYO key. There is no free general web search available. I would rather say
that plainly than propose an architecture that quietly depends on one.

**But the useful half of 68af2aa1 is restorable.** Its real insight was
*decomposition* — three targeted passes (general contacts, management, exhaustive
role-mailbox sweep) instead of one vague request. That decomposition works over
any retrieval source. What changes is what sits underneath it.

## Question 2 — Is an LLM actually required?

I built a complete zero-LLM pipeline and ran it against boAt to find out rather
than speculate: `robots.txt → sitemap → rank pages → fetch → regex harvest →
GLEIF → MX`. **18.5 seconds, 10 pages, zero LLM calls, zero cost.**

### The discovery that changes the design

`robots.txt` declares a sitemap. The sitemap yielded **688 page URLs**. Ranking
them by contact-likelihood put `/pages/investor-relations` at the top — the page
carrying the corporate phones and the CIN, and precisely the URL that path-guessing
can never produce. It also surfaced `/pages/corporate` and
`/pages/global-warranty-support`.

This is deterministic page discovery **without any search engine**. Sitemaps exist
to be read by crawlers, so it is polite, keyless, unlimited, and needs no model.
It replaces the weakest part of the current pipeline outright.

One detail matters: the IR page returned **33,784 characters**, and the phones sit
mid-document. Production truncates to 5,200 head+tail, so it would have fetched
the right page and still missed the data. Harvesting must run on full text, with
truncation applied only to what the model reads.

### What it got right

`CIN U52300MH2013PLC249758`; four corporate mailboxes (`iml.secretarial@`,
`info@`, `careers@`, `grievance.officer@imaginemarketingindia.com`); the IPO
registrar `imagine.ipo@linkintime.co.in`; `+91 22 4918 6200` and `022-6918-1920`.
GLEIF returned LEI `254900MSGKZJLRYIE608`, ACTIVE, jurisdiction IN, `registeredAs`
matching the CIN, the full registered address, FULLY_CORROBORATED, updated
2026-05-05. MX confirmed `imaginemarketingindia.com` on Google Workspace —
proving mail is live despite the parked homepage.

### What it got wrong, and why that is decisive

**53 phone numbers extracted. About 4 are real. Precision ≈ 8%.**

```
1684827062  1684828287  1763545192  1767866639  1684827849 ...
```

Those are **Unix millisecond timestamps** from the IR filing table, stripped of
punctuation into 10-digit runs. `28102025` is a date. `9362102400` and `62102400`
are fragments of `+91-22-6210-2400` mis-split. No regex can separate these from a
real mobile number, because syntactically they are identical — the difference is
entirely in the surrounding context.

**Emails: precision ≈ 40%.** Six of ten belong to boAt's overseas service
partners (`planetadobebe.com.br`, `rameshcorp.com`, `nibit.ae`, `nexuscom.lk`),
listed on the warranty page. Correctly harvested, genuinely real, wrong answers.

**People: zero.** No directors, no KMP, no DINs. Regex has no notion of "this
name holds this office". The manual run found eleven.

### The answer

Deterministic tooling has **excellent recall and poor precision**. The LLM has the
exact inverse — good precision, poor recall (it returned two or three phones from
a page carrying twelve). Neither alone is adequate, and that is a more useful
finding than either "we need the LLM" or "we can drop it".

| Job | Best tool | Cost |
|---|---|---|
| Page discovery | robots.txt + sitemap | free |
| Identity, LEI, CIN, legal address | GLEIF API | free |
| Mail viability | DNS MX | free |
| Literal value extraction | regex harvester | free |
| **Phone vs timestamp discrimination** | **LLM** | small |
| **Own-company vs partner attribution** | **LLM** | small |
| **Name → role → current-officer** | **LLM** | small |
| General web breadth (LinkedIn, directories, news) | paid search or BYO key | not free |

So: **an LLM is not required for finding, but it is required for judging.** Which
is a far cheaper role than the one it holds today. It stops being the retrieval
engine and becomes a classifier over pre-extracted candidates — a few hundred
tokens per lead instead of the 90,775 measured for one provider-side search.

## Recommended architecture

Keep 68af2aa1's three-pass decomposition. Replace its engine.

```
1. GLEIF          → LEI, CIN, legal name, registered address, status   [free, no LLM]
2. sitemap        → 600+ real page URLs, ranked by contact-likelihood  [free, no LLM]
3. fetch          → r.jina.ai on top ~8 ranked pages, FULL text kept   [free, no LLM]
4. harvest        → regex over full text: emails, phones, IDs + URL    [free, no LLM]
5. MX             → grade every candidate domain                       [free, no LLM]
6. LLM classify   → over candidates only, with surrounding context:
                    "is this a phone or a timestamp?"
                    "does this mailbox belong to the company or a partner?"
                    "who is a current director?"                       [cheap]
7. (optional) BYO search key → LinkedIn/directories/news breadth       [user-funded]
```

Steps 1-5 are free, deterministic, and already ~80% built in this codebase
(`gleif.ts`, `contactHarvest.ts`, `deliverability.ts` all exist and work). Step 6
is a small prompt over a short candidate list. Step 7 stays optional, so the app
works at zero cost and improves for users who bring a key.

## What I would not claim

This will not reproduce the manual boAt report. It will not notice that the
Economic Times record was contaminated with an unrelated company's mailbox, and it
will not caveat an EPFO headcount figure. Those were judgement calls across
conflicting sources. Steps 1-6 get the mechanical layer — identifiers, first-party
contacts, officers, deliverability — which is most of what the leads table needs,
and they get it honestly, with a URL behind every value.
