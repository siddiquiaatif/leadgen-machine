# Feature 24: Generate with AI (product auto-fill) — working notes

User request: "Generate with AI" button in the product form → research the entered
product name (websites / public info) and auto-fill description, valueProposition,
and all ICP fields.

## Findings so far
- No web-search API in Manus API Hub (searched: web search, Serper, Bing → none).
- aiEngine.ts already uses `invokeLLM` from `./_core/llm`, has `textContent()` helper (line 4)
  and JSON-schema structured outputs. Products router: `server/leadgenRouter.ts` line 105
  (`products: router({ ... create: protectedProcedure line 108 })`).
- Plan: implement `generateProductDetails(name)` in aiEngine.ts using invokeLLM
  with a JSON-schema response: { description, valueProposition, icpIndustry,
  icpCompanySize, icpJobTitles, icpGeography, confidence/notes }.
  Try a search-grounded model if available (probe /v1/models via scripts/list-models.mjs
  — needs env; .env file does not exist locally, env comes from process env of dev server).
  Fallback: plain LLM knowledge + clearly instruct to infer from name; include any
  known public info about the product/company; if unknown, generate sensible ICP
  based on what the name implies.
- Frontend: ProductsPage.tsx dialog — add "Generate with AI" button next to name field,
  disabled unless name non-empty; on success fill fields (only overwrite empty ones? user
  said auto-fill requirements accordingly — fill all, but keep user-typed values if present?
  Decision: fill only empty fields, show toast "Fields filled — review before saving").
  Actually simpler UX: overwrite all generated fields but leave name untouched; note in toast.
- Tests: mock invokeLLM, assert procedure returns parsed fields; router test with mocked aiEngine.

## Env notes
- ENV.forgeApiUrl = process.env.BUILT_IN_FORGE_API_URL (server/_core/env.ts line 8).
- Shell doesn't have these env vars; dev server does. Can't read .env (doesn't exist).
- tsx -e can't top-level await (cjs). Use a .mts file or wrap in async IIFE.
## CONFIRMED: web_search works
- All proxy models expose `builtin_tools: { web_search }`. Passing `tools: [{ type: "web_search" }]`
  to /v1/chat/completions with model gemini-3-flash-preview performs real web searches
  (verified: found rydload.com). Note: `invokeLLM` types `tools` as function tools —
  pass `tools: [{ type: "web_search" } as any]` or use raw fetch.
- Two-step approach: (1) web_search call → research summary text; (2) structured JSON
  call with response_format json_schema to produce the fields (can't combine
  builtin tools + strict json reliably; safer as two calls).
