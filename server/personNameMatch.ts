/**
 * Person-name identity for merging people found by different legs of the pipeline.
 *
 * The registry files a person's full legal name ("Tarun Sanjay Mehta"); a web page
 * and a model both print what people actually call them ("Tarun Mehta"). Matching on
 * an exact normalised string therefore keeps both, and the user sees one director
 * twice at two different evidence tiers, which reads as two directors.
 *
 * The rule implemented here is deliberately narrow: two names refer to the same
 * person only when the first and last tokens agree and the difference is confined to
 * middle tokens. That is the one variation Indian registry filings actually exhibit
 * against common usage (a patronymic or middle name that usage drops). It does NOT
 * merge on surname alone, initials, nicknames, or first name alone, because those
 * genuinely collide: a board with two Mehtas is ordinary, and merging them would
 * fabricate a person who does not exist. A missed merge shows a duplicate row; a
 * wrong merge attaches one director's DIN to another's name, so the asymmetry in
 * cost justifies the asymmetry in aggressiveness.
 */

/** Honorifics and post-nominals that carry no identity. */
const TITLE_TOKENS = new Set([
  "mr", "mrs", "ms", "miss", "dr", "prof", "shri", "sri", "smt", "sh",
  "jr", "sr", "ii", "iii", "iv",
]);

/** Lowercase alphabetic tokens with honorifics and punctuation removed. */
export function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(t => t.length > 0 && !TITLE_TOKENS.has(t));
}

/**
 * Exact-identity key. Two names sharing this key are certainly the same person,
 * so it stays the primary map key and the cheap path.
 */
export function exactNameKey(name: string): string {
  return nameTokens(name).join("");
}

/**
 * Same person under a middle-name variation?
 *
 * True when both names have at least two tokens, the first tokens match, the last
 * tokens match, and one token sequence is a subsequence of the other — i.e. the
 * longer name only adds middle tokens. False for single-token names, which carry
 * too little information to merge on.
 */
export function isSamePersonVariant(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (ta.length < 2 || tb.length < 2) return false;
  if (ta[0] !== tb[0]) return false;
  if (ta[ta.length - 1] !== tb[tb.length - 1]) return false;
  const [shortT, longT] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  // Every token of the shorter name must appear in the longer one, in order.
  let i = 0;
  for (const tok of longT) {
    if (i < shortT.length && shortT[i] === tok) i += 1;
  }
  return i === shortT.length;
}

/**
 * Find the key of an already-seen person who is the same person as `name`.
 *
 * Takes `entries` of `[key, originalName]` rather than keys alone, because
 * `exactNameKey` collapses tokens ("tarunsanjaymehta") and token structure is
 * exactly what variant matching needs — matching against the key form would always
 * fail. Returns the exact key when present, otherwise the single variant match.
 * When more than one candidate matches, returns undefined: an ambiguous merge is
 * the case where guessing attaches the wrong DIN to the wrong person.
 */
export function findPersonKey(
  name: string,
  entries: Iterable<[string, string]>,
): string | undefined {
  const exact = exactNameKey(name);
  const all = Array.from(entries);
  if (all.some(([k]) => k === exact)) return exact;
  const matches = all.filter(([, original]) => isSamePersonVariant(name, original));
  return matches.length === 1 ? matches[0][0] : undefined;
}
