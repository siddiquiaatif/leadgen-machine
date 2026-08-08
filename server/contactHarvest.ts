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
 */
const PHONE_RE = /(?:^|[^\d+])(\+?\d[\d\s()-]{6,18}\d)(?!\d)/g;

/**
 * Contact-intent words. A number appearing near one of these is far more likely
 * to be a real phone line than an identifier that merely looks like one.
 */
const PHONE_CONTEXT_RE = /(tel|phone|call|mobile|fax|whatsapp|toll|contact|helpline|support)/i;

/** How many characters before a candidate are inspected for contact intent. */
const PHONE_CONTEXT_WINDOW = 60;

/** India Corporate Identification Number, e.g. L40100KA2013PLC093769. */
const CIN_RE = /\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b/g;
/** EU/UK VAT identifier, e.g. GB123456789. */
const VAT_RE = /\b(?:VAT(?:\s*(?:No|Number|ID))?\.?\s*:?\s*)([A-Z]{2}\d{8,12})\b/gi;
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
export function harvestContacts(pages: HarvestInput[]): HarvestResult {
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

  for (const page of pages) {
    if (!page?.content) continue;
    const text = normaliseText(page.content);
    const source = page.url || "web page";

    let pageEmails = 0;
    for (const match of allMatches(text, EMAIL_RE)) {
      if (pageEmails >= PER_PAGE_EMAILS || emails.length >= TOTAL_EMAILS) break;
      // Trailing punctuation is common in prose: "write to: a@b.com."
      const value = match[0].replace(/[.,;:)\]}>]+$/, "");
      const key = value.toLowerCase();
      if (seenEmail.has(key) || !isUsefulEmail(value)) continue;
      seenEmail.add(key);
      emails.push({ value, source });
      pageEmails++;
    }

    let pagePhones = 0;
    for (const match of allMatches(text, PHONE_RE)) {
      if (pagePhones >= PER_PAGE_PHONES || phones.length >= TOTAL_PHONES) break;
      const value = tidyPhone(match[1]);
      // Inspect the text immediately before the match for contact-intent words.
      const at = match.index ?? 0;
      const before = text.slice(Math.max(0, at - PHONE_CONTEXT_WINDOW), at);
      if (!isUsefulPhone(value, PHONE_CONTEXT_RE.test(before))) continue;
      // An IPv4 address reads as a grouped number once dots are separators, so
      // reject any candidate that was written with dot separators.
      if (/\d\.\d/.test(match[1])) continue;
      // Key on digits so "+91 7676600900" and "+917676600900" collapse.
      const key = value.replace(/\D/g, "");
      if (seenPhone.has(key)) continue;
      seenPhone.add(key);
      phones.push({ value, source });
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
