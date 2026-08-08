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
import { discoverContactPages, withCorporateSeeds } from "./sitemapDiscovery";
import { findCorporateHostMove } from "./corporateHostRedirect";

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
 * Titles that mean "this page does not exist" despite an HTTP 200 and a large body.
 *
 * Size alone cannot detect these. Measured on boat-lifestyle.com, every guessed path
 * (`/leadership`, `/board-of-directors`, `/team`, ...) returns roughly 28,700 bytes
 * with `Title: 404 Not Found` — seventy times the MIN_USEFUL_PAGE floor, because the
 * body is a full storefront shell wrapped around a "not found" message. Left
 * unchecked, each one occupies a fetch slot AND injects an entire navigation menu
 * into the grounding set, where a model may read shop categories as company facts.
 *
 * Jina surfaces the document title on its first line, which is the cheapest reliable
 * signal available: the site itself is declaring the page missing.
 */
const SOFT_404_TITLE_RE =
  /^\s*(?:404|error\s*404)\b|\b(?:page\s+not\s+found|not\s+found|page\s+doesn'?t\s+exist|page\s+unavailable|we\s+can'?t\s+seem\s+to\s+find)\b/i;

/**
 * True when Jina's `Title:` line declares the page missing.
 * Exported for tests; the live false-positive class this closes is boAt's.
 */
export function isSoft404Title(title: string): boolean {
  return SOFT_404_TITLE_RE.test(title.trim());
}

/**
 * How many sitemap-discovered pages may enter the candidate list.
 *
 * Five is chosen against the fetch ceiling below rather than by taste: enough to
 * carry the top contact, investor, grievance and support pages, while leaving room
 * for the guessed first-party paths and Wikipedia behind them.
 */
const DISCOVERY_LIMIT = 5;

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
  // Officer/board pages. Named people are a first-class extraction target, and these
  // are the only first-party pages that carry a CURRENT board — a company removes a
  // departed director from its own board page, whereas a news article never updates.
  // Verified live: nykaa.com/board-of-directors lists all 11 directors with exact
  // titles. Each costs one fetch slot, and soft-404s are now rejected, so sites that
  // lack these pages pay only the request.
  "/board-of-directors",
  "/leadership",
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
 * True when a page fetched from a contact-ish path carries no contact signal at all.
 *
 * Measured on `www.zomato.com/contact`: HTTP 200, 901 characters, an app-download shell
 * with no address, no mailbox and no telephone number. It passed `MIN_USEFUL_PAGE` and
 * was then handed to the model as though it were contact evidence, which is how a lead
 * ends up with "No phone passed validation" while the real switchboard sits on a
 * different host.
 *
 * Deliberately narrow. It only applies to pages we requested *because* we expected
 * contact data, and it only fires when every signal is absent — an address alone, or a
 * lone mailbox, is enough to keep the page. A general content page is never judged this
 * way, since an about page legitimately carries prose and no phone number.
 */
export function lacksContactSignal(content: string): boolean {
  const hasEmail = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(content);
  // Loose on purpose: any plausible run of dialling digits counts as signal here. This
  // is a triage check, not validation — precision is the harvester's job.
  const hasPhone = /(?:\+\d[\d\s().-]{7,}|\b\d{3}[\s.-]\d{3,4}[\s.-]\d{4}\b|\b\d{10}\b)/.test(content);
  const hasPostal = /\b(?:registered office|corporate office|head office|address|floor|tower|street|avenue|road|sector|pin\s?code|postcode|zip)\b/i.test(content);
  return !hasEmail && !hasPhone && !hasPostal;
}

/**
 * Fetch one URL through Jina Reader and return it as a `SearchResult`.
 * Returns `null` on any failure so the caller can skip it silently.
 */
async function jinaFetch(url: string, opts?: { fullBody?: boolean }): Promise<SearchResult | null> {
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
    // A site declaring its own page missing is authoritative — drop it even though the
    // body is large enough to pass the size floor.
    if (isSoft404Title(title)) return null;
    // Strip Jina metadata header lines to get clean content
    const content = text
      .replace(/^(Title|URL Source|Published Time|Markdown Content):[^\n]*\n/gm, "")
      .trim();
    // Search-engine result pages must not be head/tail truncated. Bing puts ~2,700
    // characters of navigation chrome before the first organic result, so a
    // 2,600-char head budget cut the body off immediately before the results and
    // the tail landed in the footer — the parser then saw a page with links but no
    // headings and reported zero. Content pages still get truncated, because there
    // the goal is token economy rather than completeness.
    return { title, url, content: opts?.fullBody ? content : headAndTail(content) };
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
  const urls = await buildCompanyUrlsWithDiscovery(name, website);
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
  const urls = await buildCompanyUrlsWithDiscovery(companyName, website);
  return fetchFirstLive(urls, RESULTS_PER_QUERY);
}

/**
 * Candidate list built from the site's OWN declared inventory, falling back to
 * path guessing.
 *
 * `buildCompanyUrls` can only produce paths someone thought to list. Sitemap
 * discovery reads what the site actually publishes, which is how
 * `/pages/investor-relations` becomes reachable — the page holding boAt's corporate
 * switchboard numbers and CIN, and one no guess list would contain.
 *
 * Discovered URLs go FIRST because they are known to exist, whereas most guesses
 * 404. Guesses are still appended: a site with no sitemap must keep working, and
 * discovery deliberately only returns same-site pages, so Wikipedia still comes
 * from the guessed set.
 *
 * Failure here is never fatal — an unreachable or malformed sitemap simply leaves
 * the guessed list in place.
 */
export async function buildCompanyUrlsWithDiscovery(
  companyName: string,
  website?: string,
): Promise<string[]> {
  const guessed = buildCompanyUrls(companyName, website);
  if (!website || !/^https?:\/\//i.test(website)) return guessed;

  // A company that renamed and moved its corporate site keeps the consumer brand on the
  // original host, so nothing here looks broken — measured on zomato.com, whose
  // /investor-relations 301s to eternal.com while /contact still returns 200 with a
  // contact-free support form. Probe first: if the corporate identity has moved, the new
  // host's pages are first-party and must outrank anything on the original.
  let relocated: string[] = [];
  try {
    const move = await findCorporateHostMove(website);
    if (move) {
      const onNewHost = buildCompanyUrls(companyName, move.origin).filter(
        u => !/wikipedia\.org/i.test(u),
      );
      let discoveredThere: string[] = [];
      try {
        const rankedThere = await discoverContactPages(move.origin, DISCOVERY_LIMIT);
        discoveredThere = withCorporateSeeds(move.origin, rankedThere, DISCOVERY_LIMIT).map(
          r => r.url,
        );
      } catch {
        discoveredThere = [];
      }
      relocated = [...discoveredThere, ...onNewHost];
    }
  } catch {
    relocated = [];
  }

  let discovered: string[] = [];
  try {
    const ranked = await discoverContactPages(website, DISCOVERY_LIMIT);
    // Seeds are merged in even when the sitemap DID return pages, because a sitemap is
    // an SEO artefact rather than an inventory — absence from it is not evidence a page
    // does not exist. Measured on nykaa.com: 4,356 catalogue URLs listed, zero corporate
    // pages, while `/investor-relations` exists and carries the company secretary's
    // mailbox, the registrar's mailbox, the board line and the CIN.
    discovered = withCorporateSeeds(website, ranked, DISCOVERY_LIMIT).map(r => r.url);
  } catch {
    // Discovery is an enhancement, not a dependency.
    return relocated.length > 0 ? dedupeUrls([...relocated, ...guessed]) : guessed;
  }
  if (discovered.length === 0 && relocated.length === 0) return guessed;

  return dedupeUrls([...relocated, ...discovered, ...guessed]);
}

/** Order-preserving URL dedupe, ignoring trailing slashes and case. */
function dedupeUrls(urls: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    const key = url.replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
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
  // Raised from 9 alongside sitemap discovery. The candidate list now begins with
  // up to DISCOVERY_LIMIT pages known to exist, and at 9 those would have displaced
  // the guessed first-party paths and Wikipedia entirely. 14 keeps every tier
  // reachable while still bounding the work per grounding call.
  const MAX_ATTEMPTS = 14; // hard ceiling on requests per grounding call
  const results: SearchResult[] = [];
  const candidates = urls.slice(0, MAX_ATTEMPTS);

  for (let i = 0; i < candidates.length && results.length < want; i += WAVE) {
    const wave = candidates.slice(i, i + WAVE);
    const settled = await Promise.allSettled(wave.map(u => jinaFetch(u)));
    for (let j = 0; j < settled.length; j++) {
      const outcome = settled[j];
      if (outcome.status !== "fulfilled" || !outcome.value) continue;
      // A page we requested *because* the path promises contact data, which then carries
      // none, is worse than no page: it occupies a result slot and reads to the model as
      // evidence that the company publishes nothing. Only contact-ish paths are judged,
      // so an about page with prose and no phone number still passes.
      if (isContactishUrl(wave[j]) && lacksContactSignal(outcome.value.content)) continue;
      results.push(outcome.value);
    }
  }
  return results.slice(0, want);
}

/**
 * Whether this URL was fetched in the expectation of contact details, which is what
 * makes the absence of any contact signal meaningful rather than merely normal.
 */
export function isContactishUrl(url: string): boolean {
  return /(contact|reach-us|get-in-touch|support|imprint|impressum)/i.test(url);
}

/**
 * Search the web via Jina Reader wrapping Bing search.
 *
 * Bing search via r.jina.ai is confirmed working and returns clean markdown with
 * titles, URLs, and snippets. Google is blocked by Jina for anonymous access.
 *
 * Returns SearchResult[] in the same shape as Jina Reader returns.
 */

/**
 * Outcome of a search attempt.
 *
 * The previous signature returned `SearchResult[]`, which collapsed three very
 * different situations into the same empty array: the fetch failed, the page had
 * no results, or the page had results the parser could not read. That third case
 * was live in production — Bing sometimes renders results as a numbered list
 * (`2.   ## [Title](url)`), and the parser's `^#{1,3}` anchor discarded every one
 * of them while reporting a clean zero.
 *
 * `status` makes the difference legible so a parser regression shows up in logs
 * instead of looking like a company with no web presence.
 */
export type SearchOutcome =
  | { status: "ok"; results: SearchResult[] }
  | { status: "empty"; results: [] }
  | { status: "unreadable"; results: []; linkCount: number }
  | { status: "fetch_failed"; results: [] };

/** Decode a Bing `/ck/a?...&u=a1<base64>` redirect back to the real target. */
function unwrapBingRedirect(rawUrl: string): string {
  if (!/^https?:\/\/www\.bing\.com\/ck\//.test(rawUrl)) return rawUrl;
  const uParam = /[?&]u=a1([A-Za-z0-9+/=_-]+)/.exec(rawUrl);
  if (!uParam) return rawUrl;
  try {
    // Bing uses URL-safe base64 with the padding stripped. Node's Buffer is
    // lenient about a missing final group but silently truncates the last
    // characters, which mangled every decoded URL — so pad explicitly.
    const b64 = uParam[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const decoded = Buffer.from(padded, "base64").toString("utf-8");
    // Bing's own nav links decode to site-relative paths ("/images/search?...").
    // Only absolute results are real destinations.
    return /^https?:\/\//.test(decoded) ? decoded : "";
  } catch {
    return rawUrl;
  }
}

/**
 * Parse Bing-via-Jina markdown into results.
 *
 * Exported for tests: the parser is the fragile part of this path, so it is
 * verified against captured real-world response shapes rather than only through
 * a live call.
 *
 * Deliberately tolerant about where the heading sits on the line. Bing has been
 * observed emitting both `## [Title](url)` and `2.   ## [Title](url)`, and the
 * list-prefixed form is not an edge case — it appeared on a routine query.
 */
export function parseBingMarkdown(markdown: string, limit = RESULTS_PER_QUERY): SearchOutcome {
  const lines = markdown.split("\n");
  const results: SearchResult[] = [];
  const seenUrls = new Set<string>();

  // Heading may be preceded by list numbering/bullets and whitespace.
  const HEADING = /^(?:\s*(?:\d+\.|[-*+]))?\s*#{1,3}\s+\[([^\]]+)\]\(([^)]+)\)/;

  for (let i = 0; i < lines.length && results.length < limit; i++) {
    const m = HEADING.exec(lines[i]);
    if (!m) continue;

    const title = m[1].replace(/\*\*/g, "").trim();
    const url = unwrapBingRedirect(m[2]);
    if (!title || !/^https?:\/\//.test(url)) continue;

    // Drop Bing's own chrome and any redirect we failed to unwrap: a tracking
    // URL is useless downstream because nothing can fetch or cite it.
    if (/^https?:\/\/(?:www\.)?bing\.com\//.test(url)) continue;

    const key = url.replace(/\/+$/, "");
    if (seenUrls.has(key)) continue;

    // Snippet is the first prose line before the next heading. Skip image and
    // link-only lines, which carry no descriptive text.
    let snippet = "";
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (HEADING.test(lines[j])) break;
      if (!t || t.startsWith("[") || t.startsWith("!") || t.startsWith("*")) continue;
      snippet = t;
      break;
    }

    seenUrls.add(key);
    // A result with no snippet is still worth keeping: the URL alone is
    // fetchable, and retrieval matters more than the summary line.
    results.push({ title, url, content: snippet });
  }

  if (results.length > 0) return { status: "ok", results };

  // Nothing parsed. Decide whether the page genuinely had no results or the
  // parser failed, by counting markdown links that look like real destinations.
  const linkCount = (markdown.match(/\]\(https?:\/\//g) || []).length;
  const nonBingLinks = (markdown.match(/\]\((?!https?:\/\/(?:www\.)?bing\.com)https?:\/\//g) || []).length;
  if (nonBingLinks >= 3) return { status: "unreadable", results: [], linkCount };
  return { status: "empty", results: [] };
}

/**
 * Search the web and report how it went.
 *
 * Kept separate from `searchViaJina` so existing array-returning callers do not
 * have to change, while new code can inspect the outcome.
 */
export async function searchViaJinaDetailed(query: string): Promise<SearchOutcome> {
  const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
  const result = await jinaFetch(bingUrl, { fullBody: true });
  if (!result) return { status: "fetch_failed", results: [] };

  const outcome = parseBingMarkdown(result.content);
  if (outcome.status === "unreadable") {
    // Loud on purpose: this means the upstream markup changed and recall is
    // silently dropping. Without this line the failure is invisible.
    console.warn(
      `[search] Bing markdown unreadable for "${query}" — ${outcome.linkCount} link(s) present but 0 parsed. Parser likely stale.`,
    );
  }
  return outcome;
}

export async function searchViaJina(query: string): Promise<SearchResult[]> {
  const outcome = await searchViaJinaDetailed(query);
  return outcome.results;
}
