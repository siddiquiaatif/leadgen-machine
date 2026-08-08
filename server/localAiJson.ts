/**
 * Shared plumbing for running the app's structured AI features on the user's
 * self-hosted stack (Jina Reader + Ollama) instead of the metered built-in LLM.
 *
 * The built-in path had two affordances this module has to replace, because the
 * local stack offers neither:
 *
 * 1. `response_format: json_schema` guaranteed the reply's shape. Ollama's native
 *    `/api/chat` has no schema enforcement, so the contract moves into the prompt
 *    and the *validation* moves into `validate()`. Treating the reply as
 *    untrusted is not defensive padding here — an 8B model will happily return
 *    `{"emails": "none found"}` where a schema would have forced an array, and
 *    every caller downstream indexes into these fields.
 *
 * 2. `tools: [{ type: "web_search" }]` let the model search the web itself. There
 *    is no tool support, so grounding becomes explicit: run the queries against
 *    Jina Reader first, then hand the snippets over as text. This is a real change in
 *    character, not just transport — the model can no longer choose follow-up
 *    queries based on what it read, so the query sets below have to be broad
 *    enough up front.
 *
 * One repair retry is allowed for unparseable JSON. Not more: on a ~7 tok/s box
 * each attempt is tens of seconds of the user's afternoon, and a model that
 * ignored the contract twice is not going to honour it on the third ask.
 */

import {
  CHAT_MAX_TOKENS,
  CHAT_TIMEOUT_MS,
  LocalAiEmptyAnswerError,
  fetchTopPages,
  formatPageBodies,
  formatSearchResults,
  getAiConfig,
  getLastSearchEngine,
  ollamaChat,
  parseLocalAiJson,
  runSearchQueries,
  selectSnippets,
  type PageBody,
  type SearchEngine,
  type SearchResult,
} from "./selfHostedAi";

/**
 * Sentence appended to every system prompt that expects JSON.
 *
 * Deliberately repeats "no markdown fences" even though `parseLocalAiJson`
 * strips them: a fenced reply costs tokens that the answer needed, and at this
 * throughput that is the difference between a complete object and a truncated
 * one.
 */
export const JSON_CONTRACT =
  `Return ONLY a single JSON object. No prose before or after it, no markdown fences, no explanation, no comments. Every key listed below must be present. When you have no value for a field, return an empty string "" or an empty array [] — an empty field is correct, a guess is not.`;

export interface LocalJsonOptions<T> {
  /** Task instructions. The JSON contract is appended automatically. */
  system: string;
  /** The evidence/payload half of the prompt. */
  user: string;
  /**
   * Coerces an unknown parsed value into `T`, or returns null when the reply is
   * structurally unusable. This is the replacement for JSON-schema enforcement,
   * so it should coerce generously and reject only what cannot be salvaged.
   */
  validate: (parsed: unknown) => T | null;
  maxTokens?: number;
  /**
   * Per-call abort ceiling. Defaults to CHAT_TIMEOUT_MS, which is sized for the
   * six short product fields.
   *
   * Any caller asking for materially more output than that must raise this, or it
   * gets aborted mid-generation. That was the "Add & Extract failed" bug: a
   * 3000-token extraction measured at 110-150s against a 120s ceiling, failing
   * nondeterministically depending on prompt size and GPU load.
   */
  timeoutMs?: number;
  /** Used only in log lines, to make a failure attributable to a feature. */
  label: string;
  /**
   * Tenant this call is being made on behalf of.
   *
   * Threaded through every rung so provider keys resolve per-tenant (the user's
   * own Groq/OpenRouter key when they supplied one) and so each usage row can be
   * attributed to the account that caused it. Optional because system paths —
   * cron jobs, health probes — have no owning user and legitimately fall back to
   * the platform key.
   */
  userId?: number | null;
}

/**
 * Runs one JSON-returning call against the local model, with a single repair
 * retry when the reply will not parse or fails validation.
 *
 * Throws `LocalAiEmptyAnswerError` for a reachable-but-useless reply and lets
 * `LocalAiError` (tunnel down) propagate untouched, preserving the existing
 * distinction between "your laptop is off" and "your model answered badly".
 */
export async function localJsonCall<T>(opts: LocalJsonOptions<T>): Promise<T> {
  const { baseUrl, model } = await getAiConfig();
  const maxTokens = opts.maxTokens ?? CHAT_MAX_TOKENS;
  const timeoutMs = opts.timeoutMs ?? CHAT_TIMEOUT_MS;
  const system = `${opts.system}\n\n${JSON_CONTRACT}`;

  let lastRaw = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const messages =
      attempt === 0
        ? [
            { role: "system" as const, content: system },
            { role: "user" as const, content: opts.user },
          ]
        : [
            { role: "system" as const, content: system },
            { role: "user" as const, content: opts.user },
            { role: "assistant" as const, content: lastRaw.slice(0, 4000) },
            {
              role: "user" as const,
              content:
                "That reply was not valid JSON matching the required keys. Output the same information again as a single valid JSON object and nothing else.",
            },
          ];

    const raw = await ollamaChat(baseUrl, model, messages, maxTokens, timeoutMs);
    lastRaw = raw;
    const parsed = parseLocalAiJson<unknown>(raw);
    if (parsed !== null) {
      const validated = opts.validate(parsed);
      if (validated !== null) return validated;
    }
    if (attempt === 0) {
      console.warn(`[${opts.label}] reply failed JSON validation (${raw.length} chars) — retrying once`);
    }
  }

  throw new LocalAiEmptyAnswerError(
    `${opts.label}: local model did not return usable JSON after a repair retry (last reply ${lastRaw.length} chars)`,
  );
}

export interface GroundingResult {
  /** Formatted snippet block ready to paste into a prompt; "" when nothing found. */
  snippets: string;
  /** The results actually handed to the model (already capped). */
  chosen: SearchResult[];
  /** Everything search returned, before the cap. */
  all: SearchResult[];
  /** True when search produced at least one result. */
  foundOnWeb: boolean;
}

/**
 * Runs a query set through Jina Reader and prepares the grounding block.
 *
 * `limit` is exposed because the right cap is feature-specific: six snippets is
 * plenty for six short product fields, but contact discovery legitimately needs
 * to see more pages because the phone number might only appear on the tenth one.
 */
export async function groundWithSearch(
  queries: string[],
  nameHint: string,
  limit?: number,
): Promise<GroundingResult> {
  const { baseUrl } = await getAiConfig();
  const all = await runSearchQueries(baseUrl, queries);
  const chosen = selectSnippets(all, nameHint, limit);
  return {
    snippets: formatSearchResults(chosen),
    chosen,
    all,
    foundOnWeb: all.length > 0,
  };
}

/**
 * Grounding that additionally reads the BODIES of the most promising pages.
 *
 * Kept separate from `groundWithSearch` deliberately: snippet-only grounding is
 * the right trade for cheap short-answer features (product details, outreach
 * copy), and paying for page fetches there would slow them down for no gain.
 *
 * Extraction is the opposite case, and the numbers are the argument. Measured on
 * the reference company: search snippets carried 1,853 characters and yielded
 * zero emails and zero phone numbers, while relevance-windowed page bodies
 * carried 8,963 characters containing 3 emails, 12 phone numbers and 9 director
 * names. The thin extraction output was a missing-input problem, not a
 * prompt-wording problem — no rewording recovers facts that were never in the
 * prompt.
 *
 * Page failures are absorbed (403 from datacenter IPs and credit paywalls are
 * routine), so this degrades to `groundWithSearch` behaviour instead of failing.
 */
export async function groundWithPages(
  queries: string[],
  nameHint: string,
  snippetLimit?: number,
  pageLimit?: number,
): Promise<GroundingResult & { pages: PageBody[]; pageText: string }> {
  const { baseUrl } = await getAiConfig();
  const all = await runSearchQueries(baseUrl, queries);
  const chosen = selectSnippets(all, nameHint, snippetLimit);

  let pages: PageBody[] = [];
  try {
    // Candidates are drawn from the FULL result set rather than the snippets that
    // reached the prompt: a registry page can rank poorly as a snippet while
    // being the single most useful body to read.
    pages = await fetchTopPages(all, pageLimit);
  } catch {
    // fetchTopPages already absorbs per-page errors; this guards the unexpected
    // so grounding degrades rather than throwing.
    pages = [];
  }

  return {
    snippets: formatSearchResults(chosen),
    chosen,
    all,
    foundOnWeb: all.length > 0,
    pages,
    pageText: formatPageBodies(pages),
  };
}

/** Cites only the results that actually reached the prompt. */
/**
 * Cites only the results that actually reached the prompt, naming the engine that
 * served them.
 *
 * The engine label defaults to whatever `runSearchQueries` last recorded rather than
 * being a required argument, so existing callers keep working and cannot accidentally
 * pass a stale value. It is overridable for tests.
 */
export function citeSources(
  chosen: SearchResult[],
  all: SearchResult[],
  engine: SearchEngine = getLastSearchEngine(),
): string {
  if (chosen.length === 0) return "";
  const extra = all.length > chosen.length ? ` (top ${chosen.length} of ${all.length})` : "";
  const engineLabel = engine === "jina" ? "Jina web search" : engine === "hosted" ? "hosted web search" : "web search";
  return `Grounded in ${chosen.length} web result${chosen.length === 1 ? "" : "s"} via ${engineLabel}${extra}:\n${chosen
    .map(r => `- ${r.title || r.url} (${r.url})`)
    .join("\n")}`;
}

/* ---------- coercion helpers used by the per-feature validators ---------- */

export function asString(value: unknown, maxLen = 4000): string {
  if (typeof value === "string") return value.trim().slice(0, maxLen);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

export function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  // A model asked for an array sometimes returns a single object, or a comma
  // string. Both are recoverable and dropping them loses real findings.
  if (value && typeof value === "object") return [value];
  if (typeof value === "string" && value.trim()) {
    const parts = value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
    return parts.length > 1 ? parts : [value.trim()];
  }
  return [];
}

/** Reads `{value, source}`-shaped items, tolerating a bare string instead. */
export function asValueSource(item: unknown, fallbackSource: string): { value: string; source: string } | null {
  if (typeof item === "string") {
    const value = item.trim();
    return value ? { value, source: fallbackSource } : null;
  }
  if (item && typeof item === "object") {
    const rec = item as Record<string, unknown>;
    const value = asString(rec.value ?? rec.email ?? rec.phone ?? rec.number ?? rec.address, 320);
    if (!value) return null;
    return { value, source: asString(rec.source ?? rec.sourceUrl ?? rec.url, 300) || fallbackSource };
  }
  return null;
}

export function asInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number.parseInt(asString(value), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}
