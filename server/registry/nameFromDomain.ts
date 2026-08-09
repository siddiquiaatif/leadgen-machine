/**
 * Derive candidate legal names from a corporate domain.
 *
 * Why this exists — measured on Zomato Limited (09 Aug 2026). The company renamed to
 * Eternal Limited and moved its corporate site to `eternal.com`. GLEIF is name-keyed,
 * so searching the stored name returns `ambiguous` with four SUBSIDIARIES and no
 * parent:
 *
 *   "Zomato Limited"  -> ambiguous: ZOMATO ENTERTAINMENT / PAYMENTS / HYPERPURE / FOODS
 *   "Eternal Limited" -> resolved:  LEI 335800T4VOF9ETHF8W59, CIN L93030DL2010PLC198141
 *
 * No amount of retrying the stored name can fix that, because no LEI record carries
 * "Zomato" as its legal name any more. The company's own redirect, however, states the
 * new identity plainly: it sends every corporate path to `eternal.com`. That domain is
 * therefore evidence about the current legal name, and it is self-declared by the
 * company rather than inferred by a model.
 *
 * This module does the small, boring part: turn a registrable domain into the handful
 * of name spellings a register might hold. Deliberately NOT a name resolver — it
 * proposes candidates, and GLEIF decides. A proposal that matches nothing costs one
 * request and returns `no_lei`, which is the correct outcome for a domain that does
 * not correspond to a filed name.
 */

/**
 * Domain labels that never carry a company's identity. Stripped before deriving a name
 * so `corporate.example.com` and `www.example.com` both propose "example".
 */
const NOISE_LABELS = new Set([
  "www",
  "www2",
  "web",
  "corporate",
  "corp",
  "investors",
  "investor",
  "ir",
  "about",
  "group",
  "global",
  "home",
  "portal",
]);

/**
 * Legal-form suffixes to APPEND when proposing candidates.
 *
 * A domain almost never contains the legal form (`eternal.com`, not
 * `eternallimited.com`), while a register almost always records it. Proposing the bare
 * label plus common forms covers both without the caller needing to know the
 * jurisdiction's conventions.
 *
 * Ordered by prevalence in the registers this app actually reaches. The bare label goes
 * first because GLEIF's own fuzzy matching resolved "Eternal" to ETERNAL LIMITED
 * unaided, so the cheapest candidate is often sufficient.
 */
const FORM_SUFFIXES = ["", " Limited", " Ltd", " Private Limited", " Inc", " Corporation"];

/** Split a domain label run into words: `imaginemarketing` stays one token, `imagine-marketing` becomes two. */
function labelToWords(label: string): string {
  return label
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Title-case for display parity with register spellings; GLEIF matching is case-insensitive. */
function titleCase(s: string): string {
  return s.replace(/\b[a-z]/g, c => c.toUpperCase());
}

/**
 * The identity-bearing label of a registrable domain: `eternal.com` -> `eternal`,
 * `www.eternal.co.uk` -> `eternal`. Returns undefined when nothing usable remains.
 */
export function identityLabel(domainOrHost: string): string | undefined {
  const host = (domainOrHost || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "");
  if (!host) return undefined;

  const labels = host.split(".").filter(Boolean);
  if (labels.length === 0) return undefined;

  // Drop the public suffix and any leading noise. Two-part suffixes (`co.uk`, `com.au`)
  // mean the identity label is not simply `labels[length - 2]`, so walk from the left
  // and keep the first label that carries meaning.
  const meaningful = labels.filter(l => !NOISE_LABELS.has(l));
  if (meaningful.length === 0) return undefined;
  const label = meaningful[0];

  // A purely numeric or single-character label tells us nothing about a legal name, and
  // proposing it would spend a register request to learn that.
  if (label.length < 2 || /^\d+$/.test(label)) return undefined;
  return label;
}

/**
 * Candidate legal names for a corporate domain, most-likely first and de-duplicated.
 *
 * Capped deliberately: each candidate is a register request, and the point is to
 * recover a renamed parent, not to brute-force the register's index.
 */
export function candidateNamesFromDomain(domainOrHost: string, limit = 3): string[] {
  const label = identityLabel(domainOrHost);
  if (!label) return [];
  const base = titleCase(labelToWords(label));
  if (!base) return [];

  const out: string[] = [];
  for (const suffix of FORM_SUFFIXES) {
    const candidate = `${base}${suffix}`.trim();
    if (!out.includes(candidate)) out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Would resolving under this domain be redundant?
 *
 * True when the domain's identity label already appears in the name we searched, which
 * means a domain-derived candidate would re-ask the question GLEIF just answered. This
 * is the common case (`nykaa.com` for "Nykaa E-Retail Limited"), so checking it first
 * keeps the extra request to genuine rename situations rather than every lead.
 */
export function domainAgreesWithName(domainOrHost: string, companyName: string): boolean {
  const label = identityLabel(domainOrHost);
  if (!label) return true; // Nothing to learn: treat as agreeing so no request is spent.
  const normalisedName = (companyName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const normalisedLabel = label.replace(/[^a-z0-9]/g, "");
  if (!normalisedLabel || !normalisedName) return true;
  return normalisedName.includes(normalisedLabel);
}
