# Diagnosis: Add & Extract / Find Contact Info failing (04 Aug 2026)

## Root cause (confirmed from logs, not inferred)
`.manus-logs/networkRequests.log` captured the exact error:

    LLM invoke failed: 412 Precondition Failed –
    {"code":9,"message":"your account has hit a usage exhausted"}
    at invokeLLM (server/_core/llm.ts:415)

devserver.log shows `LLM request retry 1..4/4 after status 412` — the Forge
built-in LLM quota is exhausted, so EVERY call through `invokeLLM` fails.
Retries make it worse (4 retries x each of several parallel calls).

Product addition works because `generateProductDetails()` was already migrated
to the self-hosted stack (SearXNG + Ollama). Everything else still uses
`invokeLLM` -> built-in Forge -> 412.

## Call sites still on invokeLLM (must migrate)
server/aiEngine.ts
- discoverLeads()            line ~168  (json_schema)
- researchAndScoreLead()     line ~234  (json_schema)  <-- "AI Research"
- generateOutreach()         line ~295  (json_schema)
- generateFollowUps()        line ~356  (json_schema)
- generateMeetingRequest()   line ~407  (plain text)
- generateReplySuggestion()  line ~435  (json_schema)
server/contactEnrichment.ts
- enrichLeadContacts() line ~157 (3 parallel web_search calls) + ~179 (json_schema)
  <-- "Find Contact Info"
server/verifiedExtraction.ts
- extractVerifiedInfo() lines ~338, ~363 (web_search) + ~388 (json_schema)
  <-- "Add & Extract" / verified extraction

## The working reference path (server/selfHostedAi.ts)
- getAiConfig() -> {baseUrl, model} read from app_settings every call
  (settings keys: self_hosted_ai_base_url, self_hosted_ai_model)
  defaults: https://unfilled-coastal-donation.ngrok-free.dev , qwen3:8b
- runSearchQueries(baseUrl, queries[]) -> SearchResult[] via SearXNG
  /search/search?q=..&format=json ; sequential (box handles 1 req at a time);
  tolerates partial failure, throws only on total wipeout
- selectSnippets(results, name, limit=6) -> ranks own-domain first, caps at 6
- formatSearchResults(results) -> compact numbered block
- ollamaChat(baseUrl, model, messages, maxTokens=2000) -> string
  native /ollama/api/chat with think:false, stream:false,
  options:{temperature:0.3,num_predict}
- parseLocalAiJson<T>(text) -> strips <think> blocks + fences, JSON.parse or null
- Errors: LocalAiError (unreachable, names failing leg) /
  LocalAiEmptyAnswerError (200 but empty = token budget)
- CHAT_TIMEOUT_MS=120_000, measured box speed ~7.1 tok/s

## Key constraints to respect when migrating
1. NO built-in-LLM fallback. User wants a down tunnel to be loud, not papered
   over by metered inference. (Also the quota is dead anyway.)
2. Local model has NO tools/web_search support -> replace `tools:[{web_search}]`
   with explicit runSearchQueries() grounding, same as product details.
3. Local model has NO json_schema response_format -> must prompt for JSON and
   parse with parseLocalAiJson, then coerce/validate field by field.
4. Sequential, not parallel: the box serves one request at a time. The old code
   fired 2-3 invokeLLM calls in parallel (Promise.allSettled) — that must become
   sequential or it just queues and times out.
5. ~7 tok/s means big JSON schemas are too slow. Keep output fields minimal and
   snippets capped.
6. Existing sanitizers/validators in contactEnrichment.ts and
   verifiedExtraction.ts must be kept — they are what stop fabricated contacts.

## Full-suite status after migration (verified)
- typecheck: clean
- vitest: 620 passed, 4 failed. All 4 failures are in `ukAdapter.test.ts` and
  `indiaAdapter.test.ts`, in describe blocks named "live integration" — they call
  the real upstream registry APIs.
- Diagnosed with a throwaway timing probe (since removed):
  * Companies House: http=200 but took **9.5s** — under the adapter's own 15s
    timeout, but the test-level 5s vitest timeout fires first.
  * data.gov.in: fetch failed after 10.5s — upstream is down/unreachable right now.
- Conclusion: sandbox-network/upstream conditions, NOT our code, and unrelated to
  the LLM migration. Same suites failed at the previous checkpoint too.
- Deliberately NOT "fixed" by loosening timeouts: these tests are meant to prove the
  adapters work against the real registers. Muting them would hide real breakage.

## Live end-to-end verification BLOCKED: tunnel is offline
Configured stack (from DB settings):
- baseUrl: https://unfilled-coastal-donation.ngrok-free.dev
- model: qwen3:8b
- search leg: {baseUrl}/search/search
- model leg: {baseUrl}/ollama/api/chat

Probe results:
- `testConnection()` hangs past 120s.
- curl search leg: http=000 after 25s (no response)
- curl model leg: http=000 after 40s (no response)
- DNS resolves fine (both A and AAAA records present) -> not a DNS problem
- Forcing IPv4 also fails to connect
- Control: https://example.com -> 200. So the sandbox's general internet is fine.
- ngrok.com itself also unreachable from sandbox (http=000)

Interpretation: cannot fully distinguish two causes from this side:
 (a) the user's ngrok tunnel / laptop stack is simply not running right now, or
 (b) sandbox egress to ngrok endpoints is blocked.
Either way, the migrated code cannot be exercised against the real model from here.
MUST ask the user to bring the stack up (or confirm it is up) before claiming the
two flows work end to end. Do NOT claim live verification that did not happen.

Mocked-transport tests DO pass (620 green), which proves prompt/parse/validation
wiring, but NOT that qwen3:8b at ~7 tok/s returns usable JSON for the bigger
enrichment + extraction prompts. That is the specific risk still unverified.
