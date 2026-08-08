/**
 * Tofler adapter — deterministic officer and registered-detail retrieval for Indian
 * companies, keyed by CIN.
 *
 * WHY THIS SOURCE, AND WHY ONLY THIS ONE
 *
 * Three Indian registry-flavoured sources were probed live before writing any code:
 *
 * | Source | Result |
 * |---|---|
 * | ZaubaCorp | 403 direct; Cloudflare "Just a moment..." via Jina |
 * | MCA portal | 403 (POST + session + captcha) |
 * | Tofler | **200, 411 KB, full officer table** |
 *
 * So Zauba and MCA cannot be adapters — building them would ship code that always
 * fails. Tofler is the one that answers the officer question, and it answers it
 * *structurally*: an HTML table with `Designation | Name | DIN/PAN | Tenure`, which
 * regex reads exactly and an LLM would only add uncertainty to.
 *
 * ACCESS DISCIPLINE
 *
 * `tofler.in/robots.txt` explicitly allows `/*​/company/*` for `User-agent: *` while
 * disallowing the paywalled areas (`/companyinfo/*`, `/buycompanyreport`, `/plus/*`).
 * We fetch only the allowed path, one request per company, identify honestly in the
 * User-Agent, and never touch the paid endpoints. Note that Jina Reader gets a 403
 * here — Tofler blocks that proxy's range — so this adapter fetches directly. That
 * is the opposite of the site-blocking pattern elsewhere in the codebase, which is
 * why it does not reuse `hostedSearch`.
 *
 * WHAT THIS SOURCE CANNOT SUPPORT
 *
 * There is no appointment-date or cessation column — only a tenure duration. The
 * page therefore supports "currently listed as" and must never be presented as a
 * verified appointment history. Financials are paywalled and are not read.
 */

/** One officer row as Tofler publishes it. */
export interface ToflerOfficer {
  /** Normalised role, e.g. "Managing Director", "CEO", "CFO", "Director". */
  designation: string;
  name: string;
  /** Director Identification Number, when disclosed. KMP rows are masked. */
  din?: string;
  /** Raw tenure string, e.g. "11 years". A duration, NOT an appointment date. */
  tenure?: string;
}

/** Registered particulars from the "Registered Details" block. */
export interface ToflerRegisteredDetails {
  cin?: string;
  pan?: string;
  incorporationYear?: string;
  /** De-obfuscated from Tofler's `[at]`/`[dot]` encoding. */
  companyEmail?: string;
  paidUpCapital?: string;
  authorisedCapital?: string;
  lastAgm?: string;
  companyType?: string;
}

export interface ToflerRecord {
  cin: string;
  sourceUrl: string;
  retrievedAt: string;
  officers: ToflerOfficer[];
  details: ToflerRegisteredDetails;
}

export type ToflerOutcome =
  | { status: "ok"; record: ToflerRecord }
  /** Fetched, but the officer table was absent — layout change or unknown CIN. */
  | { status: "no_data"; sourceUrl: string }
  /** Blocked, rate-limited or unreachable. Distinguished so callers never read a block page as data. */
  | { status: "blocked"; sourceUrl: string; httpStatus?: number }
  | { status: "invalid_cin" };

const TOFLER_TIMEOUT_MS = 20_000;

/**
 * Indian CIN: 1 letter + 5 digits + 2 letters + 4 digits + 3 letters + 6 digits.
 * Validated rather than trusted, because the CIN goes straight into a URL.
 */
const CIN_RE = /^[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}$/;

export function isValidCin(cin: string): boolean {
  return CIN_RE.test(cin.trim());
}

/**
 * Tofler writes contact emails as `name[at]domain[dot]com` to deter scrapers.
 * Left encoded, the email harvester's `@` requirement never matches, so a genuinely
 * useful corporate mailbox is silently lost.
 */
export function deobfuscateEmail(raw: string): string {
  return raw
    .trim()
    .replace(/\s*\[\s*at\s*\]\s*/gi, "@")
    .replace(/\s*\(\s*at\s*\)\s*/gi, "@")
    .replace(/\s*\[\s*dot\s*\]\s*/gi, ".")
    .replace(/\s*\(\s*dot\s*\)\s*/gi, ".")
    .replace(/\s+/g, "");
}

/** Decode the small set of HTML entities that appear inside these table cells. */
function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

/** Strip tags and collapse whitespace, preserving the visible text only. */
function cellText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalise Tofler's inconsistent designation casing.
 *
 * Observed live: `Ceo`, `Cfo`, `Managing Director`, `Additional Director`. Acronym
 * roles arrive title-cased, which reads as a typo in the UI and breaks equality
 * against roles harvested elsewhere.
 */
export function normaliseDesignation(raw: string): string {
  const t = cellText(raw).replace(/\s+/g, " ").trim();
  if (!t) return "";
  const acronyms: Record<string, string> = {
    ceo: "CEO",
    cfo: "CFO",
    cto: "CTO",
    coo: "COO",
    cmo: "CMO",
    cio: "CIO",
    chro: "CHRO",
    md: "Managing Director",
  };
  const lower = t.toLowerCase();
  if (acronyms[lower]) return acronyms[lower];
  // Title-case each word but keep known acronyms upper.
  return t
    .split(" ")
    .map(w => (acronyms[w.toLowerCase()] ? acronyms[w.toLowerCase()] : w))
    .join(" ");
}

/**
 * A masked identifier must not become a literal value. Tofler prints
 * `&lt;HIDDEN&gt;` for KMP rows, since they hold a PAN rather than a DIN.
 */
function cleanDin(raw: string): string | undefined {
  const t = cellText(raw);
  if (!t || /hidden|not available|n\/?a|-{2,}/i.test(t)) return undefined;
  // A DIN is 8 digits; a PAN is 10 alphanumerics. Accept only a DIN shape here.
  const m = /\b(\d{8})\b/.exec(t);
  return m ? m[1] : undefined;
}

/**
 * Parse the `#people-module` officer table.
 *
 * Scoped to that section deliberately: the page carries several other tables
 * (financial summaries, related companies) whose rows would otherwise be read as
 * people. Exported for tests.
 */
export function parseToflerOfficers(html: string): ToflerOfficer[] {
  const section = /id=["']people-module["'][\s\S]*?<\/section>/i.exec(html);
  const scope = section ? section[0] : "";
  if (!scope) return [];

  const body = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(scope);
  if (!body) return [];

  const officers: ToflerOfficer[] = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let row: RegExpExecArray | null;
  while ((row = rowRe.exec(body[1])) !== null) {
    const cells: string[] = [];
    const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    let cell: RegExpExecArray | null;
    while ((cell = cellRe.exec(row[1])) !== null) cells.push(cell[1]);
    if (cells.length < 2) continue;

    const designation = normaliseDesignation(cells[0]);

    /**
     * The name cell contains a "Shareholder" badge div alongside the name. Taking the
     * cell text wholesale yields "Anita Ramachandran Shareholder", so prefer the
     * anchor text when present — KMP rows have no anchor and fall back to cell text
     * with badge labels removed.
     */
    const anchor = /<a[^>]*>([\s\S]*?)<\/a>/i.exec(cells[1]);
    let name = anchor
      ? cellText(anchor[1])
      : cellText(cells[1].replace(/<div[^>]*class=["'][^"']*badge[^"']*["'][\s\S]*?<\/div>/gi, " "));
    name = name.replace(/\b(shareholder|signatory|promoter)\b/gi, "").replace(/\s+/g, " ").trim();

    if (!designation || !name) continue;

    officers.push({
      designation,
      name,
      din: cells[2] ? cleanDin(cells[2]) : undefined,
      tenure: cells[3] ? cellText(cells[3]) || undefined : undefined,
    });
  }
  return officers;
}

/**
 * Parse the "Registered Details" label/value block.
 *
 * The markup is a flat sequence of `<h3>label</h3><span>value</span>` pairs rather
 * than a table, so this works on the text projection: find the label, take the next
 * non-empty line.
 *
 * CRITICAL SCOPING: the labels are ordinary words that also appear as `<th>` headers
 * in unrelated tables further down the page. Matching page-wide made "Paid up
 * Capital" resolve to "Common Directors" (the next header in a peer-companies table)
 * and "Type" resolve to "Address" (a header in the locations table). So the search is
 * confined to the registered-details region before any label lookup happens.
 *
 * Exported for tests.
 */
export function parseToflerDetails(html: string): ToflerRegisteredDetails {
  /**
   * Narrow to the registered-details block. It starts at the "Registered Details"
   * heading; `</section>` bounds it, with a generous character cap as a fallback for
   * markup that omits the closing tag.
   *
   * The phrase occurs FOUR times on a live page (measured: offsets 15478, 283719,
   * 283929, 286926 on boAt), and the first is a nav/menu link ~269 KB before the
   * actual data. Anchoring on the first occurrence therefore scoped to a region
   * containing no values at all, which turned a wrong-value bug into a no-value bug.
   * So choose the occurrence that is actually followed by the field labels.
   */
  let scope = html;
  const candidates: string[] = [];
  const anchorRe = /Registered\s+Details/gi;
  let a: RegExpExecArray | null;
  while ((a = anchorRe.exec(html)) !== null) {
    const rest = html.slice(a.index, a.index + 12_000);
    const end = /<\/section>/i.exec(rest);
    candidates.push(end ? rest.slice(0, end.index) : rest);
  }
  /**
   * Score each candidate by how many of the expected labels it contains, and take the
   * richest. A nav link scores 0; the real block scores several. Falls back to the
   * whole document only when the heading is absent entirely.
   */
  const LABELS = ["CIN", "PAN", "Incorporation", "Company Email", "Paid up Capital", "Authorised Capital", "AGM"];
  let best = -1;
  for (const c of candidates) {
    const score = LABELS.filter(l => new RegExp(`>\\s*${l}\\s*<`, "i").test(c)).length;
    if (score > best) {
      best = score;
      scope = c;
    }
  }
  if (best <= 0) scope = html;

  const text = decodeEntities(
    scope
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, "\n"),
  );
  const lines = text
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean);

  const after = (label: string): string | undefined => {
    const i = lines.findIndex(l => l.toLowerCase() === label.toLowerCase());
    if (i === -1 || i + 1 >= lines.length) return undefined;
    const v = lines[i + 1];
    // A following label rather than a value means the field is absent.
    if (/^(CIN|PAN|Incorporation|Company Email|Paid up Capital|Authorised Capital|AGM|Type)$/i.test(v)) {
      return undefined;
    }
    return v;
  };

  const rawEmail = after("Company Email");
  const incorporation = after("Incorporation");

  return {
    cin: after("CIN"),
    pan: after("PAN"),
    // "2012, 14.3 years" -> "2012"
    incorporationYear: incorporation ? /(\d{4})/.exec(incorporation)?.[1] : undefined,
    companyEmail: rawEmail ? validEmailOrUndefined(deobfuscateEmail(rawEmail)) : undefined,
    paidUpCapital: after("Paid up Capital"),
    authorisedCapital: after("Authorised Capital"),
    lastAgm: after("AGM"),
    companyType: after("Type"),
  };
}

/**
 * Tofler truncates long email addresses in the markup itself — boAt's arrives as
 * `iml[dot]secretarial[at]imaginemarketingindia[dot]c`, missing the final "om".
 * A truncated address is worse than none: it looks plausible, passes a naive regex,
 * and would be presented to the user as a verified contact that silently bounces.
 *
 * So require a TLD of at least two characters and reject the known-truncated shape.
 * Exported for tests.
 */
export function validEmailOrUndefined(email: string): string | undefined {
  const e = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(e)) return undefined;
  return e;
}

/**
 * Fetch and parse one company by CIN.
 *
 * The URL is CIN-addressed and the slug is decorative — verified live, where
 * `/nykaa/company/<CIN>`, `/company/<CIN>` and `/x/company/<CIN>` all returned the
 * identical page. So no name-to-slug guessing is needed, which removes the usual
 * failure mode of directory adapters.
 */
export async function fetchToflerByCin(cin: string): Promise<ToflerOutcome> {
  const clean = cin.trim().toUpperCase();
  if (!isValidCin(clean)) return { status: "invalid_cin" };

  const sourceUrl = `https://www.tofler.in/company/${clean}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOFLER_TIMEOUT_MS);
  try {
    const res = await fetch(sourceUrl, {
      headers: {
        // Identify honestly. Tofler blocks GPTBot outright while allowing
        // OAI-SearchBot, so they clearly care who is asking.
        "User-Agent": "LeadLine/1.0 (+company-research; contact via app owner)",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-IN,en;q=0.9",
      },
      signal: controller.signal,
      redirect: "follow",
    });
    if (!res.ok) return { status: "blocked", sourceUrl, httpStatus: res.status };

    const html = await res.text();
    // A Cloudflare interstitial returns 200 with a challenge body — the silent-failure
    // shape that must never be read as data.
    if (/just a moment|checking your browser|cf-browser-verification/i.test(html.slice(0, 4000))) {
      return { status: "blocked", sourceUrl, httpStatus: res.status };
    }

    const officers = parseToflerOfficers(html);
    const details = parseToflerDetails(html);
    if (officers.length === 0 && !details.cin) return { status: "no_data", sourceUrl };

    return {
      status: "ok",
      record: {
        cin: clean,
        sourceUrl,
        retrievedAt: new Date().toISOString(),
        officers,
        details,
      },
    };
  } catch {
    return { status: "blocked", sourceUrl };
  } finally {
    clearTimeout(timer);
  }
}
