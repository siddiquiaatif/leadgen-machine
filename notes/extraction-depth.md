# Extraction depth gap vs the built-in model (2026-08-04)

## Status of the stack
Tunnel IS reachable from sandbox now (was simply off earlier, not blocked):
- https://unfilled-coastal-donation.ngrok-free.dev/search?q=..&format=json -> 200 in 1.9s
- https://unfilled-coastal-donation.ngrok-free.dev/ollama/api/tags -> 200 in 2.3s, model qwen3:8b
Header required on every call: `ngrok-skip-browser-warning: 1`
DEFAULT_AI_BASE_URL lives in server/selfHostedAi.ts:49 (overridable via app_settings).

Production logs (manus-webdev-logs) show NOTHING about the extraction failure —
only OAuth init + "Missing session cookie". So the failure surfaced in the UI is
not being logged server-side in production. The UI string seen by the user is
"Verified extraction failed — please try again".

## The benchmark: what the built-in model produced
Source: user attachments pasted_content_5.txt / pasted_content_6.txt
(same lead row, BALAJI WAFERS PRIVATE LIMITED, lead id 330010, extractedAt 1785674524257)

verifiedExtract contained:
- legalName "Balaji Wafers Private Limited", companyDomain balajiwafers.com
- profile: industry "Snack food manufacturing", location "Rajkot, Gujarat, India", companySize ""
- people: 12 entries, each with title, role, since (year), linkedinUrl, source
  e.g. Chandubhai Popatbhai Virani / Founder & Managing Director / both / 1995
       Keyur Bhikhabhai Virani / Whole-time Director (Tech/Automation) / current / 2001
         + linkedin.com/in/keyur-virani-05995817/ + email keyurvirani@hotmail.com
       Mihir Bhikhabhai Virani / 2004 / mihirvirani@balajiwafers.com
       Mahavir Jain / CFO / mahavir.jain@balajiwafers.com
       Kapil Kumar Rathore / Corporate Head-HR/COO / kapil.rathore@balajiwafers.com
       Shantanu Rastogi / Nominee Director (General Atlantic) / 2026
- companyEmails: 5 (eorders@, account@, contact@, hr@ balajiwafers.com, info@isconbalajifoods.com)
- companyPhones: 13 verified (landlines +91-281-2783755/56, mobiles, IndiaMART numbers,
  AICC directory landlines, toll-free 18002009575)
- stats: riskyEmails 9, domainOnlyEmails 9, verifiedPhones 13, people 12
- narrative summary naming founders + General Atlantic 2026 investment

enrichment blob additionally had 15 phones, 7 emails, and a `management` array of
~15+ names incl. Aniruddh Zala (GM), Sameer Chadha (Plant Head), Nikunj Rank
(Purchasing Manager) — i.e. beyond board level.

Sources cited across it: Zauba Corp, Tofler, MCA registry filings, Fortune India,
Forbes, Wikipedia, LinkedIn, IndiaMART, All India Chamber of Commerce (aicc.ind.in),
GIDC Lodhika industrial directory, Officedial, FinalScout, Lead411, BizKonnect,
PotatoPro, Grotal, company website contact/FAQ pages, isconbalajifoods.com.

## What the local path produced (user screenshot, leadg.manus.space/leads/510001)
- "Verified extraction failed — please try again"
- emails found on web: only 2 (contact@balajiwafers.com, account@balajiwafers.com)
- verified phones: only 2 (+91-281-2783755, +91-7069014141)
- NO people/management at all
- AI research score 10 COLD, background text ending in a bare list of 6 search titles

## Root cause of the depth gap (my design error, not model capability)
The migration preserved the built-in model's SHAPE (one call, one big schema) and
only swapped transport, feeding it `formatSearchResults()` SNIPPETS capped at
VERIFIED_SNIPPET_LIMIT = 12.

But `tools:[{type:"web_search"}]` on the built-in path actually FETCHED AND READ
PAGES. A ~150-char SearXNG snippet cannot contain a director's tenure year or a
LinkedIn URL or a director table. So:
  - depth is bounded by INPUT, not by qwen3:8b's ability
  - no amount of prompt tuning recovers fields absent from the input

## Fix design (phase 2)
1. Multi-query fan-out already exists (verifiedResearchQueries, 6 queries) — keep.
2. NEW: actually fetch the top N result pages, strip HTML to text, and feed page
   bodies (chunked) instead of snippets only.
3. NEW: chunked multi-pass extraction — separate small focused calls
   (identity/profile | people | emails+phones) merged in code, instead of one
   3000-token schema an 8B model truncates.
4. Merge/dedupe across passes preserving per-field source attribution.
5. Keep ALL validators: toVerifiedEmail/toVerifiedPhone/verifyEmailDeep/verifyPhone/
   getOrAssess/dedupePeople/isValidName/isValidEmail/isValidPhone, and the
   registry-vs-enrichment provenance boundary.

## Key existing code facts
- server/verifiedExtraction.ts: extractVerifiedInfo(lead, enrichment), 571 lines.
  Throws "Verified extraction failed — no research data available. Run Find Contact
  Info first." when notes empty AND no priorFindings.
  localJsonCall label "verifiedExtraction", maxTokens 3000.
  Post-model layer (unchanged, keep): domainOf, toVerifiedEmail (drops invalid,
  drops confirmed_invalid/hard_invalid), toVerifiedPhone, dedupePeople,
  mapWithConcurrency + EMAIL_VERIFY_CONCURRENCY=6, sort confirmed-first,
  caps: 15 people, 6 emails/phones per person, 40 candidates -> 20 kept.
- server/localAiJson.ts: JSON_CONTRACT, localJsonCall (1 repair retry),
  groundWithSearch(queries, nameHint, limit) -> {snippets, chosen, all, foundOnWeb},
  citeSources, asString/asArray/asValueSource/asInt.
- server/selfHostedAi.ts: getAiConfig(), ollamaChat(baseUrl, model, messages, maxTokens)
  via NATIVE route /ollama/api/chat with think:false and options.num_predict,
  runSearchQueries, selectSnippets, formatSearchResults, parseLocalAiJson,
  CHAT_MAX_TOKENS, LocalAiError (tunnel down) vs LocalAiEmptyAnswerError.

## LIVE PROBE 1 (2026-08-04, snippets-only, current design)
Search: 3 queries -> results returned fast. selectSnippets(.., 12) -> snippet block.
Model call: 110,594 ms (~110s!) for 1701 chars of output. Total test 121s.
Parsed OK. Yield: people 5, emails 2, phones 3.
=> Matches the user's screenshot exactly (2 emails). Confirms snippet-bound depth.
=> ALSO CONFIRMS: qwen3:8b DOES return valid JSON for this size. The "Verified
   extraction failed" is therefore likely a TIMEOUT, not a parse failure:
   one 3000-token call already costs ~110s, and the real extractVerifiedInfo makes
   MORE than one call (research passes + distill) plus email verification.
   Need to check for an HTTP/request timeout ceiling in the deployed path:
   Cloud Run request timeout is 180s (per runtime constraints!) -> a multi-call
   extraction CANNOT fit in one request in production. THIS is the real bug.
NOTE the model also hallucinated/mixed people from rocketreach ("Manoj Manoj",
"Ketan Sharma" as CFO vs benchmark's Mahavir Jain) — snippet-level guessing.

## CRITICAL CONSTRAINT DISCOVERED
Autoscale/Cloud Run: 180s request timeout, 1 vCPU, 512MiB, min-instances=0.
Local model throughput ~7 tok/s => ~110s for ONE 3000-token extraction call.
Therefore: multi-pass deep extraction MUST NOT run inside a single HTTP request.
It needs to be a background/async job with progress, OR heavily reduced per-call
output size, OR both. This reframes phase 2.

## LIVE PROBE 2 (page fetching) — CONTRADICTS my phase-2 assumption
Fetched 4 candidate pages directly:
- balajiwafers.com/pages/contact  200, 2.2s, only 1723 chars of text after strip,
  emails: contact@balajiwafers.com only. phones: 2. (mostly nav boilerplate)
- zaubacorp.com/company/...       403 Cloudflare "Just a moment... Enable JavaScript"
- gidclodhika.com/...            200, 1547 chars, emails account@ + glia gmail
- tofler.in/...                  404 (identifier not in their DB)

=> The rich director tables the built-in model cited (Zauba/Tofler/MCA) are
   Cloudflare-protected or paywalled. Plain fetch CANNOT read them.
   So "just fetch pages" does NOT reproduce the benchmark depth either.
=> The built-in model's advantage was substantially its own PRETRAINED KNOWLEDGE
   of these companies plus a search tool with better access — not something a
   local 8B + SearXNG + plain fetch can replicate faithfully.

## Revised, honest conclusion
Three separate problems, do not conflate:
(A) BUG: extraction fails in production. Likely 180s Cloud Run request timeout,
    because ONE 3000-token local call already takes ~110s. MUST FIX.
(B) DEPTH: cannot fully match the built-in model's 12-people/13-phones output with
    qwen3:8b + snippets + blocked sources. Can improve materially (page fetch for
    fetchable pages, more queries, multi-pass) but should NOT be promised as parity.
(C) HALLUCINATION RISK: local model already invented "Manoj Manoj" as MD and put
    the wrong CFO. Deeper prompting without grounding makes this worse, and this
    data goes into outreach emails. Validators must stay strict.

## ROOT CAUSE CONFIRMED (live run of the real extractVerifiedInfo)
Ran the actual production function against the real stack:
  FAILED after 135,252 ms:
  LocalAiError "Local AI stack unreachable ... Failing leg: Ollama model
  (https://unfilled-coastal-donation.ngrok-free.dev/ollama/api/chat)"

This is NOT the stack being down — probe 1 hit the same endpoint successfully
minutes earlier. It is CHAT_TIMEOUT_MS = 120_000 in server/selfHostedAi.ts:101
firing mid-generation. fetchWithTimeout() aborts and converts the abort into
LocalAiError (the "tunnel down" class), so the UI shows the wrong story entirely:
"Verified extraction failed — please try again" / "stack unreachable" when the
truth is "the model needed longer than 120s".

Timing evidence:
- probe 1, same prompt size, 3000 max tokens: 110,594 ms  (just under the ceiling)
- real path, larger prompt (12 snippets + 6 queries + bigger schema): >120,000 ms
So the feature sits right ON the timeout boundary and fails nondeterministically
depending on prompt size and how busy the box is. That is exactly the reported
"works for product addition, fails for Add & Extract" pattern: product details is
a 6-field/2000-token call (~30-60s), extraction is a 9-key/3000-token call (~110-150s).

### Two distinct defects to fix
1. TIMEOUT TOO TIGHT for the biggest calls, and per-feature rather than global.
   CHAT_TIMEOUT_MS is documented as sized for the *product-details* prompt
   ("Sized for the six short product fields") but is applied to every call.
   => make the timeout per-call, generous for extraction/enrichment.
2. MISLEADING ERROR CLASSIFICATION. An abort-on-timeout must NOT be reported as
   "stack unreachable / start.sh not running". Needs its own error class and its
   own UI message, otherwise every future slow call sends the user to check a
   tunnel that is fine.
Note the async wrapper (startVerifiedExtraction) already returns immediately and
polls status, so Cloud Run's 180s request limit is NOT the blocker for the HTTP
request itself — but a >180s background job on Autoscale can still be killed when
the instance scales to zero. Long generations must therefore also be chunked.
