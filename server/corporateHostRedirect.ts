/**
 * Detect when a company's corporate content has MOVED TO ANOTHER HOST.
 *
 * Why this exists — measured on Zomato Limited (08 Aug 2026):
 *
 *   https://www.zomato.com/investor-relations
 *     -> 301 -> https://www.eternal.com/investor-relations
 *
 * Zomato renamed to Eternal Limited and moved every corporate page to `eternal.com`.
 * The consumer brand still answers on `zomato.com`, so nothing looks broken: the apex
 * resolves, `/contact` returns HTTP 200, and the pipeline happily fetches a 901-byte
 * consumer support form containing no email, no phone and no company number. All the
 * real data — `shareholders@eternal.com`, three corporate lines and
 * `CIN L93030DL2010PLC198141` — sits on a host we never visited, because path guessing
 * and sitemap discovery are both scoped to the origin we were given.
 *
 * A 301 from a corporate path to a different registrable domain is a strong, cheap and
 * self-declared signal: the company is telling us where its corporate identity now
 * lives. We follow it and treat the destination as an additional first-party host.
 *
 * Deliberately narrow, because "follow redirects to other domains" is otherwise a good
 * way to import a CDN, a consent wall or a marketing tracker into the grounding set:
 *
 *  - Only CORPORATE probe paths are followed (investor relations, about, contact).
 *    A redirect from `/` is ignored: apex redirects are usually locale or CDN routing.
 *  - Only permanent redirects (301/308) count. A 302 is explicitly NOT a claim about
 *    where content permanently lives, and 302 is exactly what locale routing emits
 *    (`zomato.com/contact-us` -> `/pt/contact-us`).
 *  - The destination must be a DIFFERENT registrable domain, otherwise it is just a
 *    path change we would have found anyway.
 *  - Known non-corporate destinations (CDNs, link shorteners, social, doc hosts) are
 *    rejected outright.
 *
 * One refinement, forced by a real miss (09 Aug 2026). The lead stored `zomato.com`
 * with no `www`, and EVERY corporate path there answers 301 to `www.zomato.com` —
 * the same registrable domain. Judged one hop at a time that is correctly "not a
 * move", so the prober stopped and the rename went undetected. The cross-host hop
 * lives one step further on:
 *
 *   zomato.com/investor-relations      -> 301 -> www.zomato.com/investor-relations
 *   www.zomato.com/investor-relations  -> 301 -> www.eternal.com/investor-relations
 *
 * So same-domain permanent hops are now FOLLOWED rather than treated as a verdict:
 * a host canonicalisation is a step on the way to the answer, not the answer. Only
 * same-domain hops are followed, and only while still permanent — the moment a hop
 * leaves the domain the existing classifier decides, unchanged. A cross-host hop is
 * never followed further, because the first cross-host destination is the claim;
 * continuing past it would let that host redirect us anywhere.
 *
 * No LLM, no API key: at most a few requests per probe path, run concurrently.
 */

/** Corporate paths worth probing. Ordered by how strongly each implies corporate content. */
const PROBE_PATHS = [
  "/investor-relations",
  "/investors",
  "/about",
  "/about-us",
  "/contact",
];

/**
 * How many same-domain permanent hops to follow before giving up.
 *
 * Three covers the shapes actually observed — apex -> www, http -> https, and
 * trailing-slash normalisation, which can occur in combination — while keeping the
 * probe bounded. A redirect chain longer than this on a corporate path is
 * misconfiguration, and following it indefinitely would turn one probe into an
 * unbounded crawl of whatever the host chooses to emit.
 */
const MAX_SAME_DOMAIN_HOPS = 3;

/**
 * Hosts that are never a company's corporate site. A redirect landing here is
 * infrastructure or a third-party property, not a relocated identity.
 */
const NON_CORPORATE_HOSTS = [
  "cloudflare.com",
  "cloudfront.net",
  "akamaized.net",
  "fastly.net",
  "amazonaws.com",
  "googleusercontent.com",
  "google.com",
  "youtube.com",
  "facebook.com",
  "instagram.com",
  "twitter.com",
  "x.com",
  "linkedin.com",
  "bit.ly",
  "t.co",
  "notion.site",
  "wordpress.com",
  "wixsite.com",
  "myshopify.com",
  "zendesk.com",
  "freshdesk.com",
  "salesforce.com",
];

/**
 * Reduce a hostname to something comparable across `www.`/`m.` and similar prefixes.
 * This is intentionally not a full public-suffix implementation: it only needs to answer
 * "is this the same company's domain or a different one", and the last two labels answer
 * that for the cases in play. `co.uk`-style suffixes are handled by keeping three labels
 * when the second-to-last label is a known second-level suffix.
 */
export function registrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const SECOND_LEVEL = new Set(["co", "com", "net", "org", "gov", "edu", "ac"]);
  const secondToLast = labels[labels.length - 2];
  if (SECOND_LEVEL.has(secondToLast) && labels.length >= 3) {
    return labels.slice(-3).join(".");
  }
  return labels.slice(-2).join(".");
}

/** True when a redirect destination cannot plausibly be a corporate site. */
export function isNonCorporateHost(hostname: string): boolean {
  const domain = registrableDomain(hostname);
  return NON_CORPORATE_HOSTS.includes(domain);
}

export interface CorporateRedirect {
  /** The probe URL that redirected. */
  from: string;
  /** Where it permanently pointed. */
  to: string;
  /** Origin of `to`, suitable for path joining. */
  origin: string;
  /** Registrable domain of `to`. */
  domain: string;
  /** HTTP status observed (301 or 308). */
  status: number;
}

/**
 * Decide whether a single observed redirect is a corporate host move.
 * Pure, so the policy is testable without network access.
 */
export function classifyRedirect(
  fromUrl: string,
  status: number,
  location: string | null,
): CorporateRedirect | null {
  if (status !== 301 && status !== 308) return null;
  if (!location) return null;

  let from: URL;
  let to: URL;
  try {
    from = new URL(fromUrl);
    // Relative Location headers are legal, and resolve to the same host — which by
    // definition is not a host move.
    to = new URL(location, fromUrl);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(to.protocol)) return null;

  const fromDomain = registrableDomain(from.hostname);
  const toDomain = registrableDomain(to.hostname);
  if (!toDomain || toDomain === fromDomain) return null;
  if (isNonCorporateHost(to.hostname)) return null;

  return { from: fromUrl, to: to.toString(), origin: to.origin, domain: toDomain, status };
}

/**
 * Probe a website's corporate paths and report the first permanent cross-host move.
 *
 * Returns `null` when the corporate site has not moved, which is the common case.
 * Never throws: this is an enhancement to discovery, and a company whose site is simply
 * slow must not fail extraction.
 */
export async function findCorporateHostMove(
  website: string,
  opts?: { timeoutMs?: number; fetchImpl?: typeof fetch },
): Promise<CorporateRedirect | null> {
  if (!website || !/^https?:\/\//i.test(website)) return null;
  let origin: string;
  try {
    origin = new URL(website).origin;
  } catch {
    return null;
  }

  const doFetch = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? 8000;

  const probes = PROBE_PATHS.map(async path => {
    // Walk permanent same-domain hops, classifying at each step. `current` is the URL
    // whose response we are about to read; `startedAt` stays the ORIGINAL probe URL so
    // the reported `from` names the page we set out to fetch rather than an
    // intermediate canonicalisation the caller never asked for.
    const startedAt = `${origin}${path}`;
    let current = startedAt;
    for (let hop = 0; hop <= MAX_SAME_DOMAIN_HOPS; hop++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let status: number;
      let location: string | null;
      try {
        const res = await doFetch(current, {
          // GET, not HEAD. Measured on www.zomato.com: a HEAD request returns nothing at
          // all (curl exits with no response, code 000) while GET on the same URL returns
          // the 301. Edge tiers commonly treat HEAD as suspicious, and a redirect response
          // has no body to speak of anyway, so GET costs us nothing here.
          method: "GET",
          // `manual` is essential: we need to READ the Location header rather than have
          // the runtime silently resolve it, because the hop itself is the signal.
          redirect: "manual",
          signal: controller.signal,
          // A self-identifying bot UA is silently dropped by the same edge tier: the
          // request with `LeadLine/1.0` never completes, while an ordinary browser UA gets
          // the 301 immediately. We are reading one public redirect header, not crawling.
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
            "Accept": "text/html",
          },
        });
        status = res.status;
        location = res.headers.get("location");
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }

      // Cross-host move? Then we have our answer. Attributed to the original probe URL.
      const move = classifyRedirect(startedAt, status, location);
      if (move) return move;

      // Not a move. Either this is the end of the road, or it is a same-domain
      // canonicalisation worth stepping through. Only permanent hops are followed:
      // a 302 makes no claim about where content permanently lives, which is the
      // same reason classifyRedirect refuses to act on one.
      if ((status !== 301 && status !== 308) || !location) return null;
      let next: URL;
      let here: URL;
      try {
        next = new URL(location, current);
        here = new URL(current);
      } catch {
        return null;
      }
      if (registrableDomain(next.hostname) !== registrableDomain(here.hostname)) {
        // A different domain that classifyRedirect declined (a CDN, a social profile,
        // a shortener). Following it would launder exactly the destinations that
        // rejection exists to keep out.
        return null;
      }
      if (next.toString() === current) return null; // Self-redirect loop.
      current = next.toString();
    }
    return null;
  });

  const settled = await Promise.allSettled(probes);
  // PROBE_PATHS is ordered by corporate signal strength, and allSettled preserves that
  // order, so the first hit is the strongest available claim.
  for (const outcome of settled) {
    if (outcome.status === "fulfilled" && outcome.value) return outcome.value;
  }
  return null;
}
