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
 */

import { getSetting } from "./db";

export const DEFAULT_AI_BASE_URL = "https://leadline.ngrok-free.app";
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

/** Which half of the stack a failure came from. */
export type AiLeg = "search" | "model";

export const LEG_LABEL: Record<AiLeg, string> = {
  search: "SearXNG web search",
  model: "Ollama model",
};

/** Endpoint each leg actually talks to, so the user can curl the same URL. */
export function legEndpoint(baseUrl: string, leg: AiLeg): string {
  const base = trimTrailingSlash(baseUrl);
  return leg === "search" ? `${base}/search/search` : `${base}/ollama/v1/chat/completions`;
}

export function legFailureMessage(leg: AiLeg, endpoint: string): string {
  return `${LOCAL_AI_UNREACHABLE} Failing leg: ${LEG_LABEL[leg]} (${endpoint}).`;
}

/** SearXNG is a local index hit; 20s is already generous. */
export const SEARCH_TIMEOUT_MS = 20_000;
/** Local models are slow: a 8B model on laptop CPU/GPU can take a minute+. */
export const CHAT_TIMEOUT_MS = 120_000;
/** Sized for the six short product fields, per the user's confirmation. */
export const CHAT_MAX_TOKENS = 2000;
/** Results kept per query before dedupe. */
export const RESULTS_PER_QUERY = 5;

export interface SearchResult {
  title: string;
  url: string;
  content: string;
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
    throw new LocalAiError(
      aborted ? `${what} timed out after ${timeoutMs}ms` : `${what} request failed`,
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
  let failures = 0;
  const cleaned = queries.map(q => q.trim()).filter(Boolean);

  for (const query of cleaned) {
    try {
      const results = await searxngSearch(baseUrl, query);
      for (const r of results) {
        const key = r.url.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(r);
      }
    } catch {
      failures++;
    }
  }

  if (cleaned.length > 0 && failures === cleaned.length) {
    throw new LocalAiError(
      "every SearXNG query failed",
      undefined,
      "search",
      legEndpoint(baseUrl, "search"),
    );
  }
  return merged;
}

/** POSTs an OpenAI-compatible chat completion to the local Ollama endpoint. */
export async function ollamaChat(
  baseUrl: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number = CHAT_MAX_TOKENS,
): Promise<string> {
  const res = await fetchWithTimeout(
    `${trimTrailingSlash(baseUrl)}/ollama/v1/chat/completions`,
    {
      method: "POST",
      headers: tunnelHeaders({
        "Content-Type": "application/json",
        // Ollama ignores the value; it exists so OpenAI client libraries and
        // proxies that require an auth header do not reject the request.
        Authorization: "Bearer ollama",
      }),
      body: JSON.stringify({ model, temperature: 0.3, max_tokens: maxTokens, messages }),
    },
    CHAT_TIMEOUT_MS,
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
  const content = (body as { choices?: { message?: { content?: unknown } }[] })
    ?.choices?.[0]?.message?.content;
  const text = typeof content === "string" ? content : "";
  if (!text.trim()) {
    throw new LocalAiError("Ollama chat returned empty content", undefined, "model", chatEndpoint);
  }
  return text;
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

/** Renders search results into the compact block sent to the model. */
export function formatSearchResults(results: SearchResult[]): string {
  if (results.length === 0) return "";
  return results
    .map((r, i) => `[${i + 1}] ${r.title || "(untitled)"}\nURL: ${r.url}\n${r.content}`)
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
    // Tiny prompt with a tiny budget: this is a reachability check, not a sample.
    const reply = await ollamaChat(
      baseUrl,
      model,
      [
        { role: "system", content: "/no_think Reply with the single word OK." },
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
