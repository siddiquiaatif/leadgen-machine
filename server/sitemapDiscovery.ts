/**
 * Deterministic page discovery via robots.txt and sitemap.xml.
 *
 * Why this exists
 * ---------------
 * The retrieval layer previously *guessed* contact URLs from a fixed path list
 * (`/contact`, `/about`, `/imprint`...). That cannot find a page whose path is not
 * on the list, and real corporate contact data frequently lives somewhere else
 * entirely. Measured against boAt (Imagine Marketing Limited): both corporate
 * switchboard numbers and the CIN sit on `/pages/investor-relations`, a path no
 * reasonable guess list would contain, so guessing returned zero phone numbers.
 *
 * Every free general web-search endpoint is blocked from datacenter IPs (probed
 * 08 Aug 2026: DuckDuckGo, Mojeek, Brave, Ecosia, searx.be, s.jina.ai — all
 * captcha, 403 or 429). Sitemaps are the remaining way to learn a site's real URL
 * inventory, and they are published expressly so crawlers can read them: keyless,
 * unmetered, and polite by design.
 *
 * For boAt this yields 688 real page URLs, from which ranking surfaces
 * `/pages/investor-relations` as the single best contact candidate.
 *
 * Scope
 * -----
 * This finds pages on the company's OWN site only. It is not a search engine and
 * cannot reach LinkedIn, directories or news. That is an accepted limit: first-party
 * pages are the highest-trust contact source, and they are exactly what guessing
 * was missing.
 */

/** Per-request timeout. Sitemaps are static files and respond quickly. */
const SITEMAP_TIMEOUT_MS = 12_000;

/**
 * Jina Reader, used as a fetch fallback rather than a search engine.
 *
 * Many large sites sit behind a CDN (Akamai, Cloudflare) that returns HTTP 403 to a
 * direct request carrying a bot user-agent — including for `robots.txt` and
 * `sitemap.xml`, files whose entire purpose is to be read by bots. Measured on
 * nykaa.com: a direct fetch is 403, the identical URL through Jina Reader is 200.
 *
 * Without this fallback, discovery silently returns nothing for exactly the large
 * companies most likely to be researched, and the caller cannot tell "no sitemap"
 * apart from "we were blocked".
 */
const JINA_READER = "https://r.jina.ai/";

/**
 * Ceiling on sitemap documents fetched per company. Large stores split their
 * inventory across dozens of child sitemaps; we only need the page-bearing ones.
 */
const MAX_SITEMAP_FETCHES = 6;

/** Hard ceiling on URLs collected, so a huge catalogue cannot exhaust memory. */
const MAX_URLS = 5_000;

/**
 * Contact-likelihood ranking, highest first.
 *
 * `investor` scores just below `contact` because investor-relations pages carry
 * registrar contacts, the company secretary's mailbox, registered address and
 * statutory identifiers — denser verified data than a customer contact form,
 * which often has no address at all.
 */
const RANK_RULES: Array<[RegExp, number]> = [
  // Anchored to a path SEGMENT, not a substring. A bare /contact/i also matches
  // `/dp/red-contact-lenses`, and on nykaa.com eight contact-lens product pages
  // scored 100 and displaced every real contact page in the fetch budget.
  [/\/contact(-?us|-?info)?\/?$/i, 100],
  [/\/(contact|contact-us|contactus)(\/|\?|$)/i, 100],
  [/\/[^/]*investor[^/]*(\/|\?|$)/i, 95],
  /**
   * Board and leadership pages, ranked just below investor pages.
   *
   * These are the highest-value source for named officers, because a company edits
   * its own board page when a director leaves — no other free source is self-updating
   * in that way. Verified live: nykaa.com/board-of-directors carries all 11 directors
   * with their exact titles, matching its FY26 filings.
   *
   * `\b` around `board` prevents matching `keyboard`, `surfboard`, `snowboard` —
   * a real risk on retail sitemaps.
   */
  [/\/[^/]*\b(board[-_]?of[-_]?directors|board[-_]?members)\b[^/]*(\/|\?|$)/i, 94],
  [/\/[^/]*(leadership|key[-_]?managerial|management[-_]?team|our[-_]?team|senior[-_]?management)[^/]*(\/|\?|$)/i, 84],
  [/\/[^/]*(grievance|nodal[-_]?officer)[^/]*(\/|\?|$)/i, 92],
  [/\/[^/]*(corporate|company[-_]?info)[^/]*(\/|\?|$)/i, 88],
  [/\/[^/]*(imprint|impressum|mentions[-_]?legales)[^/]*(\/|\?|$)/i, 86],
  [/\/[^/]*(support|help[-_]?cent)[^/]*(\/|\?|$)/i, 80],
  [/\/[^/]*about[^/]*(\/|\?|$)/i, 75],
  [/\/[^/]*(warranty|service[-_]?cent)[^/]*(\/|\?|$)/i, 70],
  [/\/[^/]*(terms|privacy|policy|legal|disclosure)[^/]*(\/|\?|$)/i, 60],
  [/\/[^/]*(career|job|work[-_]?with)[^/]*(\/|\?|$)/i, 45],
  [/\/[^/]*(press|media|newsroom)[^/]*(\/|\?|$)/i, 40],
];

/**
 * Product/detail path prefixes that must never be treated as contact pages.
 *
 * Retailers put keyword-rich slugs under short prefixes (`/dp/`, `/p/`, `/item/`),
 * so keyword scoring alone cannot tell `/dp/black-contact-lenses` from `/contact-us`.
 */
const PRODUCT_PATH_RE = /\/(dp|p|pd|item|sku|buy|shop|product|products|collections?|catalog|listing|category|categories|brands?|review|reviews)\//i;

/**
 * Locale-prefixed duplicates such as `/en-my/pages/investor-relations`.
 *
 * These are near-empty regional stubs of the canonical page: measured on boAt,
 * three locale variants of the investor page returned 4,489 characters each with
 * no contact data, while the canonical page returned 33,784 characters with all of
 * it. Because the fetch budget is small, an unpenalised locale duplicate directly
 * displaces a page that has content.
 */
const LOCALE_PREFIX_RE = /\/[a-z]{2}-[a-z]{2}\//i;

/** URL shapes that never carry contact data and would waste a fetch slot. */
const EXCLUDE_RE = /\/(products?|collections?|blogs?|cart|account|search|checkout)\//i;

/** A discovered page and the score that ordered it. */
export interface RankedPage {
  url: string;
  score: number;
}

async function fetchDirect(url: string, timeoutMs: number): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "LeadLine/1.0 (company-research-bot)" },
      signal: controller.signal,
      redirect: "follow",
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Strip the header Jina Reader prepends, and detect its soft-404 shape.
 *
 * Jina answers 200 even when the target 404s, reporting the real status in the body
 * as `Warning: Target URL returned error 404`. Trusting the HTTP status alone would
 * feed a "404 Not Found" page into the XML parser, which finds no `<loc>` elements
 * and silently reports an empty inventory.
 */
function unwrapJina(body: string): string | null {
  if (/^Warning: Target URL returned error \d+/m.test(body)) return null;
  const marker = body.indexOf("Markdown Content:");
  const content = marker >= 0 ? body.slice(marker + "Markdown Content:".length) : body;
  return content.trim() || null;
}

/**
 * Fetch a URL directly, falling back to Jina Reader when the origin refuses us.
 */
async function fetchText(url: string, timeoutMs = SITEMAP_TIMEOUT_MS): Promise<string | null> {
  const direct = await fetchDirect(url, timeoutMs);
  if (direct) return direct;
  const proxied = await fetchDirect(JINA_READER + url, timeoutMs + 8_000);
  return proxied ? unwrapJina(proxied) : null;
}

/**
 * Extract sitemap URLs declared in a robots.txt body.
 *
 * Exported for tests: the `Sitemap:` directive is case-insensitive per the de-facto
 * spec and sites vary, so the parsing is worth asserting directly.
 */
export function parseRobotsSitemaps(robotsBody: string): string[] {
  const out: string[] = [];
  const re = /^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim;
  let m: RegExpExecArray | null;
  while ((m = re.exec(robotsBody)) !== null) {
    const raw = m[1].trim();
    if (/^https?:\/\//i.test(raw)) out.push(raw);
  }
  return out;
}

/**
 * Pull `<loc>` values out of a sitemap document and report whether it was an index.
 *
 * A `<sitemapindex>` root means the `<loc>` entries are *other sitemaps* to follow,
 * not pages; a `<urlset>` root means they are pages. Conflating the two either
 * loses the whole inventory or treats sitemap files as candidate contact pages.
 */
export function parseSitemapXml(xml: string): { locs: string[]; isIndex: boolean } {
  const locs: string[] = [];
  const re = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    // Sitemaps are XML, so ampersands in query strings arrive escaped.
    const url = m[1].replace(/&amp;/g, "&").trim();
    if (/^https?:\/\//i.test(url)) locs.push(url);
  }

  if (locs.length > 0) {
    return { locs, isIndex: /<sitemapindex[\s>]/i.test(xml) };
  }

  // Jina Reader renders XML as markdown and strips the tags, so a proxied sitemap
  // arrives as a list of `[url](url)` links with no `<loc>` and no `<sitemapindex>`
  // left to detect. Without this branch every CDN-blocked site — the ones that need
  // the proxy — parses as an empty inventory.
  const mdRe = /\[(https?:\/\/[^\]\s]+)\]\((?:https?:\/\/[^)\s]+)\)/g;
  while ((m = mdRe.exec(xml)) !== null) {
    locs.push(m[1].replace(/&amp;/g, "&").trim());
  }
  if (locs.length === 0) {
    // Last resort: bare URLs, one per line.
    for (const line of xml.split(/\r?\n/)) {
      const t = line.trim();
      if (/^https?:\/\/\S+$/.test(t)) locs.push(t);
    }
  }

  // Tag-free input cannot be classified by root element, so infer from the payload:
  // a document whose entries are themselves sitemaps is an index.
  const sitemapish = locs.filter(u => /sitemap|\.xml(\?|$)/i.test(u)).length;
  const isIndex = locs.length > 0 && sitemapish >= Math.ceil(locs.length * 0.6);
  return { locs, isIndex };
}

/**
 * Score a URL by how likely it carries contact or legal-entity data.
 * Returns 0 for URLs that should not be fetched at all.
 */
export function scoreContactLikelihood(url: string): number {
  if (EXCLUDE_RE.test(url)) return 0;
  // Product/detail paths are rejected before keyword scoring, because retailer slugs
  // are keyword-rich by design and would otherwise win on merit.
  if (PRODUCT_PATH_RE.test(url)) return 0;
  /**
   * Product-documentation paths are rejected for the same reason, one level up.
   *
   * Measured on zoho.com, whose sitemap is dominated by per-product help content: all
   * eight discovery slots went to `/ae/books/...` pages — a UAE corporate-tax guide, a
   * product support page, knowledge-base articles on corporate credit cards. They score
   * highly because "corporate", "support" and "contact-support" are exactly the keywords
   * being ranked for, yet they carry product-team mailboxes rather than company contacts.
   * The harvest that followed returned zero identifiers and a UAE product hotline.
   *
   * A corporate contact page is never nested under a product's help tree, so nesting is
   * a reliable signal rather than a heuristic.
   */
  if (/\/(kb|help|docs?|support)\/[^/]+\/|\/(faq|tutorials?|guides?)\//i.test(url)) return 0;
  let score = 0;
  for (const [re, value] of RANK_RULES) {
    if (re.test(url)) {
      score = Math.max(score, value);
    }
  }
  if (score === 0) return 0;
  // Penalise rather than exclude: if a site is only reachable in a locale form,
  // a regional page still beats no page.
  if (LOCALE_PREFIX_RE.test(url)) score -= 30;
  // Deep paths are usually articles rather than the canonical contact page.
  const depth = (url.split("/").length - 3);
  if (depth > 4) score -= 10;
  return Math.max(score, 1);
}

/**
 * Choose which child sitemaps of an index are worth following.
 *
 * Product and collection sitemaps on a large store hold tens of thousands of URLs
 * and no contact data, so following them burns the fetch budget for nothing.
 */
function isPromisingChildSitemap(url: string): boolean {
  if (/product|collection|blog|article|image|video/i.test(url)) return false;
  return /page|main|misc|sitemap/i.test(url);
}

/**
 * Discover and rank a company's own contact-bearing pages.
 *
 * Returns at most `limit` URLs, highest-likelihood first. Returns `[]` when the
 * site publishes no reachable sitemap — callers must retain their existing
 * path-guessing fallback for that case.
 */
export async function discoverContactPages(website: string, limit = 8): Promise<RankedPage[]> {
  let origin: string;
  try {
    origin = new URL(website).origin;
  } catch {
    return [];
  }

  const robots = await fetchText(`${origin}/robots.txt`);
  const declared = robots ? parseRobotsSitemaps(robots) : [];
  // Fall back to the conventional location when robots.txt is absent or silent.
  const queue = declared.length > 0 ? declared : [`${origin}/sitemap.xml`];

  const visited = new Set<string>();
  // A plain array plus a membership Set: the project's compile target does not
  // permit iterating a Set directly.
  const pages: string[] = [];
  const seenPage = new Set<string>();
  let fetches = 0;

  while (queue.length > 0 && fetches < MAX_SITEMAP_FETCHES && pages.length < MAX_URLS) {
    const next = queue.shift();
    if (!next || visited.has(next)) continue;
    visited.add(next);

    const xml = await fetchText(next, 20_000);
    fetches++;
    if (!xml) continue;

    const { locs, isIndex } = parseSitemapXml(xml);
    if (isIndex) {
      for (const loc of locs) {
        if (isPromisingChildSitemap(loc)) queue.push(loc);
      }
      // If no child looked promising, follow the first few anyway rather than
      // giving up: small sites often name their children unhelpfully.
      if (!queue.some(q => !visited.has(q))) {
        for (const loc of locs.slice(0, 2)) queue.push(loc);
      }
    } else {
      for (const loc of locs) {
        if (seenPage.has(loc)) continue;
        seenPage.add(loc);
        pages.push(loc);
      }
    }
  }

  const ranked: RankedPage[] = [];
  for (const url of pages) {
    const score = scoreContactLikelihood(url);
    if (score > 0) ranked.push({ url, score });
  }
  ranked.sort((a, b) => (b.score - a.score) || (a.url.length - b.url.length));

  // Keep one page per scoring tier per path shape, so ten policy pages cannot
  // crowd out the single investor page.
  const kept: RankedPage[] = [];
  const seenShape = new Set<string>();
  for (const page of ranked) {
    const shape = page.url.replace(LOCALE_PREFIX_RE, "/").replace(/\/$/, "");
    if (seenShape.has(shape)) continue;
    seenShape.add(shape);
    kept.push(page);
    if (kept.length >= limit) break;
  }
  return kept;
}

/**
 * Corporate paths worth trying even when a sitemap does not list them.
 *
 * A sitemap is an SEO artefact, not an inventory: retailers list catalogue pages
 * because those earn search traffic, and routinely omit the corporate pages carrying
 * contact data. Measured on nykaa.com — 4,356 URLs in the categories sitemap, only 2
 * matching any corporate keyword — while `/investor-relations` and `/terms-conditions`
 * both exist and between them carry the company secretary's mailbox, the share
 * registrar's mailbox, the board line, the toll-free number and the CIN.
 *
 * Discovery must therefore be additive: sitemap URLs prove a page exists, and these
 * seeds cover the case where absence from the sitemap proves nothing at all.
 */
export const CORPORATE_SEED_PATHS: readonly string[] = [
  "/contact-us", "/contact", "/pages/contact-us", "/pages/contact",
  "/investor-relations", "/pages/investor-relations", "/investors",
  // Officer pages: one seed slot for the whole "people" meaning, tried in the order
  // sites actually use. Listed companies favour /board-of-directors; private ones
  // favour /leadership or /our-team.
  "/board-of-directors", "/investor-relations/board-of-directors",
  "/leadership", "/our-team", "/management", "/pages/leadership",
  "/about-us", "/about", "/pages/about-us", "/company/about-us",
  "/terms-conditions", "/terms-and-conditions", "/terms",
  "/privacy-policy", "/pages/privacy-policy",
  "/grievance-redressal", "/nodal-officer",
  "/support", "/customer-care",
  "/imprint", "/impressum",
];

/** Normalise for dedupe: drop protocol, `www.`, trailing slash and case. */
function canonicalUrlKey(url: string): string {
  return url
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/**
 * Merge ranked sitemap results with seeded corporate paths.
 *
 * Seeds carry a small penalty rather than being interleaved, so a page the site
 * actually advertises outranks a guess at the same keyword. Dedupe is
 * protocol/`www.`/trailing-slash insensitive so a URL found both ways is fetched once.
 */
export function withCorporateSeeds(
  website: string,
  ranked: RankedPage[],
  limit = 8,
): RankedPage[] {
  let origin: string;
  try {
    origin = new URL(website).origin;
  } catch {
    return ranked.slice(0, limit);
  }

  const seen = new Set(ranked.map(r => canonicalUrlKey(r.url)));

  /**
   * Seeds are GUESSES, and most 404 on any given site — a company has `/contact` or
   * `/contact-us`, almost never both, and rarely the `/pages/` variants of either.
   * Measured on nykaa.com: seeding uncapped filled all 8 slots with same-meaning
   * variants, five of which returned sub-320-char soft-404 bodies, so the fetch budget
   * was spent proving the same page absent five times over.
   *
   * So: keep at most one seed per meaning, and never let seeds take more than half the
   * list. A sitemap-confirmed page is real; a seed is a hypothesis.
   */
  const seedBudget = Math.max(1, Math.floor(limit / 2));
  const seeds: RankedPage[] = [];
  const seenMeaning = new Set<string>();

  for (const path of CORPORATE_SEED_PATHS) {
    if (seeds.length >= seedBudget) break;
    const url = origin + path;
    const key = canonicalUrlKey(url);
    if (seen.has(key)) continue;

    const meaning = seedMeaning(path);
    if (seenMeaning.has(meaning)) continue;

    seen.add(key);
    seenMeaning.add(meaning);
    seeds.push({ url, score: Math.max(1, scoreContactLikelihood(url) - 5) });
  }

  /**
   * Merge by score rather than putting all sitemap hits first.
   *
   * Sitemap-confirmed pages are better evidence, which the -5 seed penalty already
   * encodes; but "confirmed to exist" is not the same as "carries contact data".
   * Measured on zoho.com, whose sitemap is product documentation: strict
   * sitemap-first ordering fetched four UAE Zoho Books pages before reaching
   * `/contact-us`, so the corporate seeds that scored highest were never fetched.
   * Sorting the merged list keeps a 95-scoring `/contact-us` ahead of an 80-scoring
   * product support page while still breaking ties toward the confirmed URL.
   */
  const confirmed = new Set(ranked.map(r => canonicalUrlKey(r.url)));
  const merged = [...ranked, ...seeds];
  merged.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aConfirmed = confirmed.has(canonicalUrlKey(a.url)) ? 0 : 1;
    const bConfirmed = confirmed.has(canonicalUrlKey(b.url)) ? 0 : 1;
    if (aConfirmed !== bConfirmed) return aConfirmed - bConfirmed;
    return a.url.length - b.url.length;
  });
  return merged.slice(0, limit);
}

/**
 * Collapse seed paths that mean the same thing, so `/contact`, `/contact-us`,
 * `/pages/contact` and `/pages/contact-us` compete for a single slot.
 */
function seedMeaning(path: string): string {
  const p = path.toLowerCase().replace(/^\/pages\//, "/").replace(/^\/company\//, "/");
  if (/contact|customer-care|support/.test(p)) return "contact";
  // All officer-page spellings collapse to one meaning. Six seeds compete for a
  // single slot, so a site that names it /leadership is covered without six dead
  // requests being spent on a site that names it /board-of-directors.
  // NOTE: this must precede the /investor/ test — /investor-relations/board-of-directors
  // is an officer page, not a second investor page.
  if (/board-of-directors|board-members|leadership|our-team|management|key-managerial/.test(p)) {
    return "officers";
  }
  if (/investor/.test(p)) return "investor";
  if (/about/.test(p)) return "about";
  if (/terms/.test(p)) return "terms";
  if (/privacy/.test(p)) return "privacy";
  if (/grievance|nodal/.test(p)) return "grievance";
  if (/imprint|impressum/.test(p)) return "imprint";
  return p;
}
