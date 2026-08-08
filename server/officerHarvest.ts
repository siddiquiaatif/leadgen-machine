/**
 * Deterministic officer/management harvester.
 *
 * WHAT THIS IS FOR
 * ----------------
 * Named people (Director, Founder, CEO, CFO, CTO) were previously extracted ONLY by
 * the LLM reading scraped text. That has two failure modes measured in this project:
 * the model omits people who are present, and it emits people who are not — including
 * directors of unrelated companies picked up from contaminated aggregator pages.
 *
 * This module is the recall half of the fix. It finds every (name, title) pair that
 * literally appears on a fetched page, with the page URL attached. It makes NO
 * judgement about whether the person is current, senior, or even real.
 *
 * WHAT THIS IS DELIBERATELY NOT
 * -----------------------------
 * Not a verifier. Regex cannot know that "Salil Parekh" is Infosys's CEO rather than
 * a name in a press quote. Precision comes afterwards, from the LLM judging this
 * short candidate list, and from registry cross-check where a register is available.
 * Emitting a candidate is not a claim.
 *
 * LAYOUTS HANDLED (all measured live — see notes/officer-layouts.md)
 * -----------------------------------------------------------------
 *   Nykaa    bare alternating lines, title may span 3 lines, no markup at all
 *   Infosys  `#### Name` heading followed by a plain title line
 *   inline   "Name, Title" and "Name - Title" on one line (common on About pages)
 *   inline   "Title: Name" (common on grievance/nodal-officer pages, which Indian
 *            law requires — a reliably structured source of a named officer)
 */

/** One harvested (name, title) pair with the page it literally appeared on. */
export interface OfficerCandidate {
  name: string;
  title: string;
  /** URL of the page the pair was read from. */
  source: string;
  /**
   * How the pair was recognised. Useful for ranking and for explaining provenance
   * in the UI, since a board page is much stronger evidence than an About page.
   */
  pattern: "adjacent-line" | "heading" | "inline-comma" | "inline-dash" | "title-colon";
  /**
   * True when the source URL looks like a first-party board/leadership page.
   * These are the only pages that are self-updating when a director departs.
   */
  fromOfficerPage: boolean;
}

/**
 * Closed title vocabulary.
 *
 * A closed list is the whole point: an open-ended "capitalised words near a name"
 * rule would harvest every product name and city on the page. Ordered longest-first
 * at match time so "Chief Executive Officer" wins over "Chief".
 *
 * Sources for this list: Indian Companies Act designations (Managing Director,
 * Whole-time Director, Independent Director, Nodal Officer, Company Secretary,
 * Compliance Officer), plus standard C-suite and startup titles.
 */
const TITLE_TERMS = [
  // Board designations
  "executive chairperson", "executive chairman", "non-executive chairman",
  "chairperson", "chairman", "chairwoman", "vice chairman", "vice chairperson",
  "managing director", "joint managing director", "deputy managing director",
  "whole-time director", "wholetime director", "whole time director",
  "executive director", "non-executive director", "independent director",
  "lead independent director", "nominee director", "additional director",
  "alternate director", "director",
  // C-suite (long forms before short, and before the acronyms)
  "chief executive officer", "chief operating officer", "chief financial officer",
  "chief technology officer", "chief technical officer", "chief marketing officer",
  "chief information officer", "chief product officer", "chief revenue officer",
  "chief business officer", "chief human resources officer", "chief people officer",
  "chief compliance officer", "chief investment officer", "chief legal officer",
  "chief strategy officer", "chief digital officer", "chief data officer",
  "chief security officer", "chief risk officer", "chief medical officer",
  "chief scientific officer", "chief commercial officer", "chief growth officer",
  "chief of staff", "chief executive",
  "ceo", "coo", "cfo", "cto", "cmo", "cio", "cpo", "cro", "chro", "cbo",
  // Founders
  "co-founder", "cofounder", "founder", "founding partner",
  // Statutory officers — Indian law requires these to be named publicly, which
  // makes grievance pages a dependable source of one real, current officer.
  "company secretary", "compliance officer", "nodal officer",
  "grievance officer", "grievance redressal officer", "nodal grievance officer",
  "data protection officer", "principal officer",
  // Senior management
  "president", "vice president", "senior vice president", "executive vice president",
  "general manager", "managing partner", "partner", "proprietor",
  "head of sales", "head of marketing", "head of engineering", "head of operations",
  "sales head", "marketing head", "business head",
];

/** Longest-first so "chief executive officer" is preferred over "chief executive". */
const TITLE_TERMS_SORTED = [...TITLE_TERMS].sort((a, b) => b.length - a.length);

/**
 * A line is title-ish when it is SHORT and made mostly of title vocabulary.
 *
 * The length cap is what stops prose from qualifying: a sentence mentioning a
 * director ("The board appointed a new managing director in May after...") contains
 * the vocabulary but is far too long to be a title label.
 */
const MAX_TITLE_LINE = 90;

/**
 * Words allowed to remain after title terms are stripped.
 *
 * Real titles contain structural filler: "Co-founder and Chairman **of the** Board",
 * "Chief Executive Officer **&** Managing Director". Requiring pure connectors was
 * too strict and rejected Infosys's actual chairman title.
 *
 * The list stays closed and tiny — admitting arbitrary words here would let prose
 * qualify as a title, which the MAX_TITLE_LINE cap alone does not prevent.
 */
const TITLE_FILLER = new Set([
  "and", "of", "the", "to", "for", "at", "in", "on", "&", "＆",
  "board", "company", "group", "india", "global", "designate", "elect",
]);

/** Connector-only residue, e.g. commas, ampersands, slashes, dashes. */
const TITLE_GLUE_RE = /^[\s,&/·|—–-]*$/;

/** True when a residual token is acceptable filler rather than foreign content. */
function isTitleResidue(token: string): boolean {
  if (TITLE_GLUE_RE.test(token)) return true;
  return TITLE_FILLER.has(token.replace(/[^a-z＆&]/g, ""));
}

/**
 * True when the line consists of title vocabulary and connectors only.
 * "Executive Chairperson," → true. "Falguni Nayar" → false.
 */
export function isTitleLine(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > MAX_TITLE_LINE) return false;
  // Strip every known title term, then require that only glue characters remain.
  let residue = t.toLowerCase();
  let matched = false;
  for (const term of TITLE_TERMS_SORTED) {
    if (residue.includes(term)) {
      residue = residue.split(term).join(" ");
      matched = true;
    }
  }
  if (!matched) return false;
  // Allow "and", commas, ampersands, slashes and dashes between the terms.
  return residue
    .split(/\s+/)
    .filter(Boolean)
    .every(isTitleResidue);
}

/**
 * Tokens that disqualify a line from being a person's name.
 *
 * Without this, page furniture ("Board Of Directors", "Read Bio", "Privacy Policy",
 * "Investor Relations") reads as a perfectly well-formed capitalised name.
 */
const NAME_STOPWORDS = new Set([
  "board", "directors", "director", "leadership", "management", "team", "profiles",
  "read", "bio", "biography", "more", "view", "learn", "know", "click", "here",
  "privacy", "policy", "terms", "conditions", "cookie", "cookies", "sitemap",
  "investor", "investors", "relations", "contact", "about", "home", "shop", "cart",
  "login", "sign", "register", "search", "menu", "close", "next", "previous",
  "committee", "committees", "corporate", "governance", "annual", "report",
  "download", "pdf", "email", "phone", "address", "office", "registered",
  "company", "limited", "ltd", "private", "inc", "llp", "plc", "corporation",
  "experience", "app", "mobile", "download", "follow", "us", "social",
  "copyright", "rights", "reserved", "all", "faq", "faqs", "help", "support",
  "designate", "designation", "profile", "meet", "our", "the", "and",
]);

/**
 * Structural name test: 2–5 capitalised words, allowing initials and particles.
 *
 * Names must be recognised structurally because the set of human names is open —
 * no list can enumerate them. This accepts "Nandan M. Nilekani", "D. Sundaram",
 * "Falguni Nayar", "Seshashayee Sridhara"; it rejects "Board Of Directors" via the
 * stopword check and rejects prose via the word-count cap.
 */
export function isNameLine(line: string): boolean {
  const t = line.trim().replace(/[,:;]+$/, "");
  if (!t || t.length < 4 || t.length > 60) return false;
  // A name line must not itself be a title.
  if (isTitleLine(t)) return false;
  // Reject anything with digits, URLs, emails or markup residue.
  if (/[0-9@|]|https?:|www\.|\.(com|in|org|net)\b/i.test(t)) return false;
  const words = t.split(/\s+/);
  if (words.length < 2 || words.length > 5) return false;

  let realWords = 0;
  for (const w of words) {
    const bare = w.replace(/[.'’-]/g, "");
    if (!bare) return false;
    const lower = bare.toLowerCase();
    // Particles common in names are allowed but do not count toward the minimum.
    if (["de", "van", "der", "von", "da", "di", "bin", "al", "ibn", "el"].includes(lower)) {
      continue;
    }
    if (NAME_STOPWORDS.has(lower)) return false;
    // Each significant word must start with a capital.
    if (!/^[A-Z]/.test(bare)) return false;
    // Single letters are initials ("M."), which are fine but not significant words.
    if (bare.length > 1) realWords += 1;
  }
  // Require at least two substantive words so "D. S." alone is rejected.
  return realWords >= 2;
}

/** Strip markdown so heading/list/emphasis syntax does not defeat the matchers. */
function cleanLine(raw: string): string {
  return raw
    .replace(/^#{1,6}\s*/, "")          // headings
    .replace(/^[*\-+]\s+/, "")          // list bullets
    .replace(/\*\*|__|[*_`]/g, "")      // emphasis
    .replace(/\s+/g, " ")
    .trim();
}

/** True for lines that are images, links or nav furniture rather than content. */
function isSkippableLine(raw: string): boolean {
  const t = raw.trim();
  if (!t) return true;
  // Image lines repeat the person's name in alt text and would double-count.
  if (/^!\[/.test(t)) return true;
  // Pure link lines ("[Read Bio](...)").
  if (/^\[[^\]]*\]\([^)]*\)\s*$/.test(t)) return true;
  if (/^\s*[*\-+]\s*\[[^\]]*\]\([^)]*\)\s*$/.test(t)) return true;
  return false;
}

/** URL shapes that indicate a first-party board/leadership page. */
const OFFICER_PAGE_RE =
  /\b(board[-_]?of[-_]?directors|board[-_]?members|leadership|management[-_]?team|our[-_]?team|management[-_]?profiles|key[-_]?managerial|senior[-_]?management|grievance|nodal[-_]?officer)\b/i;

export function isOfficerPageUrl(url: string): boolean {
  return OFFICER_PAGE_RE.test(url);
}

/** Normalise a harvested title: collapse glue, drop trailing punctuation. */
function tidyTitle(parts: string[]): string {
  return parts
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/^[\s,&/-]+|[\s,&/-]+$/g, "")
    .trim();
}

/** Dedupe key: same person + same title, regardless of spacing or case. */
function candidateKey(name: string, title: string): string {
  return `${name.toLowerCase().replace(/[^a-z]/g, "")}|${title.toLowerCase().replace(/[^a-z]/g, "")}`;
}

const MAX_CANDIDATES = 40;

/**
 * Harvest (name, title) pairs from one page's full text.
 *
 * Pass the FULL text, not a truncated prompt slice: board pages routinely place the
 * eleventh director past any reasonable character budget, and regex has no token cost.
 */
export function harvestOfficersFromPage(text: string, sourceUrl: string): OfficerCandidate[] {
  const out: OfficerCandidate[] = [];
  const seen = new Set<string>();
  const fromOfficerPage = isOfficerPageUrl(sourceUrl);

  const push = (name: string, title: string, pattern: OfficerCandidate["pattern"]) => {
    const n = name.trim().replace(/[,:;]+$/, "");
    const t = title.trim();
    if (!n || !t) return;
    const key = candidateKey(n, t);
    if (seen.has(key)) return;
    seen.add(key);
    if (out.length >= MAX_CANDIDATES) return;
    out.push({ name: n, title: t, source: sourceUrl, pattern, fromOfficerPage });
  };

  const rawLines = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const raw of rawLines) {
    if (isSkippableLine(raw)) {
      lines.push("");   // preserve the break so adjacency is not created across a gap
      continue;
    }
    lines.push(cleanLine(raw));
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;

    // --- Inline forms, checked first because they are unambiguous ---------------

    // "Title: Name" — grievance and nodal-officer pages use this almost universally.
    const colon = /^([^:]{3,60}):\s*(.{3,60})$/.exec(line);
    if (colon && isTitleLine(colon[1]) && isNameLine(colon[2])) {
      push(colon[2], colon[1], "title-colon");
      continue;
    }

    // "Name, Title" / "Name - Title" / "Name — Title"
    const inline = /^(.{4,60}?)\s*(?:,|\u2013|\u2014|-|\u00b7|\|)\s*(.{3,90})$/.exec(line);
    if (inline && isNameLine(inline[1]) && isTitleLine(inline[2])) {
      push(inline[1], inline[2], line.includes(",") ? "inline-comma" : "inline-dash");
      continue;
    }

    // --- Adjacent-line form ----------------------------------------------------
    // Name on one line, title on the following line(s). Handles both the bare Nykaa
    // layout and the Infosys `#### Name` heading layout, because cleanLine() has
    // already removed the heading marker.
    if (isNameLine(line)) {
      const titleParts: string[] = [];
      let j = i + 1;
      // Accumulate consecutive title lines so a three-line compound title
      // ("Executive Chairperson," / "Managing Director" / "and Chief Executive
      // Officer") is captured whole instead of truncated at the first line.
      while (j < lines.length && titleParts.length < 4 && lines[j] && isTitleLine(lines[j])) {
        titleParts.push(lines[j]);
        j += 1;
      }
      if (titleParts.length) {
        push(line, tidyTitle(titleParts), "heading");
        i = j - 1;   // don't re-scan the consumed title lines
        continue;
      }
      // Title BEFORE the name is also seen (section-header layouts). Only accept it
      // when the preceding line is a title AND was not already consumed by an
      // earlier person, which the `seen` set handles.
      const prev = i > 0 ? lines[i - 1] : "";
      if (prev && isTitleLine(prev)) {
        push(line, prev, "adjacent-line");
      }
    }
  }

  return out;
}

/**
 * Harvest across every fetched page, strongest evidence first.
 *
 * Ordering is the useful part: candidates from a first-party board page precede
 * candidates from an About page or a news article, so a downstream consumer that
 * truncates the list keeps the best evidence.
 */
export function harvestOfficers(
  pages: Array<{ url: string; text: string }>,
): OfficerCandidate[] {
  const all: OfficerCandidate[] = [];
  for (const page of pages) {
    all.push(...harvestOfficersFromPage(page.text, page.url));
  }
  // Stable partition: officer pages first, order otherwise preserved.
  const officerPage = all.filter(c => c.fromOfficerPage);
  const rest = all.filter(c => !c.fromOfficerPage);

  const merged: OfficerCandidate[] = [];
  const seen = new Set<string>();
  for (const c of [...officerPage, ...rest]) {
    const key = candidateKey(c.name, c.title);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(c);
  }
  return merged.slice(0, MAX_CANDIDATES);
}
