/**
 * Hosted web search, used only when the self-hosted SearXNG instance is unreachable.
 *
 * Why this exists
 * --------------
 * The provider ladder in `aiProvider.ts` made *inference* survive an outage. Grounding
 * did not: every grounded feature calls `runSearchQueries` first, and that talked to
 * exactly one SearXNG instance behind the user's ngrok tunnel. Measured while trying
 * to demonstrate the working Groq rung — the run never reached a model:
 *
 *   LocalAiError: Local AI stack unreachable ... Failing leg: SearXNG web search
 *
 * So a free, healthy inference path was undemonstrable because of a dependency one
 * layer below it. This module removes that single point of failure with the same
 * shape of answer the rest of the pipeline already consumes.
 *
 * Why SearXNG stays first
 * ----------------------
 * It is free, unmetered and under the user's control; Tavily's free tier is a finite
 * monthly credit pool. Preferring the hosted service would spend a scarce resource to
 * replace an abundant one. So this is strictly a fallback: it runs when SearXNG
 * returns nothing at all, never in preference to it.
 */

import { RESULTS_PER_QUERY, SearchResult } from "./selfHostedAi";

const TAVILY_ENDPOINT = "https://api.tavily.com/search";

/**
 * 15s, tighter than the 20s SearXNG allows.
 *
 * The tunnel is on a home connection and deserves patience; Tavily is a hosted API
 * on the same continent as the sandbox and answered in about a second when probed.
 * A slow hosted search here is a failing hosted search, and the caller has already
 * spent SearXNG's timeout budget before reaching this point.
 */
export const HOSTED_SEARCH_TIMEOUT_MS = 15_000;

/** Raised for any hosted-search failure. Never escapes `runSearchQueries`. */
export class HostedSearchError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "HostedSearchError";
  }
}

/** True when a key is configured; the fallback is skipped entirely otherwise. */
export function isHostedSearchConfigured(): boolean {
  return (process.env.TAVILY_API_KEY ?? "").trim().length > 0;
}

/**
 * One hosted query, normalized to `SearchResult`.
 *
 * Tavily's `results[]` carries `title`, `url` and `content`, which is the same triple
 * SearXNG yields, so nothing downstream (`selectSnippets`, `formatSearchResults`,
 * `fetchTopPages`) needs to know which engine answered. That was the deciding factor
 * in choosing it over engines that return only links.
 */
export async function hostedSearch(query: string): Promise<SearchResult[]> {
  const key = (process.env.TAVILY_API_KEY ?? "").trim();
  if (!key) throw new HostedSearchError("TAVILY_API_KEY is not set");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HOSTED_SEARCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(TAVILY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: key,
        query,
        max_results: RESULTS_PER_QUERY,
        search_depth: "basic",
      }),
      signal: controller.signal,
    });
  } catch (err) {
    const aborted = controller.signal.aborted;
    throw new HostedSearchError(
      aborted
        ? `hosted search timed out after ${HOSTED_SEARCH_TIMEOUT_MS}ms`
        : "hosted search request failed",
      err,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new HostedSearchError(`hosted search returned HTTP ${res.status} — ${body.slice(0, 200)}`);
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch (err) {
    throw new HostedSearchError("hosted search returned a non-JSON body", err);
  }

  const raw = (body as { results?: unknown })?.results;
  if (!Array.isArray(raw)) {
    throw new HostedSearchError("hosted search response had no results array");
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
