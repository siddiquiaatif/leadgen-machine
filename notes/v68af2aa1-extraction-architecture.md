# How extraction worked at version 68af2aa1

Read from git (`git show 68af2aa1:...`), 08 Aug 2026. Commit dated Sun 02 Aug
2026, message: "Post-wipe close-out... 534 tests pass, tsc clean."

## The single structural difference

At 68af2aa1 these files **did not exist**:
`hostedSearch.ts`, `selfHostedAi.ts`, `localAiJson.ts`, `aiProvider.ts`,
`groqAi.ts`, `openRouterAi.ts`, `contactHarvest.ts`, and any Jina/Tavily module.
(Verified: `git ls-tree 68af2aa1 server/` matches none of those names.)

There was **no retrieval layer at all**. Both features called one function:
`invokeLLM` from `server/_core/llm.ts` — the Manus built-in LLM — with
`model: "gemini-3-flash-preview"` and `tools: [{ type: "web_search" }]`.

That is the whole answer to "why did it pull data from the web": the app never
fetched anything. It asked a frontier model with **provider-side web search** to
go and look. Google's own search index and crawler did the retrieval.

## Find Contact Info (contactEnrichment.ts, 253 lines)

`enrichLeadContacts(lead)`:

1. **Three parallel research passes**, each an independent `invokeLLM` with
   `web_search`, each a long natural-language brief:
   - Pass 1 — general contact details. Explicitly named sources: official site
     contact page, Google Business/Maps, IndiaMART, Justdial, TradeIndia,
     Sulekha, Yellow Pages, industry directories, Facebook/Instagram business
     pages. Instruction: report every COMPLETE email and phone with exact
     source; if a directory shows a masked number, **skip it and keep searching
     other sources**.
   - Pass 2 — management/decision-makers. Named: LinkedIn company + people
     pages, website about/team, MCA/Zauba Corp/Tofler registry records, news,
     directories.
   - Pass 3 — exhaustive role-mailbox sweep. "First identify its real official
     website domain, then search for every departmental and role email published
     anywhere on that domain or in registry filings" — enumerating info@,
     contact@, sales@, support@, legal@, hr@, careers@, accounts@, admin@ — plus
     every phone/landline/mobile/WhatsApp in header, footer, contact page,
     **branch pages**.
2. Each pass told to prefix its reply `FOUND:` or `NOT_FOUND:` — a cheap
   self-report used to set `anyFound`.
3. **Fourth call**: structured extraction over the concatenated prose notes,
   `max_tokens: JSON_MAX_TOKENS`, no web search — pure distillation to JSON.
4. Strict validators (`isValidEmail`, `isValidPhone`, `isValidName`) drop masked
   or placeholder values. `MASK_PATTERN = /[x*•#]{2,}/i` catches `98XXXXXX21`;
   `HIDDEN_WORDS` catches hidden/redacted/withheld/etc.

So: 4 LLM calls, 3 with provider-side search.

## Extract Verified Info (verifiedExtraction.ts, 599 lines)

Same shape, two research passes instead of three:

1. **Pass A — founder/current-director resolution.** Demanded the *distinction*
   between founder and who runs it TODAY, with appointment years, and explicit
   exclusion of resigned directors ("If the founder is still the current
   director, say so explicitly"). Named MCA / Zauba Corp / Tofler / IndiaFilings
   for Indian entities. Also asked for profile facts: primary line of business
   quoted from the registry activity/NIC description or objects clause,
   head-office city with state and country, employee band, registry company
   class.
2. **Pass B — currently-working channels.** Emails and phones "published and
   actively in use right now", preferring the company's own domain, flagging
   anything that looks outdated or belongs to a closed branch.
3. Both passes accept `priorFindings` — the Find Contact Info output — so
   Extract Verified **built on** enrichment rather than repeating it.
4. **Distillation call** with a detailed field contract: `companyDomain`,
   `legalName`, `industry` (2-5 words, derived from what the notes say, never
   from the company name alone), `location`, `companySize` (band, else registry
   class), `people` with `role` strictly `founder|current|both` and a rule to
   emit ONE entry with `both` rather than duplicating a person.

Guard: if no notes came back and there were no prior findings, it threw
"Verified extraction failed — no research data available. Run Find Contact Info
first." Failure was explicit, not silent.

## Why it out-retrieved the current pipeline

| | 68af2aa1 | Now |
|---|---|---|
| Retrieval | Google's index, via provider-side `web_search` | 9 guessed URLs on the apex domain, 5 kept |
| Sources reachable | anything indexed — directories, LinkedIn, registry aggregators, news, social | pages we can guess the URL of |
| Page content seen | model saw search results directly | 5,200 chars head+tail per page |
| Query formulation | model reformulated adaptively per pass | fixed path list |
| Cost | ~90,775 tokens per provider-side search (measured earlier this project) | a few thousand tokens |
| Provider | Manus built-in, metered | Groq/OpenRouter free tiers |

The current design cannot reach IndiaMART, Justdial, LinkedIn or a registry
aggregator, because reaching them requires *searching*, and there is no search —
only URL guessing. That is the entire regression, and it was a deliberate trade:
the built-in LLM was quota-exhausted (HTTP 412) and the user's explicit
requirement is not to use it unless they switch to it manually.

## What is genuinely better now

Not a like-for-like loss. The old version had real weaknesses the current one fixed:

- **No provenance.** The old pipeline recorded a `source` string the *model wrote*.
  It could not prove any value appeared in fetched text. `contactHarvest.ts` now
  attaches the URL a value was literally seen on.
- **No deliverability evidence.** `deliverability.ts` (MX, null-MX, SPF, DMARC,
  provider detection) did not exist at 68af2aa1.
- **No registry adapters.** The 21 adapters under `server/registry/` are all newer.
  The old prompts *named* Zauba/Tofler and hoped the model would read them; there
  was no structured registry call.
- **Fabrication surface.** A model asked to "search hard" and report emails, whose
  only check is a regex, can emit a plausible `info@company.com` that no page
  carries. The current harvester cannot do that by construction.

## The lesson for the rebuild

The old version proves the *breadth* problem is a search problem, not a prompt
problem. Its three-pass design — general contacts, management, exhaustive role
mailbox sweep — is a good decomposition worth keeping. What it lacked was any way
to verify what came back.

The synthesis: keep the current pipeline's provenance and verification, and
restore breadth by giving it real search or real registry calls. The registry-first
design in `full-detail-extraction-design.md` is the free half of that; a genuine
search API (or Jina's search endpoint working from production, where it is not
sandbox-blocked) is the other half.
