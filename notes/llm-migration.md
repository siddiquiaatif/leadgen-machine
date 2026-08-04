
## Helper surface confirmed (selfHostedAi.ts)
- getAiConfig() -> { baseUrl, model }  (reads app_settings every call)
- runSearchQueries(baseUrl, queries[]) -> SearchResult[]  (SEQUENTIAL, tolerates partial failure, throws LocalAiError only on total wipeout)
- selectSnippets(results, nameHint, limit=6) -> own-domain first
- formatSearchResults(results) -> "[1] title\nURL:...\ncontent"
- ollamaChat(baseUrl, model, messages, maxTokens=2000) -> string   native /api/chat, think:false
- parseLocalAiJson<T>(text) -> T | null   (strips think blocks + fences)
- LocalAiError (tunnel down, names leg) / LocalAiEmptyAnswerError (200 but no content)
- CHAT_MAX_TOKENS=2000, CHAT_TIMEOUT_MS=120s, MAX_SNIPPETS_FOR_MODEL=6

## Plan: new server/localAiJson.ts
localJsonCall<T>({ system, user, maxTokens, validate }) :
  1. ollamaChat
  2. parseLocalAiJson
  3. if null -> ONE repair retry with a terse "return ONLY JSON" reminder + the bad text
  4. if still null -> LocalAiEmptyAnswerError
  5. validate() maps unknown -> T with per-field coercion (replaces json_schema)
Also: localResearch(baseUrl, queries, nameHint, limit) -> { snippets, results, foundOnWeb }

## Per-flow migration decisions
- enrichLeadContacts: 3 parallel web_search LLM passes -> ONE SearXNG multi-query
  (contact page, directories, management/directors, domain emails) then ONE extraction call.
  Saves 3 LLM round trips; the passes were only doing search anyway.
- extractVerifiedInfo: 2 parallel web_search passes -> ONE SearXNG multi-query
  (leadership/directors, contact channels, registry) + ONE distill call.
  All post-processing (verification, dedupe, promotion) untouched.
- researchAndScoreLead: no web_search originally (pure reasoning) -> keep pure, add
  light SearXNG grounding for companyBackground since local model has weaker world knowledge.
- discoverLeads: was pure knowledge. Local 8b model will hallucinate companies badly.
  Ground it with SearXNG queries built from ICP + user query.
- outreach/followups/meeting/reply: pure generation, no grounding needed. Just swap transport.

## Progress (2026-08-04)
DONE: server/localAiJson.ts created (localJsonCall + groundWithSearch + citeSources + coercers)
DONE: contactEnrichment.ts migrated -> contactResearchQueries(), ENRICHMENT_SNIPPET_LIMIT=12
      3 parallel invokeLLM web_search passes -> 1 SearXNG query set + 1 localJsonCall
      foundOnWeb now = search actually returned results (was model self-report "FOUND:")
      empty search result => returns empty record instead of throwing
DONE: verifiedExtraction.ts migrated -> verifiedResearchQueries(), VERIFIED_SNIPPET_LIMIT=12
      2 parallel web_search passes + 1 distill -> 1 SearXNG set + 1 localJsonCall
      validator accepts flat OR nested `profile` keys (model drifts)
      ALL post-model verification/dedupe/promotion untouched
TODO: aiEngine.ts x6 (discoverLeads, researchAndScoreLead, generateOutreach,
      generateFollowUps, generateMeetingRequest, generateReplySuggestion)
TODO: check leadgenRouter error mapping for LocalAiError/LocalAiEmptyAnswerError
TODO: delete llmJson.ts usage if fully unused; tests; live probe

## Migration status (all 8 call sites moved)
- contactEnrichment.ts (Find Contact Info) -> localJsonCall + SearXNG grounding
- verifiedExtraction.ts (Add & Extract) -> localJsonCall + SearXNG grounding
- aiEngine.ts discoverLeads -> now GROUNDED (was pure world-knowledge recall; unsafe on 8B). 16-snippet budget since 1 snippet may = 1 company. Returns [] when search finds nothing rather than letting model invent.
- aiEngine.ts researchAndScoreLead -> light grounding (2 queries, 6 snippets), search failure tolerated (enhancement not dependency). Label/score band reconciliation added by hand since enum+range were schema-enforced before.
- aiEngine.ts generateOutreach -> localJsonCall, no grounding (lead research fields ARE the evidence)
- aiEngine.ts generateFollowUps -> localJsonCall, dayLabel normalised by regex
- aiEngine.ts generateMeetingRequest -> direct ollamaChat (only free-text endpoint) + stripThinkBlock
- aiEngine.ts generateReplySuggestion -> localJsonCall, sentiment defaults to neutral
- typecheck CLEAN. No non-test invokeLLM call sites remain.

## Outstanding
- server/generateProductDetails.test.ts still mocks invokeLLM -> stale, must check/update
- need tests for localAiJson.ts helpers
- need live probe of the two originally-failing flows

## generateProductDetails.test.ts is STALE (pre-existing, confirmed at 069922d)
Fails identically on the last checkpoint, so NOT caused by this migration.
Root cause: the test was written against the OpenAI-compatible route, but
ollamaChat was later switched to Ollama's NATIVE route:
  - endpoint:  /ollama/v1/chat/completions  ->  /ollama/api/chat
  - response:  {choices:[{message:{content}}]}  ->  {message:{content}}
  - body:      max_tokens  ->  options.num_predict  (+ think:false)
So chatBody() shape no longer matches -> content undefined -> "empty content".
Fix: update the test's chatBody()/assertions to the native shape. The
production code is correct; the test is what drifted.

## Tests (phase 3)
- Repaired generateProductDetails.test.ts to native /api/chat shape: 10/10 pass.
  Also fixed two other stale assertions: /no_think prefix (now think:false) and
  unparseable-output now throws LOCAL_AI_NO_ANSWER not LOCAL_AI_UNREACHABLE.
- New server/localAiJson.test.ts: 19/19 pass. Covers JSON contract, single
  repair retry (and that it stops at 2 attempts), validation-failure retry,
  LocalAiError propagation, never-calls-invokeLLM, all coercion helpers,
  citeSources provenance honesty, discoverLeads grounding (empty search =>
  empty list, model not even consulted), follow-up dayLabel normalisation,
  reply sentiment fallback.
Next: full suite + typecheck, then live probe of the two originally-failing flows.
