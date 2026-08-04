/**
 * Client for the user's self-hosted AI stack: SearXNG for web search and Ollama
 * for generation, both reached through one ngrok tunnel.
 *
 * Why this exists as its own module rather than another rung in the provider
 * router: this stack is not a hosted API with an SLA. It is a laptop behind a
 * tunnel, so it is either reachable or it is not, and the user explicitly wants
 * the failure to be loud rather than silently absorbed by a paid fallback. Every
 * failure mode here — DNS, timeout, non-200, unparseable body — collapses to one
 * message the user can act on: start the tunnel.
 *
 * Two details are specific to this deployment and easy to lose:
 *
 * 1. ngrok's free tier serves an HTML interstitial to anything that looks like a
 *    browser, which would turn every JSON parse into a mystery. The
 *    `ngrok-skip-browser-warning` header suppresses it, so it goes on *every*
 *    request to the base URL, not just the chat call.
 * 2. Qwen3 emits a `<think>...</think>` monologue before its answer unless the
 *    prompt opens with `/no_think`. We send that prefix and still strip think
 *    blocks defensively, because the prefix is a soft request the model can
 *    ignore and a leaked block would break JSON.parse.
 *
 * A third detail, learned from probing the live stack rather than from docs: the
 * OpenAI-compatible route (`/v1/chat/completions`) does NOT inline the monologue
 * in `content`. It returns it in a separate `message.reasoning` field and leaves
 * `content` empty until the reasoning finishes. So a budget that is too small
 * produces HTTP 200, `finish_reason: "length"`, and an empty string — a
 * *successful* response carrying no answer. That is a token-budget problem, not a
 * connectivity problem, and conflating the two sends the user to restart a tunnel
 * that was never broken.
 *
 * Which is why generation now uses Ollama's NATIVE `/api/chat` route instead.
 * `/no_think` in the prompt is only a soft hint that Qwen3 measurably ignored —
 * every probe still came back with a reasoning payload, and on a ~7 tok/s box that
 * monologue was three quarters of the wait (a 405-token reply: 1548 chars of
 * reasoning vs 554 chars of answer). The native route accepts `think: false`,
 * which disables reasoning at the engine level rather than asking politely. The
 * OpenAI-compatible route has no equivalent knob, so the trade — losing `/v1`
 * portability — buys the only thing that made this feature usable.
 */

import { getSetting } from "./db";
import { hostedSearch, isHostedSearchConfigured } from "./hostedSearch";

/**
 * Fallback used only when nothing is stored in app_settings. The user's ngrok
 * domain has already changed once (`leadline.ngrok-free.app` was abandoned), so
 * treat this as a convenience default, not a fact — Settings is the real source.
 */
export const DEFAULT_AI_BASE_URL = "https://unfilled-coastal-donation.ngrok-free.dev";
export const DEFAULT_AI_MODEL = "qwen3:8b";

export const AI_BASE_URL_SETTING = "self_hosted_ai_base_url";
export const AI_MODEL_SETTING = "self_hosted_ai_model";

/**
 * Base failure message. Kept exported and unchanged so existing callers and tests
 * that match on it keep working, but user-facing errors now append which leg of
 * the stack failed — a broken `/ollama` tunnel route and a broken `/search` route
 * need different fixes, and one generic sentence made that undiagnosable.
 */
export const LOCAL_AI_UNREACHABLE =
  "Local AI stack unreachable — make sure start.sh is running on your laptop.";

/**
 * Distinct message for a reachable model that answered with nothing.
 *
 * Deliberately does not mention the tunnel: the request succeeded, so telling the
 * user to check `start.sh` would be actively misleading.
 */
export const LOCAL_AI_NO_ANSWER =
  "Your local model replied but produced no answer — it spent the whole token budget on reasoning. Try again, or use a shorter product name.";

/**
 * Distinct message for a request that was answered too slowly rather than not at
 * all.
 *
 * This existed as a bug for as long as the feature did: an AbortController
 * timeout and a dead tunnel both produced LOCAL_AI_UNREACHABLE, so a model that
 * simply needed more seconds than the ceiling told the user to go restart
 * `start.sh` — advice that cannot fix it and hides the real cause. Timeouts get
 * their own class and their own copy.
 */
export const LOCAL_AI_TIMEOUT =
  "Your local model did not finish in time — this prompt is large for a laptop-class GPU. The tunnel is fine; try again, or reduce how much is being extracted at once.";

/** Which half of the stack a failure came from. */
export type AiLeg = "search" | "model";

export const LEG_LABEL: Record<AiLeg, string> = {
  search: "SearXNG web search",
  model: "Ollama model",
};

/** Endpoint each leg actually talks to, so the user can curl the same URL. */
export function legEndpoint(baseUrl: string, leg: AiLeg): string {
  const base = trimTrailingSlash(baseUrl);
  return leg === "search" ? `${base}/search/search` : `${base}/ollama/api/chat`;
}

export function legFailureMessage(leg: AiLeg, endpoint: string): string {
  return `${LOCAL_AI_UNREACHABLE} Failing leg: ${LEG_LABEL[leg]} (${endpoint}).`;
}

/** SearXNG is a local index hit; 20s is already generous. */
export const SEARCH_TIMEOUT_MS = 20_000;
/**
 * Measured on the user's box: ~7.1 tok/s (200 eval tokens in 28.1s). With
 * reasoning left on, the full product-details prompt blew past 300s. With
 * `think: false` and 6 snippets instead of 15 the answer is only the six fields,
 * so 120s is a deliberate ceiling rather than a guess: if a call needs longer than
 * that, something regressed (reasoning back on, or a much larger prompt) and
 * failing fast surfaces it instead of hiding it behind a five-minute spinner.
 *
 * That reasoning holds for product details and is wrong for everything else. This
 * constant is the DEFAULT ceiling, not the only one. Verified extraction asks for
 * nine keys with nested arrays from a dozen snippets and was measured at 110-150s
 * on the same box, straddling this limit — which is exactly why "Add & Extract"
 * failed while product generation succeeded. Heavier callers pass their own
 * `timeoutMs`; see EXTRACTION_TIMEOUT_MS.
 */
export const CHAT_TIMEOUT_MS = 120_000;
/**
 * Ceiling for the extraction-class calls (verified extraction, contact
 * enrichment).
 *
 * Derived from measurement, not optimism: a 3000-token answer at the observed
 * ~7 tok/s is ~7 minutes of generation in the worst case, and the observed range
 * was 110-150s. 300s covers the measured spread with headroom for a busy GPU
 * while still bounding the wait.
 *
 * Note the platform constraint this does NOT escape: Cloud Run caps a request at
 * 180s, which is why these features run as background jobs the UI polls rather
 * than inline request/response.
 */
export const EXTRACTION_TIMEOUT_MS = 300_000;
/** Sized for the six short product fields, per the user's confirmation. */
export const CHAT_MAX_TOKENS = 2000;
/** Results kept per query before dedupe. */
export const RESULTS_PER_QUERY = 5;
/**
 * Hard cap on snippets handed to the model.
 *
 * Three queries x 5 results was up to 15 snippets, which inflated prompt-eval
 * time and gave the model more text to chew on. Six is enough grounding for six
 * short fields.
 */
export const MAX_SNIPPETS_FOR_MODEL = 6;

export interface SearchResult {
  title: string;
  url: string;
  content: string;
}

/**
 * Which engine produced a result set.
 *
 * Recorded because the citation shown to the user used to hardcode "via self-hosted
 * search", which was a false statement the moment the hosted rung answered. A
 * provenance claim that cannot be wrong is worth more than one that reads nicely.
 */
export type SearchEngine = "searxng" | "hosted";

/**
 * Mutable per-call record of which engine served the last query set.
 *
 * A return-value change would touch every `runSearchQueries` caller and its tests;
 * this keeps the array return shape while letting the one caller that renders a
 * citation ask what happened. Written on every call, so a stale value cannot leak
 * into a later request.
 */
let lastSearchEngine: SearchEngine = "searxng";

/** Engine that served the most recent `runSearchQueries` call. */
export function getLastSearchEngine(): SearchEngine {
  return lastSearchEngine;
}

export interface AiConfig {
  baseUrl: string;
  model: string;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * Thrown for every failure of the local stack.
 *
 * `message` is what the user sees, and it now names the failing leg and its
 * endpoint. `detail` stays server-side for logs.
 */
export class LocalAiError extends Error {
  readonly cause?: unknown;
  readonly leg?: AiLeg;
  readonly detail: string;
  constructor(detail: string, cause?: unknown, leg?: AiLeg, endpoint?: string) {
    super(leg && endpoint ? legFailureMessage(leg, endpoint) : LOCAL_AI_UNREACHABLE);
    this.name = "LocalAiError";
    this.leg = leg;
    this.detail = detail;
    this.cause = cause ?? detail;
  }
}

/**
 * Raised when the model was reachable and returned 200 but no usable content.
 *
 * Separate class so callers can tell "your laptop is off" from "your laptop
 * thought too long", and so it is impossible to accidentally match the
 * unreachable copy in tests.
 */
export class LocalAiEmptyAnswerError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(LOCAL_AI_NO_ANSWER);
    this.name = "LocalAiEmptyAnswerError";
    this.detail = detail;
  }
}

/**
 * Raised when a request to the stack was aborted by our own timeout.
 *
 * Extends LocalAiError so every existing `catch (LocalAiError)` still catches it
 * — the classification is a refinement, not a breaking change — but carries the
 * timeout copy and the elapsed budget so callers can distinguish it with
 * `instanceof` and report something actionable.
 */
export class LocalAiTimeoutError extends LocalAiError {
  readonly timeoutMs: number;
  constructor(detail: string, timeoutMs: number, cause?: unknown, leg?: AiLeg, endpoint?: string) {
    super(detail, cause, leg, endpoint);
    this.name = "LocalAiTimeoutError";
    this.timeoutMs = timeoutMs;
    // LocalAiError's constructor set the unreachable/leg message, which is the
    // wrong diagnosis for a timeout. Override after super().
    this.message = LOCAL_AI_TIMEOUT;
  }
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Reads the base URL and model from app_settings on every call.
 *
 * Deliberately not cached at module load: the whole point of putting these in
 * settings is that the user can repoint the app at a new tunnel URL (ngrok free
 * URLs change) and have the next click use it, without a redeploy.
 */
export async function getAiConfig(): Promise<AiConfig> {
  let baseUrl = DEFAULT_AI_BASE_URL;
  let model = DEFAULT_AI_MODEL;
  try {
    const [baseRow, modelRow] = await Promise.all([
      getSetting(AI_BASE_URL_SETTING),
      getSetting(AI_MODEL_SETTING),
    ]);
    const storedBase = baseRow?.settingValue?.trim();
    const storedModel = modelRow?.settingValue?.trim();
    if (storedBase) baseUrl = storedBase;
    if (storedModel) model = storedModel;
  } catch {
    // A settings-table read failure must not masquerade as an unreachable
    // stack: fall back to defaults, which are the values the user gave us.
  }
  return { baseUrl: trimTrailingSlash(baseUrl), model };
}

/** Headers required on every request to the tunnelled host. */
export function tunnelHeaders(extra?: Record<string, string>): Record<string, string> {
  return { "ngrok-skip-browser-warning": "1", ...extra };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  what: string,
  leg: AiLeg,
  baseUrl: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    const aborted = controller.signal.aborted;
    if (aborted) {
      throw new LocalAiTimeoutError(
        `${what} timed out after ${timeoutMs}ms`,
        timeoutMs,
        err,
        leg,
        legEndpoint(baseUrl, leg),
      );
    }
    throw new LocalAiError(
      `${what} request failed`,
      err,
      leg,
      legEndpoint(baseUrl, leg),
    );
  } finally {
    clearTimeout(timer);
  }
}

export function searchUrl(baseUrl: string, query: string): string {
  return `${trimTrailingSlash(baseUrl)}/search/search?q=${encodeURIComponent(query)}&format=json`;
}

/** One SearXNG query. Returns at most RESULTS_PER_QUERY normalized results. */
export async function searxngSearch(baseUrl: string, query: string): Promise<SearchResult[]> {
  const res = await fetchWithTimeout(
    searchUrl(baseUrl, query),
    { method: "GET", headers: tunnelHeaders({ Accept: "application/json" }) },
    SEARCH_TIMEOUT_MS,
    "SearXNG search",
    "search",
    baseUrl,
  );
  const searchEndpoint = legEndpoint(baseUrl, "search");
  if (!res.ok) {
    throw new LocalAiError(
      `SearXNG search returned HTTP ${res.status}`,
      undefined,
      "search",
      searchEndpoint,
    );
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    throw new LocalAiError("SearXNG search returned a non-JSON body", err, "search", searchEndpoint);
  }
  const raw = (body as { results?: unknown })?.results;
  if (!Array.isArray(raw)) {
    throw new LocalAiError(
      "SearXNG search response had no results array",
      undefined,
      "search",
      searchEndpoint,
    );
  }
  return raw
    .map(item => {
      const r = (item ?? {}) as { title?: unknown; url?: unknown; content?: unknown };
      return {
        title: typeof r.title === "string" ? r.title.trim() : "",
        url: typeof r.url === "string" ? r.url.trim() : "",
        content: typeof r.content === "string" ? r.content.trim() : "",
      };
    })
    .filter(r => r.url.length > 0)
    .slice(0, RESULTS_PER_QUERY);
}

/**
 * Runs several queries and merges their results, deduped by URL.
 *
 * Queries run sequentially on purpose: the user's box serves one request at a
 * time, so firing them in parallel only builds a queue and pushes every request
 * closer to its own timeout.
 *
 * A single query failing is tolerated — partial grounding still beats none. Only
 * a total wipeout (every query failed) is treated as the stack being down.
 */
export async function runSearchQueries(baseUrl: string, queries: string[]): Promise<SearchResult[]> {
  const seen = new Set<string>();
  const merged: SearchResult[] = [];
  const cleaned = queries.map(q => q.trim()).filter(Boolean);

  // Reset per call so a previous hosted fallback cannot mislabel this one.
  lastSearchEngine = "searxng";

  // Run all queries concurrently — the sequential loop was the dominant cost:
  // 6 queries × ~7 s each = ~43 s wall-clock, versus ~7 s when parallel.
  // SearXNG is a hosted service so there is no local-GPU contention to worry about.
  const settled = await Promise.allSettled(cleaned.map(q => searxngSearch(baseUrl, q)));
  let failures = 0;
  for (const outcome of settled) {
    if (outcome.status === "rejected") { failures++; continue; }
    for (const r of outcome.value) {
      const key = r.url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
  }

  // Total SearXNG failure only. A partial failure keeps whatever came back rather
  // than spending hosted-search credit to top it up — the deciding question is
  // "is there any grounding at all", and there is.
  if (cleaned.length > 0 && failures === cleaned.length) {
    const hosted = await runHostedSearchQueries(cleaned);
    if (hosted.length > 0) {
      lastSearchEngine = "hosted";
      return hosted;
    }
    throw new LocalAiError(
      "every SearXNG query failed",
      undefined,
      "search",
      legEndpoint(baseUrl, "search"),
    );
  }
  return merged;
}

/**
 * Runs the same query set through hosted search, absorbing every failure.
 *
 * Returns `[]` rather than throwing on purpose: the caller's contract is already
 * "throw `LocalAiError` naming the SearXNG leg when grounding is impossible", and
 * that error is the one the user can act on — it tells them their tunnel is down and
 * prints the URL to curl. Replacing it with a Tavily error would report the symptom
 * from the wrong layer. So this either improves the outcome or leaves it untouched.
 */
async function runHostedSearchQueries(queries: string[]): Promise<SearchResult[]> {
  if (!isHostedSearchConfigured()) return [];
  console.warn(
    `[search] every SearXNG query failed — falling back to hosted search for ${queries.length} quer${queries.length === 1 ? "y" : "ies"}`,
  );

  const seen = new Set<string>();
  const merged: SearchResult[] = [];
  // Mirror the SearXNG parallelism: hosted search is also a remote API.
  const settled = await Promise.allSettled(queries.map(q => hostedSearch(q)));
  for (let i = 0; i < settled.length; i++) {
    const outcome = settled[i];
    if (outcome.status === "rejected") {
      console.warn(`[search] hosted search failed for "${queries[i]}": ${(outcome.reason as Error).message}`);
      continue;
    }
    for (const r of outcome.value) {
      const key = r.url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
  }
  if (merged.length > 0) {
    console.warn(`[search] hosted search recovered ${merged.length} result(s)`);
  }
  return merged;
}

/**
 * POSTs a chat request to Ollama's native `/api/chat` with reasoning disabled.
 *
 * Native rather than OpenAI-compatible for one reason: `think: false`. See the
 * module header. Consequences of the swap, all handled below:
 *   - options move into an `options` object (`num_predict`, not `max_tokens`)
 *   - the answer is `message.content`, not `choices[0].message.content`
 *   - truncation shows up as `done_reason: "length"`, not `finish_reason`
 *   - `stream: false` is required, or the body is newline-delimited JSON chunks
 */
export async function ollamaChat(
  baseUrl: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number = CHAT_MAX_TOKENS,
  timeoutMs: number = CHAT_TIMEOUT_MS,
): Promise<string> {
  const res = await fetchWithTimeout(
    `${trimTrailingSlash(baseUrl)}/ollama/api/chat`,
    {
      method: "POST",
      headers: tunnelHeaders({
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({
        model,
        messages,
        // Engine-level reasoning kill switch. The whole point of this route.
        think: false,
        stream: false,
        options: { temperature: 0.3, num_predict: maxTokens },
      }),
    },
    timeoutMs,
    "Ollama chat",
    "model",
    baseUrl,
  );
  const chatEndpoint = legEndpoint(baseUrl, "model");
  if (!res.ok) {
    // 404 here is the classic "model not pulled" or "tunnel route missing" case.
    throw new LocalAiError(
      `Ollama chat returned HTTP ${res.status}`,
      undefined,
      "model",
      chatEndpoint,
    );
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    throw new LocalAiError("Ollama chat returned a non-JSON body", err, "model", chatEndpoint);
  }
  const native = body as {
    done_reason?: unknown;
    message?: { content?: unknown; thinking?: unknown };
  };
  const content = native?.message?.content;
  const text = typeof content === "string" ? content : "";
  if (text.trim()) return text;

  // Reachable, 200, but nothing to parse. `thinking` should always be empty now
  // that think:false is set; if it is not, reasoning has crept back in and that is
  // worth naming explicitly in the detail rather than guessing.
  const thinking = native?.message?.thinking;
  const thinkingLen = typeof thinking === "string" ? thinking.length : 0;
  const finish = typeof native?.done_reason === "string" ? native.done_reason : "unknown";
  if (finish === "length" || thinkingLen > 0) {
    throw new LocalAiEmptyAnswerError(
      `Ollama chat returned empty content (done_reason=${finish}, thinking chars=${thinkingLen}, num_predict=${maxTokens})`,
    );
  }
  throw new LocalAiError("Ollama chat returned empty content", undefined, "model", chatEndpoint);
}

/**
 * Removes Qwen3 reasoning blocks.
 *
 * Handles the unterminated case too: when the answer is cut off by max_tokens
 * mid-monologue there is an opening tag with no closing one, and everything
 * after it is reasoning, not answer.
 */
export function stripThinkBlock(text: string): string {
  let out = text;
  let previous: string;
  // Loop so nested/repeated blocks are all removed rather than just the first.
  do {
    previous = out;
    out = out.replace(/<think>[\s\S]*?<\/think>/gi, "");
  } while (out !== previous);
  out = out.replace(/<think>[\s\S]*$/i, "");
  return out.trim();
}

/** Strips markdown fences and any prose around the JSON body. */
export function stripFences(text: string): string {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.search(/[{[]/);
  if (start > 0) t = t.slice(start);
  const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
  if (end >= 0 && end < t.length - 1) t = t.slice(0, end + 1);
  return t.trim();
}

/**
 * Parses a local model's reply into JSON, tolerating think blocks, code fences
 * and surrounding chatter. Returns null when nothing parseable is left.
 */
export function parseLocalAiJson<T>(text: string): T | null {
  const candidate = stripFences(stripThinkBlock(text));
  if (!candidate) return null;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

/** Hostname of a URL, lowercased and without `www.`; "" when unparseable. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Rough guess at the product's own domain from its name, used only to rank
 * results: "Zoho CRM" -> "zohocrm", "zoho". A vendor's own page is worth more
 * than a listicle, so those get promoted above the generic top hits.
 *
 * Intentionally loose. A wrong guess costs nothing — it just fails to match.
 */
export function productDomainHints(productName: string): string[] {
  const words = productName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(w => w.length > 2);
  if (words.length === 0) return [];
  const joined = words.join("");
  const hints = joined === words[0] ? [joined] : [joined, words[0]];
  return hints.filter(Boolean);
}

/**
 * Marks a result as a pricing/plans page.
 *
 * Deliberately narrow: only URL path segments and unambiguous title words, never the
 * snippet body — almost every SaaS page mentions the word "pricing" somewhere, so
 * matching on content would demote the whole result set and change nothing.
 */
export function isPricingPage(result: SearchResult): boolean {
  let path = "";
  try {
    path = new URL(result.url).pathname.toLowerCase();
  } catch {
    path = "";
  }
  if (/(^|[/\-_])(pricing|plans|price|cost|buy|subscribe|pricing-plans)([/\-_]|$)/.test(path)) {
    return true;
  }
  return /\b(pricing|plans? (?:and|&) pricing|price list|cost breakdown)\b/i.test(result.title || "");
}

/**
 * Picks the snippets sent to the model: results whose host looks like the
 * product's own site first, then the remaining results in their original
 * (relevance) order, capped at `limit` — with pricing pages demoted within each
 * group.
 *
 * Order within each group is preserved, so SearXNG's ranking still decides ties.
 *
 * Pricing pages are demoted rather than dropped. They answer "what does it cost",
 * which no field asks, but they are still evidence that the product exists and is
 * commercial — worth having as filler when nothing better was found, and worth losing
 * every tie against an about/product page. Dropping them outright would turn a
 * thin-evidence run into a no-evidence run, which is strictly worse.
 */
export function selectSnippets(
  results: SearchResult[],
  productName: string,
  limit: number = MAX_SNIPPETS_FOR_MODEL,
): SearchResult[] {
  const hints = productDomainHints(productName);
  // Four buckets, best first: own-domain substance, own-domain pricing, third-party
  // substance, third-party pricing. Own-domain still outranks page type, because a
  // vendor's own pricing page at least describes the vendor's own product.
  const ownMain: SearchResult[] = [];
  const ownPricing: SearchResult[] = [];
  const restMain: SearchResult[] = [];
  const restPricing: SearchResult[] = [];
  for (const r of results) {
    const host = hostOf(r.url);
    const isOwn = host.length > 0 && hints.some(h => h.length > 2 && host.includes(h));
    const pricing = isPricingPage(r);
    if (isOwn) (pricing ? ownPricing : ownMain).push(r);
    else (pricing ? restPricing : restMain).push(r);
  }
  return [...ownMain, ...ownPricing, ...restMain, ...restPricing].slice(0, Math.max(0, limit));
}

/** Renders search results into the compact block sent to the model. */
export function formatSearchResults(results: SearchResult[]): string {
  if (results.length === 0) return "";
  return results
    .map((r, i) => `[${i + 1}] ${r.title || "(untitled)"}\nURL: ${r.url}\n${r.content}`)
    .join("\n\n");
}

/* ------------------------------------------------------------------ *
 * Page-body fetching
 *
 * Search snippets are ~150 characters of whatever the engine chose to show.
 * That is why extraction output was thin: the reference output the user is
 * comparing against (12 people with titles and tenure, 9 emails, 13 phones)
 * came from page BODIES, and no amount of prompt engineering recovers text
 * that was never in the prompt.
 *
 * These pages are fetched directly rather than through the tunnel: they are
 * ordinary public web pages, and routing them via the user's laptop would add
 * a hop and consume the one request slot their box serves at a time.
 * ------------------------------------------------------------------ */

/** Per-page ceiling. A contact page that needs longer than this is not worth waiting for. */
export const PAGE_FETCH_TIMEOUT_MS = 12_000;

/**
 * How much text to keep per page.
 *
 * Sized against the measured prompt-eval cost (~1/50s per token, so ~1s per
 * 2000 characters). 4000 chars per page is roughly 2s of prompt-eval — payable
 * for a contact or leadership page, which front-loads the useful content.
 */
export const PAGE_TEXT_LIMIT = 4000;

/**
 * Size of each window kept around a piece of evidence.
 *
 * Windows are the unit we keep instead of the head of the document, because
 * measurement showed the head is navigation. 700 characters is enough to carry a
 * name with its title and appointment year, or an address block with its phone
 * and email, without dragging in the surrounding page furniture.
 */
export const PAGE_WINDOW_CHARS = 700;

/** How many pages to fetch per extraction. Bounded to keep total prompt size sane. */
export const MAX_PAGES_TO_FETCH = 5;

/**
 * Only fetch pages likely to carry contact or leadership detail.
 *
 * Fetching all 28 search results would cost more prompt-eval than it returns in
 * signal. These path fragments are where companies actually put the information,
 * and registry aggregators are included because they are the only sources that
 * distinguish an active director from a resigned one.
 */
const HIGH_VALUE_PATH_HINTS = [
  "contact", "about", "team", "leadership", "management", "board", "directors",
  "who-we-are", "our-story", "people", "company", "profile", "reach-us",
];

const REGISTRY_HOST_HINTS = ["zaubacorp", "tofler", "indiafilings", "mca.gov", "companieshouse", "find-and-update"];

/**
 * Markers that indicate contact or leadership evidence nearby.
 *
 * Used to choose WHICH part of a long page to keep. Measured necessity: keeping
 * the leading 4000 chars of five real pages yielded zero emails and zero phones
 * even though every page contained them, because modern pages open with menus and
 * cart text. The useful sentence on Tofler ("The company has 8 directors - Keyur
 * Bhikhabhai Virani, ...") sits at char 1654 of 22,906.
 */
const EVIDENCE_MARKERS = [
  "@",
  "phone", "tel", "mobile", "e-mail", "email", "contact",
  "director", "founder", "promoter", "chairman", "managing", "ceo", "proprietor",
  "partner", "incorporat", "registered address", "cin", "employees", "headquarter",
];

/** Boilerplate lines that should never win a window. */
const PAGE_NOISE_PATTERNS = [
  /your cart is empty/i,
  /add to cart/i,
  /shipping calculated at checkout/i,
  /accept (all )?cookies/i,
  /subscribe to (our )?newsletter/i,
  /^(shop|search|account|cart|menu|home|loading\.{0,3})$/i,
];

function isNoiseLine(line: string): boolean {
  return PAGE_NOISE_PATTERNS.some(re => re.test(line.trim()));
}

/**
 * Keep the parts of `text` that actually carry evidence, up to `limit` chars.
 *
 * Strategy: score each line by how many evidence markers it contains, take the
 * best-scoring lines, and expand each into a window of surrounding context so a
 * name keeps its title and a "Phone :" label keeps the number on the next line.
 * Overlapping windows are merged, and the result stays in document order so the
 * model reads it as prose rather than as shuffled fragments.
 *
 * When nothing scores (a page with no contact or leadership signal at all), fall
 * back to the head of the document — some grounding beats none.
 */
export function selectRelevantText(text: string, limit: number = PAGE_TEXT_LIMIT): string {
  const clean = (text || "").trim();
  if (clean.length <= limit) return clean;

  const lines = clean.split("\n");
  // Character offset of each line so windows can be cut from the original text.
  const offsets: number[] = [];
  let cursor = 0;
  for (const line of lines) {
    offsets.push(cursor);
    cursor += line.length + 1;
  }

  const scored = lines.map((line, i) => {
    const lower = line.toLowerCase();
    if (isNoiseLine(line)) return { i, score: 0 };
    let score = 0;
    for (const marker of EVIDENCE_MARKERS) {
      if (lower.includes(marker)) score++;
    }
    // A bare digit run is very likely a phone number even with no label.
    if (/\d[\d\s().-]{7,}\d/.test(line)) score += 2;
    // An actual address token beats the word "contact" in a nav bar.
    if (/@[\w-]+\.\w/.test(line)) score += 3;
    return { i, score };
  }).filter(s => s.score > 0);

  if (scored.length === 0) return clean.slice(0, limit);

  scored.sort((a, b) => b.score - a.score || a.i - b.i);

  // Grow windows around the best lines until the budget is spent.
  const ranges: { start: number; end: number }[] = [];
  let budget = limit;
  for (const { i } of scored) {
    if (budget <= 0) break;
    const centre = offsets[i];
    const half = Math.floor(Math.min(PAGE_WINDOW_CHARS, budget) / 2);
    const start = Math.max(0, centre - half);
    const end = Math.min(clean.length, centre + lines[i].length + half);
    // Skip lines already covered by an accepted window — otherwise a dense
    // contact block would consume the whole budget on near-identical windows.
    if (ranges.some(r => centre >= r.start && centre <= r.end)) continue;
    ranges.push({ start, end });
    budget -= end - start;
  }

  // Merge overlaps and restore document order.
  ranges.sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) {
      last.end = Math.max(last.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }

  return merged
    .map(r => clean.slice(r.start, r.end).trim())
    .filter(Boolean)
    .join("\n…\n")
    .slice(0, limit);
}

/**
 * Rank URLs by how likely the page body is to contain what extraction needs.
 * Lower score sorts first. Pure ordering — no network access.
 */
export function pageFetchPriority(url: string): number {
  const lower = (url || "").toLowerCase();
  const host = hostOf(lower);
  const path = lower.slice(lower.indexOf(host) + host.length);
  if (REGISTRY_HOST_HINTS.some(h => host.includes(h))) return 0;
  if (HIGH_VALUE_PATH_HINTS.some(h => path.includes(h))) return 1;
  // A bare homepage is still worth reading — it often carries the phone in a header.
  if (path === "" || path === "/") return 2;
  return 3;
}

/**
 * Strip HTML to readable text.
 *
 * Deliberately a targeted stripper rather than a dependency: script/style/nav
 * removal plus entity decoding covers the pages we care about, and adding a
 * readability library to the deploy image is not justified by the gain.
 */
export function htmlToText(html: string): string {
  return html
    // Remove whole elements whose text is never useful, content included.
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    // Keep block boundaries as newlines so "Name — Title" pairs do not run together.
    .replace(/<\/(p|div|tr|li|h[1-6]|section|article|br)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    // Decode the entities that actually appear in contact details.
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 31 && n < 0x10ffff ? String.fromCodePoint(n) : " ";
    })
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

export interface PageBody {
  url: string;
  title: string;
  text: string;
}

/**
 * Fetch one page and return its readable text, or null on any failure.
 *
 * Failure is never propagated: a 403 from one directory must not fail the whole
 * extraction, because the remaining pages plus the snippets are still useful.
 */
export async function fetchPageText(url: string): Promise<PageBody | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      redirect: "follow",
      headers: {
        // Some sites serve a stub to unknown agents. A plain desktop UA gets the
        // same HTML a human would see, which is the whole point of reading bodies.
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en",
      },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "";
    // A PDF or image body would be megabytes of noise after stripping.
    if (contentType && !/text\/html|application\/xhtml|text\/plain/i.test(contentType)) return null;
    const html = await res.text();
    const text = htmlToText(html);
    if (text.length < 200) return null; // effectively empty (JS-only shell, cookie wall)
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    return {
      url,
      title: titleMatch ? htmlToText(titleMatch[1]).slice(0, 200) : "",
      // NOT a head truncation: see selectRelevantText. Cutting the first 4000
      // chars kept menus and dropped every phone number on real pages.
      text: selectRelevantText(text, PAGE_TEXT_LIMIT),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch the most promising pages from a result set.
 *
 * Unlike the model calls, these run in PARALLEL: they hit unrelated public hosts
 * rather than the user's single-slot GPU box, so concurrency is free here and the
 * wall-clock difference across five pages is substantial.
 */
export async function fetchTopPages(
  results: readonly SearchResult[],
  limit: number = MAX_PAGES_TO_FETCH,
): Promise<PageBody[]> {
  const ranked = [...results]
    .map((r, i) => ({ r, i, score: pageFetchPriority(r.url) }))
    // Stable: equal-priority URLs keep SearXNG's relevance order.
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .slice(0, Math.max(0, limit) * 2) // over-fetch candidates; some will fail
    .map(x => x.r);

  const settled = await Promise.all(ranked.map(r => fetchPageText(r.url)));
  return settled.filter((p): p is PageBody => !!p).slice(0, Math.max(0, limit));
}

/** Renders fetched page bodies into a prompt block, clearly separated from snippets. */
export function formatPageBodies(pages: readonly PageBody[]): string {
  if (pages.length === 0) return "";
  return pages
    .map((p, i) => `[PAGE ${i + 1}] ${p.title || "(untitled)"}\nURL: ${p.url}\n${p.text}`)
    .join("\n\n");
}

export interface LegStatus {
  leg: AiLeg;
  label: string;
  endpoint: string;
  ok: boolean;
  /** Server-side detail, safe to show the owner: they own the machine. */
  detail: string;
  latencyMs: number;
}

export interface ConnectionReport {
  baseUrl: string;
  model: string;
  legs: LegStatus[];
  ok: boolean;
}

/**
 * Probes both legs independently with a trivial workload, so the user can tell a
 * broken search route from a broken model route without creating a product.
 *
 * Sequential, like the real path: the user's box handles one request at a time.
 */
export async function testConnection(): Promise<ConnectionReport> {
  const { baseUrl, model } = await getAiConfig();
  const legs: LegStatus[] = [];

  const searchStart = Date.now();
  try {
    const results = await searxngSearch(baseUrl, "ping");
    legs.push({
      leg: "search",
      label: LEG_LABEL.search,
      endpoint: legEndpoint(baseUrl, "search"),
      ok: true,
      detail: `returned ${results.length} result${results.length === 1 ? "" : "s"}`,
      latencyMs: Date.now() - searchStart,
    });
  } catch (err) {
    legs.push({
      leg: "search",
      label: LEG_LABEL.search,
      endpoint: legEndpoint(baseUrl, "search"),
      ok: false,
      detail: err instanceof LocalAiError ? err.detail : String(err),
      latencyMs: Date.now() - searchStart,
    });
  }

  const modelStart = Date.now();
  try {
    // Probes the same native /api/chat route production calls, so a pass here
    // means the route generation depends on is actually working. With think:false
    // there is no monologue to get through, so a small budget is fine again.
    const reply = await ollamaChat(
      baseUrl,
      model,
      [
        { role: "system", content: "Reply with the single word OK." },
        { role: "user", content: "ping" },
      ],
      32,
    );
    legs.push({
      leg: "model",
      label: LEG_LABEL.model,
      endpoint: legEndpoint(baseUrl, "model"),
      ok: true,
      detail: `${model} replied: ${stripThinkBlock(reply).slice(0, 60) || "(empty after think-strip)"}`,
      latencyMs: Date.now() - modelStart,
    });
  } catch (err) {
    // An empty answer still proves the model is reachable, which is what this
    // probe is for; report it as a pass with the caveat rather than a failure.
    if (err instanceof LocalAiEmptyAnswerError) {
      legs.push({
        leg: "model",
        label: LEG_LABEL.model,
        endpoint: legEndpoint(baseUrl, "model"),
        ok: true,
        detail: `${model} is reachable but returned no answer within the probe budget (${err.detail})`,
        latencyMs: Date.now() - modelStart,
      });
      return { baseUrl, model, legs, ok: legs.every(l => l.ok) };
    }
    legs.push({
      leg: "model",
      label: LEG_LABEL.model,
      endpoint: legEndpoint(baseUrl, "model"),
      ok: false,
      detail: err instanceof LocalAiError ? err.detail : String(err),
      latencyMs: Date.now() - modelStart,
    });
  }

  return { baseUrl, model, legs, ok: legs.every(l => l.ok) };
}
