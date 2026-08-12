# How "extract well" actually works — measured 09 Aug 2026

## Two different retrieval architectures

### A. Provider-side (what 68af2aa1 uses)
`contactEnrichment.ts:157` passes `tools: [{ type: "web_search" }]` to the Manus
built-in endpoint. The PROVIDER runs the search loop server-side: it issues
queries, reads pages, follows leads, and iterates until it can answer.
- 2 invokeLLM calls total in contactEnrichment (3 parallel research passes + 1 extraction)
- All 10 built-in models advertise web_search=yes
- Cost: metered per call; currently HTTP 412 {"code":9,"message":"your account has hit a usage exhausted"}
- CANNOT be ported. Gemini-direct/Groq/OpenRouter free tiers have no equivalent
  (Gemini's google_search grounding = $35/1000 prompts, deliberately never enabled).

### B. Client-side (what 30662844 built to replace it)
The app runs the retrieval loop itself, then hands text to a model only for
classification. This is why 30662844's verifiedExtraction.ts is 1743 lines vs 599.

## Measured: what client-side retrieval gets with ZERO LLM quota

| Probe | Result |
|---|---|
| DuckDuckGo HTML via r.jina.ai, "Balaji Wafers" contact | HTTP 200, 10,561 bytes, found `contact@balajiwafers.com` |
| balajiwafers.com/contact-us and /contact via Jina | HTTP 200 but 255 bytes = Jina wrapping a 404. Guessed contact paths are unreliable -> this is why sitemapDiscovery.ts exists |
| GLEIF fuzzycompletions "Balaji Wafers" | HTTP 200 -> "BALAJI WAFERS PRIVATE LIMITED" LEI 335800A1WPL3Z6ZKKI74 |
| GLEIF lei-records/335800A1WPL3Z6ZKKI74 | HTTP 200 -> CIN **U15400GJ1995PTC027555**, legalForm YSP9, ACTIVE, address Vajdi (Vad) Kalawad Road, Rajkot, IN-GJ 360021 |
| GLEIF exact-name "Reliance Industries Limited" | 5 records, CIN L17110MH1973PLC019786 |

Conclusion: identity + CIN + registered address + legal status are FREE, keyless,
and need no LLM at all. Officer names/DINs come from the CIN via Tofler/IndiaFilings
adapters (also keyless). The LLM is only needed to CLASSIFY harvested text
(which string is a CEO vs a receptionist), not to FIND it.

## The honest tradeoff
- 68af2aa1 = better extraction, but single-provider dependency that is currently exhausted.
- 30662844 = free/keyless deterministic retrieval, but needed 1100+ extra lines to
  reimplement what web_search did in one parameter.
