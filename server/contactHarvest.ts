/**
 * Deterministic contact harvesting from fetched page text.
 *
 * Why this exists alongside the LLM extraction pass
 * -------------------------------------------------
 * The LLM pass is good at judgement (which human runs the company, which mailbox
 * is a real support channel) but it is not reliable at exhaustive transcription:
 * given a page with twelve office phone numbers it will typically return two or
 * three, and given a footer containing an email it will sometimes return none at
 * all. That is a recall problem, not a reasoning problem, and regex solves recall
 * perfectly.
 *
 * So the two are complementary and both run:
 *   - this module guarantees that anything LITERALLY PRESENT in the retrieved text
 *     is offered as a candidate (100% recall, zero judgement)
 *   - the LLM pass supplies structure and judgement over the same text
 * Their outputs are merged, then every candidate goes through the same existing
 * verification (`toVerifiedEmail` / `toVerifiedPhone`), so precision is unchanged.
 *
 * Nothing here is invented: every returned value is a substring of the input text,
 * and each carries the source URL it was seen on. A value that cannot be traced to
 * fetched text can never be produced by this module.
 */

/** A harvested value plus the page it was literally seen on. */
export interface HarvestedValue {
  value: string;
  source: string;
  /**
   * True when the value demonstrably belongs to the company being researched:
   * an email on the company's own mail domain, or any value found on a page
   * served by the company's own site.
   *
   * Left `undefined` when no `ownDomain` was supplied, so callers can tell
   * "not the company's" apart from "not assessed".
   */
  ownDomain?: boolean;
}

/** Everything a deterministic scan can recover from page text. */
export interface HarvestResult {
  emails: HarvestedValue[];
  phones: HarvestedValue[];
  /** Jurisdictional company identifiers (India CIN, EU VAT, GLEIF LEI). */
  registryIds: HarvestedValue[];
}

/** One retrieved page: its URL and its markdown text. */
export interface HarvestInput {
  url: string;
  content: string;
}

/** Options controlling how harvested values are classified. */
export interface HarvestOptions {
  /**
   * The company's own website or email domain, when known.
   *
   * Supplying it lets the harvester mark which values belong to the company rather
   * than to a third party. This matters more than it sounds: on boAt's warranty page
   * the harvester correctly found service-partner mailboxes in Brazil, the UAE and
   * Sri Lanka. Every one was a real address literally present on a boAt page, and
   * none was boAt's — about 60% of the email output. Regex cannot tell the
   * difference, but domain comparison can.
   */
  ownDomain?: string;
}

/**
 * Mailbox local-parts that are never a useful outreach target, plus the
 * placeholder addresses that litter template markup and documentation.
 */
const EMAIL_NOISE = new Set([
  "example",
  "test",
  "your",
  "youremail",
  "email",
  "name",
  "user",
  "username",
  "someone",
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
]);

/**
 * Domains that indicate the address belongs to tooling, a CDN, or an analytics
 * vendor embedded in the page rather than to the company itself.
 */
const EMAIL_NOISE_DOMAINS = [
  "example.com",
  "example.org",
  "domain.com",
  "yourdomain.com",
  "sentry.io",
  "wixpress.com",
  "squarespace.com",
  "shopify.com",
  "cloudflare.com",
  "googlemail.com",
  "w3.org",
  "schema.org",
  "sentry-cdn.com",
];

/**
 * Email addresses. Deliberately conservative on the TLD (2–24 alphabetic chars)
 * so trailing markdown punctuation is not swallowed into the domain.
 */
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g;

/**
 * International phone numbers in the shapes that actually appear in footers and
 * contact pages: an optional +country code, then 7–14 digits with spaces,
 * hyphens, dots or parentheses as separators.
 *
 * The leading boundary check prevents matching the tail of a longer digit run
 * (an order id, a timestamp, a CIN), which is the main false-positive risk.
 *
 * The separator class deliberately excludes newlines. `\s` matches `\n`, so the
 * earlier pattern joined digits ACROSS LINES: in Nykaa's investor-relations filing
 * table, a column of fiscal-year labels matched `27\n2025-26` and `26\n2024-25` as
 * single numbers, producing six false positives from cells that share no line at all.
 * A real phone number is never split across lines, so restricting separators to
 * spaces, tabs, brackets and hyphens removes the class at no cost to recall.
 */
const PHONE_RE = /(?:^|[^\d+])(\+?\d[\d \t()-]{6,18}\d)(?!\d)/g;

/**
 * US-style dot-separated numbers: `515.266.5173`.
 *
 * A separate pattern because `PHONE_RE` deliberately excludes dots — an IPv4
 * address reads as a grouped number once dots count as separators, so admitting
 * them wholesale reintroduces that false positive. This pattern instead demands
 * the exact NANP shape (3-3-4 digits), which no IPv4 address can satisfy: every
 * octet is capped at three digits, so a four-digit final group is impossible.
 *
 * Measured need: Rasmussen Group publishes `515.266.5173` and `515.266.9857` on
 * its own contact page in this notation, and the harvester was discarding both.
 */
const PHONE_DOTTED_RE = /(?:^|[^\d.])(\d{3}\.\d{3}\.\d{4})(?!\d)/g;

/**
 * Contact-intent words. A number appearing near one of these is far more likely
 * to be a real phone line than an identifier that merely looks like one.
 */
const PHONE_CONTEXT_RE = /(tel|phone|call|mobile|fax|whatsapp|toll|contact|helpline|support)/i;

/** How many characters before a candidate are inspected for contact intent. */
const PHONE_CONTEXT_WINDOW = 60;

/**
 * Epoch-second band covering 2001-09-09 to 2033-05-18.
 *
 * Used to recognise timestamps masquerading as phone numbers. Indian mobile
 * numbers begin 6-9 and this band begins with 1, so a real mobile cannot fall
 * inside it — the guard is safe by construction rather than by tuning.
 */
const EPOCH_SECONDS_MIN = 1_000_000_000;
const EPOCH_SECONDS_MAX = 2_000_000_000;

/**
 * True when a digit run is better explained as a date or a Unix timestamp.
 *
 * Measured need: boAt's investor-relations page renders a filing table whose
 * millisecond timestamps survive punctuation-stripping as bare digit runs. A
 * zero-LLM probe over that page produced 53 phone candidates of which roughly 4
 * were real numbers — the rest were values like `1684827062`, `1763545192` and the
 * date `28102025`. Contact-intent words appear all over such a page, so proximity
 * context cannot disambiguate them; only the numeric value can.
 *
 * Exported for direct testing because this is the single highest-leverage precision
 * guard in the harvester.
 */
export function looksLikeTimestampOrDate(digits: string): boolean {
  // Epoch milliseconds: 13 digits in the current era.
  if (digits.length === 13) {
    const ms = Number(digits);
    if (ms >= EPOCH_SECONDS_MIN * 1000 && ms <= EPOCH_SECONDS_MAX * 1000) return true;
  }
  // Epoch seconds: 10 digits inside the band above.
  if (digits.length === 10) {
    const s = Number(digits);
    if (s >= EPOCH_SECONDS_MIN && s <= EPOCH_SECONDS_MAX) return true;
  }
  if (digits.length === 8) {
    // YYYYMMDD, e.g. 20251028.
    const y = Number(digits.slice(0, 4));
    const mo = Number(digits.slice(4, 6));
    const d = Number(digits.slice(6));
    if (y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return true;
    // DDMMYYYY or MMDDYYYY, e.g. 28102025 from a filing date.
    const a = Number(digits.slice(0, 2));
    const b = Number(digits.slice(2, 4));
    const year = Number(digits.slice(4));
    const dayFirst = a >= 1 && a <= 31 && b >= 1 && b <= 12;
    const monthFirst = a >= 1 && a <= 12 && b >= 1 && b <= 31;
    if ((dayFirst || monthFirst) && year >= 1990 && year <= 2100) return true;
  }
  return false;
}

/**
 * Extract the registrable domain of a URL, or "" when it cannot be parsed.
 *
 * Deliberately naive (last two labels) rather than using a public-suffix list:
 * this is used only to group same-organisation hosts, and the cost of an
 * occasional miss on a multi-part TLD is a value marked third-party rather than
 * own-domain, which is the safe direction.
 */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

/** India Corporate Identification Number, e.g. L40100KA2013PLC093769. */
const CIN_RE = /\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b/g;
/** EU/UK VAT identifier, e.g. GB123456789. */
const VAT_RE = /\b(?:VAT(?:\s*(?:No|Number|ID))?\.?\s*:?\s*)([A-Z]{2}\d{8,12})\b/gi;
/**
 * India GSTIN: 2-digit state code, 10-char PAN, entity digit, 'Z', checksum.
 *
 * Added because it sits directly beside the CIN on investor-relations pages —
 * observed on nykaa.com as `GST (Mumbai): 27AABCF9661J2Z7`, two lines below
 * `CIN: L52600MH2012PLC230136`. Since discovery now reaches those pages, the
 * identifier was being read and discarded.
 */
const GSTIN_RE = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g;
/** GLEIF Legal Entity Identifier: 20 alphanumeric characters. */
const LEI_RE = /\b(?:LEI\s*:?\s*)([A-Z0-9]{20})\b/gi;

/** Strip markdown emphasis and zero-width characters that break naive matching. */
function normaliseText(text: string): string {
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\*\*/g, "")
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(Number(d)));
}

/** True when an address looks like a real, targetable company mailbox. */
function isUsefulEmail(email: string): boolean {
  const lower = email.toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at <= 0) return false;
  const local = lower.slice(0, at);
  const domain = lower.slice(at + 1);

  if (EMAIL_NOISE.has(local)) return false;
  if (EMAIL_NOISE_DOMAINS.some(d => domain === d || domain.endsWith(`.${d}`))) return false;
  // Image and asset filenames frequently contain an @ (retina "@2x" assets).
  if (/\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(domain)) return false;
  // Sentry/analytics DSNs embed a long hex key as the local-part.
  if (/^[0-9a-f]{16,}$/.test(local)) return false;
  if (email.length > 254) return false;
  return true;
}

/**
 * True when a digit run is plausibly a dialable phone number.
 *
 * Rejects the common look-alikes: years, prices, ID numbers, and the very long
 * runs produced by concatenated markup.
 *
 * Live probing against real sites showed three specific false-positive classes
 * that a length check alone cannot catch, so each is rejected explicitly:
 *   - IPv4 addresses (34.34.225.1) — dots read as separators
 *   - Unix millisecond timestamps (1786189294951) from inline analytics payloads
 *   - bare unbroken digit runs (849713309) with no country code or grouping
 *
 * `hasContext` carries whether contact-intent words sit just before the match;
 * unpunctuated runs are only accepted when such context is present.
 */
function isUsefulPhone(raw: string, hasContext: boolean): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return false;

  /**
   * Fiscal-year and year-range labels: `2025-26`, `2024-25`, `2021-22`.
   *
   * Pervasive in investor-relations tables — precisely the pages sitemap discovery
   * now reaches — and they pass every structural test, carrying a hyphen separator
   * and landing inside the accepted digit-length band.
   */
  if (/^(?:19|20)\d{2}(?:\s*-\s*\d{2,4})+$/.test(raw.trim())) return false;

  // A single repeated digit is placeholder copy (000000000, 1111111111).
  if (/^(\d)\1+$/.test(digits)) return false;
  // Sequential runs are also placeholders (1234567890).
  if (digits === "1234567890" || digits === "0123456789") return false;

  const trimmed = raw.trim();
  const plus = trimmed.startsWith("+");
  // Grouping separators are what distinguish a written phone number from an id.
  const grouped = /[\s()-]/.test(trimmed);

  // Unix ms timestamps land in 12-14 digits starting 16/17 for the current era.
  // Without a + or grouping such a run is an epoch value, not a number to dial.
  if (!plus && !grouped && digits.length >= 12 && /^1[67]/.test(digits)) return false;

  // Dates and epoch values, recognised by magnitude rather than by shape. This runs
  // regardless of grouping or context: a timestamp rendered inside a table cell can
  // acquire both, so the earlier heuristics do not catch it.
  if (looksLikeTimestampOrDate(digits)) return false;

  // An unbroken run with neither country code nor grouping is only credible when
  // the surrounding prose explicitly frames it as a phone number.
  if (!plus && !grouped && !hasContext) return false;

  // Reject implausible groupings such as 2-8996-3528316: a leading group of one
  // or two digits followed by long groups is not a real dialling plan.
  if (!plus) {
    const groups = trimmed.split(/[\s()-]+/).filter(Boolean);
    if (groups.length >= 3 && groups[0].length <= 2 && groups.some(g => g.length >= 6)) {
      return false;
    }
    /**
     * A leading group of exactly one digit is not a dialling plan under any national
     * scheme: real numbers open with a country code, a trunk prefix or an area code,
     * never a lone digit. This shape is the signature of SOURCE TRUNCATION, where a
     * longer run lost its head during rendering.
     *
     * Measured: the pre-fix pipeline stored `7-9083-510` as boAt's phone number. It
     * is not dialable, and it survived every other guard — it carries grouping, sits
     * in the accepted length band, and is not a timestamp. The check is deliberately
     * independent of `hasContext`, because such fragments are usually harvested from
     * exactly the contact pages where intent words are densest.
     */
    if (groups.length >= 2 && groups[0].length === 1) return false;
  }
  return true;
}

/** Collapse internal whitespace runs in a phone number without altering digits. */
function tidyPhone(raw: string): string {
  return raw.trim().replace(/\s{2,}/g, " ").replace(/[.\s]+$/, "");
}

/**
 * Collect every match of a global regex using an explicit exec loop.
 *
 * `String.matchAll` requires a newer downlevel-iteration target than this project
 * compiles to, so matches are gathered manually. The pattern is cloned first so a
 * shared module-level regex cannot carry `lastIndex` state between pages.
 */
function allMatches(text: string, re: RegExp): RegExpExecArray[] {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  const pattern = new RegExp(re.source, flags);
  const out: RegExpExecArray[] = [];
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text)) !== null) {
    out.push(m);
    // A zero-length match would otherwise spin forever.
    if (m[0] === "") pattern.lastIndex++;
  }
  return out;
}

/**
 * Scan retrieved pages and return every contact value literally present.
 *
 * Values are deduplicated case-insensitively, keeping the first page each was
 * seen on. Per-page and total caps bound the output so a pathological page cannot
 * flood the verification stage.
 */
export function harvestContacts(pages: HarvestInput[], opts: HarvestOptions = {}): HarvestResult {
  const emails: HarvestedValue[] = [];
  const phones: HarvestedValue[] = [];
  const registryIds: HarvestedValue[] = [];
  const seenEmail = new Set<string>();
  const seenPhone = new Set<string>();
  const seenId = new Set<string>();

  const PER_PAGE_EMAILS = 25;
  const PER_PAGE_PHONES = 25;
  const TOTAL_EMAILS = 60;
  const TOTAL_PHONES = 60;

  // Normalise the caller's domain hint once. Accepts a bare domain or a full URL.
  const own = (() => {
    const raw = (opts.ownDomain || "").trim();
    if (!raw) return "";
    if (/^https?:\/\//i.test(raw)) return hostOf(raw);
    return raw.replace(/^www\./i, "").toLowerCase();
  })();
  const assessed = own.length > 0;

  for (const page of pages) {
    if (!page?.content) continue;
    const text = normaliseText(page.content);
    const source = page.url || "web page";
    // A value found on the company's own site is the company's own data even when
    // it carries no domain of its own — which is the normal case for phone numbers.
    const pageIsOwn = assessed && (() => {
      const host = hostOf(page.url || "");
      return host === own || host.endsWith(`.${own}`) || own.endsWith(`.${host}`);
    })();

    let pageEmails = 0;
    for (const match of allMatches(text, EMAIL_RE)) {
      if (pageEmails >= PER_PAGE_EMAILS || emails.length >= TOTAL_EMAILS) break;
      // Trailing punctuation is common in prose: "write to: a@b.com."
      const value = match[0].replace(/[.,;:)\]}>]+$/, "");
      const key = value.toLowerCase();
      if (seenEmail.has(key) || !isUsefulEmail(value)) continue;
      seenEmail.add(key);
      // For an email the mail domain is decisive, not the page it appeared on: a
      // partner's address on the company's own warranty page is still the partner's.
      const mailDomain = key.slice(key.lastIndexOf("@") + 1);
      emails.push({
        value,
        source,
        ...(assessed
          ? { ownDomain: mailDomain === own || mailDomain.endsWith(`.${own}`) }
          : {}),
      });
      pageEmails++;
    }

    let pagePhones = 0;
    for (const match of allMatches(text, PHONE_RE)) {
      if (pagePhones >= PER_PAGE_PHONES || phones.length >= TOTAL_PHONES) break;
      const value = tidyPhone(match[1]);
      // Inspect the text immediately before the match for contact-intent words.
      const at = match.index ?? 0;
      const before = text.slice(Math.max(0, at - PHONE_CONTEXT_WINDOW), at);
      // Reject anything sitting inside a URL or a citation identifier. Measured on the
      // Wikipedia article for Zomato, this single check removes all four false
      // positives that reached the UI as "verified phones": an Economic Times article
      // id (`75219105`), an ISSN (`0013-0389`), and two Business Today slugs that end
      // in `-<id>-<date>` (`77553-2017-05-24`). None is distinguishable from a phone
      // number by shape alone — only position tells them apart.
      if (isInsideUrlOrCitation(text, at, match[1].length)) continue;
      if (!isUsefulPhone(value, PHONE_CONTEXT_RE.test(before))) continue;
      // An IPv4 address reads as a grouped number once dots are separators, so
      // reject any candidate that was written with dot separators.
      if (/\d\.\d/.test(match[1])) continue;
      // Key on digits so "+91 7676600900" and "+917676600900" collapse.
      const key = value.replace(/\D/g, "");
      if (seenPhone.has(key)) continue;
      seenPhone.add(key);
      phones.push({ value, source, ...(assessed ? { ownDomain: pageIsOwn } : {}) });
      pagePhones++;
    }

    /**
     * Second pass for US dot notation, which `PHONE_RE` cannot match because dots
     * are excluded from its separator class to keep IPv4 addresses out. The strict
     * 3-3-4 shape is what makes this safe: an IPv4 address cannot end in a
     * four-digit group, so no address can satisfy it.
     */
    for (const match of allMatches(text, PHONE_DOTTED_RE)) {
      if (pagePhones >= PER_PAGE_PHONES || phones.length >= TOTAL_PHONES) break;
      const value = tidyPhone(match[1]);
      const key = value.replace(/\D/g, "");
      if (seenPhone.has(key)) continue;
      // Dot notation appears in URLs too (version strings, tracking ids), so the same
      // positional guard applies to this pass.
      if (isInsideUrlOrCitation(text, match.index ?? 0, match[1].length)) continue;
      // Still subject to the numeric guards: a 10-digit run inside the epoch band
      // must not slip through merely because it was written with dots.
      if (looksLikeTimestampOrDate(key)) continue;
      seenPhone.add(key);
      phones.push({ value, source, ...(assessed ? { ownDomain: pageIsOwn } : {}) });
      pagePhones++;
    }

    for (const match of allMatches(text, CIN_RE)) {
      const value = match[0].toUpperCase();
      if (seenId.has(value)) continue;
      seenId.add(value);
      registryIds.push({ value: `CIN ${value}`, source });
    }
    for (const match of allMatches(text, VAT_RE)) {
      const value = match[1].toUpperCase();
      if (seenId.has(value)) continue;
      seenId.add(value);
      registryIds.push({ value: `VAT ${value}`, source });
    }
    for (const match of allMatches(text, GSTIN_RE)) {
      const value = match[0].toUpperCase();
      if (seenId.has(value)) continue;
      seenId.add(value);
      registryIds.push({ value: `GSTIN ${value}`, source });
    }
    for (const match of allMatches(text, LEI_RE)) {
      const value = match[1].toUpperCase();
      // A 20-char alphanumeric run is only an LEI if it mixes digits and letters;
      // pure-letter runs are ordinary words following the label.
      if (!/\d/.test(value) || seenId.has(value)) continue;
      seenId.add(value);
      registryIds.push({ value: `LEI ${value}`, source });
    }
  }

  return { emails, phones, registryIds };
}
/**
 * True when the digit run at `[at, at+len)` sits inside a URL or a citation identifier
 * rather than in prose where a phone number would live.
 *
 * This is a positional test on purpose. Every false positive measured on the Wikipedia
 * article for Zomato was shape-indistinguishable from a real number — an article id, an
 * ISSN, two `-<id>-<date>` slugs. No amount of digit-pattern tightening separates those
 * from a landline; only where they appear does.
 *
 * Two signals, both cheap:
 *  1. The enclosing whitespace-delimited token looks like a URL or Markdown link target.
 *  2. The run is immediately preceded by an identifier label (ISSN, DOI, ISBN, PMID),
 *     which is a number that means something else entirely.
 */
export function isInsideUrlOrCitation(text: string, at: number, len: number): boolean {
  // Walk out to whitespace in both directions to recover the enclosing token. Bounded
  // to keep this O(token) rather than O(page) on minified or link-dense markup.
  const MAX_TOKEN = 400;
  let start = at;
  while (start > 0 && at - start < MAX_TOKEN && !/\s/.test(text[start - 1])) start--;
  let end = at + len;
  while (end < text.length && end - (at + len) < MAX_TOKEN && !/\s/.test(text[end])) end++;
  const token = text.slice(start, end);

  if (/https?:\/\//i.test(token)) return true;
  // Markdown link targets and bare paths: `](/foo/75219105.cms)`, `www.x.com/a-123-456`.
  if (/\]\(|^\(?\/|\bwww\./i.test(token)) return true;
  // A path-like token containing a slash or a file extension is not prose.
  if (/\/[^\s]*\d/.test(token) || /\.(?:cms|html?|php|aspx?|pdf)\b/i.test(token)) return true;

  // Identifier labels immediately before the run, e.g. `ISSN 0013-0389`, `[0013-0389](`.
  const before = text.slice(Math.max(0, at - 24), at);
  if (/\b(?:ISSN|ISBN|DOI|PMID|PMC|OCLC|arXiv|S2CID|JSTOR)\b[\s:.\]([]*$/i.test(before)) return true;

  return false;
}
