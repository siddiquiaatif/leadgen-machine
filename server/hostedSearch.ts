/**
 * Free web grounding via Jina Reader (r.jina.ai).
 *
 * Why this replaces Tavily
 * -----------------------
 * Tavily's free tier is a finite monthly credit pool that exhausts and returns
 * HTTP 403, breaking every grounded feature until the month resets. Jina Reader
 * is genuinely free, requires no API key, and converts any URL to clean markdown
 * text — the same format the rest of the pipeline already consumes.
 *
 * How it works
 * ------------
 * When Jina Reader is unavailable, we build a curated set of public URLs from the
 * company's own data (website field, Wikipedia slug, Datanyze profile) and fetch
 * each one through `https://r.jina.ai/<url>`. The response is clean markdown that
 * the LLM can use as grounding, returned as `SearchResult[]` so nothing downstream
 * needs to change.
 *
 * Rate limits
 * -----------
 * Jina Reader has no hard rate limit for reasonable usage. We cap concurrent
 * fetches at 3 and limit each to 15 s to stay well within polite usage.
 */

import { RESULTS_PER_QUERY, SearchResult } from "./selfHostedAi";

export const HOSTED_SEARCH_TIMEOUT_MS = 15_000;

/** Raised for any Jina-fetch failure. Never escapes `runSearchQueries`. */
export class HostedSearchError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "HostedSearchError";
  }
}

/**
 * Always true — Jina Reader needs no configuration.
 * Kept as a function so call-sites that check `isHostedSearchConfigured()` before
 * calling `runJinaGrounding()` continue to compile without changes.
 */
export function isHostedSearchConfigured(): boolean {
  return true;
}

const JINA_READER_BASE = "https://r.jina.ai/";
const JINA_TIMEOUT_MS = HOSTED_SEARCH_TIMEOUT_MS;

/**
 * How much of a fetched page we keep.
 *
 * Critically this budget is split between the HEAD and the TAIL of the document,
 * because the two regions carry different, equally necessary evidence:
 *   - head: company description, leadership copy, page title
 *   - tail: the FOOTER, which is where registered address, corporate identifiers
 *           (CIN/VAT/LEI), switchboard numbers and support mailboxes live
 *
 * A head-only cap (the previous behaviour) silently deleted every footer on any
 * page longer than the budget, which is precisely where the target data sits.
 */
const HEAD_BUDGET = 2600;
const TAIL_BUDGET = 2600;

/**
 * A Jina response shorter than this is not a real page: it is a block page, an
 * interstitial, or an error body. Observed live on `freshworks.com/contact/`,
 * which intermittently returned ~120 chars instead of its real ~12,000.
 * Treating these as outright failures frees the slot for a page that has content.
 */
const MIN_USEFUL_PAGE = 400;

/**
 * Conventional paths that carry contact and legal-entity data, ordered by how
 * reliably they carry it. Kept deliberately short: each entry costs one fetch.
 *
 * `/imprint` and `/impressum` matter for EU entities, where law requires the
 * registered name, address, phone and company number on that exact page.
 */
const CONTACT_PATHS = [
  "/contact",
  "/contact-us",
  "/contact/",
  "/about",
  "/about-us",
  "/imprint",
  "/impressum",
  "/legal",
];

/**
 * Keep the informative head and the footer-bearing tail, dropping the middle.
 * Short documents are returned whole.
 */
function headAndTail(text: string): string {
  if (text.length <= HEAD_BUDGET + TAIL_BUDGET) return text;
  const head = text.slice(0, HEAD_BUDGET);
  const tail = text.slice(-TAIL_BUDGET);
  return `${head}\n\n[...middle of page omitted...]\n\n${tail}`;
}

/**
 * Fetch one URL through Jina Reader and return it as a `SearchResult`.
 * Returns `null` on any failure so the caller can skip it silently.
 */
async function jinaFetch(url: string): Promise<SearchResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), JINA_TIMEOUT_MS);
  try {
    const res = await fetch(`${JINA_READER_BASE}${encodeURIComponent(url)}`, {
      headers: {
        "Accept": "text/plain",
        "User-Agent": "LeadLine/1.0 (company-research-bot)",
        "X-Return-Format": "markdown",
      },
      signal: controller.signal,
      redirect: "follow",
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length < MIN_USEFUL_PAGE) return null;
    // Extract title from the first "Title: ..." line Jina inserts
    const titleMatch = /^Title:\s*(.+)$/m.exec(text);
    const title = titleMatch ? titleMatch[1].trim() : url;
    // Strip Jina metadata header lines to get clean content
    const content = text
      .replace(/^(Title|URL Source|Published Time|Markdown Content):[^\n]*\n/gm, "")
      .trim();
    return { title, url, content: headAndTail(content) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build a curated list of intelligence URLs for a company name + website.
 *
 * Ordering reflects where verifiable CONTACT data actually lives, which is not the
 * same as where company trivia lives:
 *
 * 1. The company's own contact/about/imprint pages — the only first-party source
 *    for support mailboxes, switchboard numbers and registered addresses.
 * 2. The company's homepage — footer usually repeats the above.
 * 3. Wikipedia — good for leadership names, never for contact details.
 *
 * Guessed Datanyze/Tracxn slugs were removed: they 404 on most companies, and
 * because the caller caps total fetches, each dead guess displaced a live
 * first-party page. Verified against Ather Energy, whose stored extraction summary
 * explicitly blamed "404 pages from Wikipedia and Datanyze".
 */
export function buildCompanyUrls(companyName: string, website?: string): string[] {
  const urls: string[] = [];
  if (website && /^https?:\/\//i.test(website)) {
    // Normalise to an origin so path joining cannot double up slashes.
    let origin = "";
    try {
      origin = new URL(website).origin;
    } catch {
      origin = website.replace(/\/+$/, "");
    }
    // Contact-bearing pages first — this is the data the pipeline exists to find.
    for (const path of CONTACT_PATHS) {
      urls.push(`${origin}${path}`);
    }
    // Homepage last of the first-party set: its footer repeats contact data, but
    // dedicated contact pages carry more of it.
    urls.push(origin);
  }
  urls.push(`https://en.wikipedia.org/wiki/${encodeURIComponent(companyName.replace(/\s+/g, "_"))}`);
  return urls;
}

/**
 * Grounding fallback: fetch curated public URLs via Jina Reader.
 *
 * `queries` is the original search-query list; we use it only to extract the
 * company name hint (first query) when no explicit name is passed. The actual
 * "search" is replaced by direct URL fetches, which are more reliable and faster
 * than scraping a search engine.
 *
 * Returns `SearchResult[]` in the same shape as Jina Reader returns, so nothing
 * downstream needs to change.
 */
export async function hostedSearch(
  query: string,
  companyName?: string,
  website?: string,
): Promise<SearchResult[]> {
  const name = companyName || query.split(/\s+/).slice(0, 3).join(" ");
  const urls = buildCompanyUrls(name, website);
  return fetchFirstLive(urls, RESULTS_PER_QUERY);
}

/**
 * Convenience wrapper: given a company name and optional website, fetch
 * grounding content directly without going through the query-based path.
 * Used by the enrichment pipeline when it already knows the company identity.
 */
export async function groundCompanyViaJina(
  companyName: string,
  website?: string,
): Promise<SearchResult[]> {
  const urls = buildCompanyUrls(companyName, website);
  return fetchFirstLive(urls, RESULTS_PER_QUERY);
}

/**
 * Walk `urls` in priority order, in small concurrent waves, until `want` pages
 * have been retrieved successfully.
 *
 * Why waves rather than one fixed slice: most candidate contact paths do not exist
 * on any given site (a company has `/contact` OR `/contact-us`, rarely both), so a
 * fixed `slice(0, 4)` would spend its whole budget on 404s and return nothing —
 * the exact failure recorded for Ather Energy. Waves let dead paths be skipped and
 * replaced by later candidates while still bounding total requests.
 */
async function fetchFirstLive(urls: string[], want: number): Promise<SearchResult[]> {
  const WAVE = 3; // concurrent fetches — polite, and Jina has no hard limit
  const MAX_ATTEMPTS = 9; // hard ceiling on requests per grounding call
  const results: SearchResult[] = [];
  const candidates = urls.slice(0, MAX_ATTEMPTS);

  for (let i = 0; i < candidates.length && results.length < want; i += WAVE) {
    const wave = candidates.slice(i, i + WAVE);
    const settled = await Promise.allSettled(wave.map(u => jinaFetch(u)));
    for (const outcome of settled) {
      if (outcome.status === "fulfilled" && outcome.value) {
        results.push(outcome.value);
      }
    }
  }
  return results.slice(0, want);
}

/**
 * Search the web via Jina Reader wrapping Bing search.
 *
 * Bing search via r.jina.ai is confirmed working and returns clean markdown with
 * titles, URLs, and snippets. Google is blocked by Jina for anonymous access.
 *
 * Returns SearchResult[] in the same shape as Jina Reader returns.
 */
export async function searchViaJina(query: string): Promise<SearchResult[]> {
  const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
  const result = await jinaFetch(bingUrl);
  if (!result) return [];

  // Parse the markdown to extract individual search results
  // Bing via Jina returns lines like: ## [Title](url)\nSnippet text
  const lines = result.content.split("\n");
  const results: SearchResult[] = [];
  let i = 0;
  while (i < lines.length && results.length < RESULTS_PER_QUERY) {
    const line = lines[i].trim();
    // Match markdown link headings: ## [Title](url) or ## [**Title**](url)
    const headingMatch = /^#{1,3}\s+\[([^\]]+)\]\(([^)]+)\)/.exec(line);
    if (headingMatch) {
      const rawTitle = headingMatch[1].replace(/\*\*/g, "").trim();
      const rawUrl = headingMatch[2];
      // Skip Bing tracking URLs and ads
      if (rawUrl.startsWith("https://www.bing.com/ck/") || rawUrl.startsWith("http://www.bing.com/ck/")) {
        // Extract the real URL from the Bing redirect if possible
        const uParam = /[?&]u=a1([A-Za-z0-9+/=]+)/.exec(rawUrl);
        let realUrl = rawUrl;
        if (uParam) {
          try {
            realUrl = Buffer.from(uParam[1], "base64").toString("utf-8");
          } catch { /* keep rawUrl */ }
        }
        // Collect snippet from next non-empty line
        let snippet = "";
        let j = i + 1;
        while (j < lines.length && !lines[j].trim().startsWith("#")) {
          const t = lines[j].trim();
          if (t && !t.startsWith("[") && !t.startsWith("!")) { snippet = t; break; }
          j++;
        }
        if (rawTitle && snippet) {
          results.push({ title: rawTitle, url: realUrl, content: snippet });
        }
      } else if (rawUrl.startsWith("http")) {
        let snippet = "";
        let j = i + 1;
        while (j < lines.length && !lines[j].trim().startsWith("#")) {
          const t = lines[j].trim();
          if (t && !t.startsWith("[") && !t.startsWith("!")) { snippet = t; break; }
          j++;
        }
        if (rawTitle && snippet) {
          results.push({ title: rawTitle, url: rawUrl, content: snippet });
        }
      }
    }
    i++;
  }
  return results;
}
