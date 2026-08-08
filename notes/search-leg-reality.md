# What the search leg actually returns — measured 2026-08-08

## Two real bugs found and fixed

**1. Anchored heading regex.** `^#{1,3}\s+\[` discarded every result when Bing
rendered them as a numbered list (`2.   ## [Title](url)`). Fixed by allowing an
optional list prefix.

**2. Truncation destroyed every search body — the bigger bug.** `jinaFetch`
applied `headAndTail` (2,600 head + 2,600 tail) to *all* pages. Bing emits about
**2,750 characters of navigation chrome before the first organic result**, so the
head budget ended ~150 chars before the results began, and the tail landed in the
footer. The parser received a body full of links with no headings and reported a
clean zero. Search pages now bypass truncation via `jinaFetch(url, { fullBody: true })`.

Before/after on the same three queries:

| Query | Before | After |
|---|---|---|
| `Nykaa contact email phone` | empty (0) | ok (5) |
| `Nykaa justdial indiamart tradeindia listing` | 1 junk result | ok (5) |
| `FSN E-Commerce Ventures tofler directors` | empty (0) | ok (5) |

**3. Base64 padding.** Bing's `u=a1<base64>` redirect payloads are unpadded;
`Buffer.from(b64, "base64")` silently truncated the tail of every decoded URL.
Now explicitly padded, and Bing's own relative nav targets are dropped.

## The uncomfortable finding: Bing's result quality is poor for our purpose

Parsing now works, but look at what comes back:

- `Nykaa contact email phone` → homepage, Nykaa Fashion, a cosmetics category
  page, a desktop-homepage landing page, Wikipedia. **Not the contact page.**
- `Nykaa justdial indiamart tradeindia listing` → returns the *identical* five
  Nykaa storefront URLs. None of the named directories appear at all.
- `FSN E-Commerce Ventures tofler directors` → **flowershopnetwork.com, foxsports.com,
  Fox Sports Networks Wikipedia.** Bing matched the acronym "FSN" and returned
  entirely unrelated companies.

This matters for the design. The old 68af2aa1 prompts named IndiaMART, Justdial
and Tofler on the assumption that naming a source in a query surfaces it. Against
this search backend that assumption is false — keyword-stuffed source names are
ignored, and legal-entity names degrade into acronym matches on foreign companies.

Worse, result 3 is the dangerous shape: a confident, well-formed set of URLs for
the *wrong company*. Feeding that to an extractor invites contamination of exactly
the kind already found in the Economic Times record for boAt.

## Consequence

Directory/registry sources should be reached by **constructing their URLs directly**
(Tofler's `/<slug>/company/<CIN>` is deterministic once the CIN is known from GLEIF)
rather than by asking a search engine to find them. Search stays useful as a
*discovery* fallback for the company's own domain, not as a router to specific
third-party sources.

This also means the parallel passes should be organised by **source adapter**, not
by query text — each pass owns a fetch strategy it can verify, instead of hoping a
query lands.
