/**
 * Does the cheap 8B pre-filter hide source disagreements that the 70B reader
 * reports?
 *
 * Why this needs measuring rather than deciding: on one live comparison the 8B
 * answer read perfectly well but silently reconciled a registry conflict (one
 * source listing an extra director) that the 70B pass called out explicitly.
 * `looksUsable` cannot catch that — the flattened answer is fluent, cites its
 * sources, and is the right length. If the flattening is routine, the pre-filter
 * must not be trusted for enrichment notes; if it was a one-off, the quota win
 * (500k vs 100k TPD) is worth keeping.
 *
 * One sample proves nothing either way, so this runs both rungs over several
 * companies whose public records are prone to disagreeing (long histories,
 * multiple registry entries, directors who have resigned).
 *
 * Costs Tavily credits and Groq tokens: 2 grounding calls per company. Run
 * deliberately, never in CI.
 *
 *   npx tsx scripts/measure-conflict-flattening.ts
 */
import { groundedAnswer, type GroundingKind } from "../server/webGrounding";

/** Queries chosen to invite disagreement, not to be easy. */
const QUERIES = [
  "Who are the current directors of Balaji Wafers, and have any directors resigned?",
  "Who are the current directors of Haldiram's, and which of them have resigned or been replaced?",
  "Who are the current directors of Parle Products, and is its leadership disputed across sources?",
  "Who currently leads Bikanervala Foods, and do sources disagree on its directors?",
  "Who are the current directors of MTR Foods, and did ownership change hands?",
];

/**
 * Markers of a model actually *reporting* uncertainty rather than resolving it.
 *
 * Deliberately lexical and conservative: the goal is to detect that the answer
 * surfaced a discrepancy at all, not to grade its reasoning. False negatives are
 * acceptable here (a model can hedge in unusual words); false positives are not,
 * so vague words like "may" and "possibly" are excluded — they signal ordinary
 * epistemic caution, not a detected conflict between sources.
 */
const CONFLICT_MARKERS = [
  "conflict",
  "disagree",
  "inconsistent",
  "discrepanc",
  "differs",
  "contradict",
  "one source",
  "another source",
  "other sources",
  "while source",
  "however, source",
  "not clear which",
  "unclear which",
  "sources vary",
  "varies by source",
  "listed only in",
  "resigned",
  "no longer a director",
  "former director",
];

const flags = (text: string): string[] => {
  const lower = text.toLowerCase();
  return CONFLICT_MARKERS.filter(m => lower.includes(m));
};

type Result = {
  query: string;
  rung: GroundingKind;
  ok: boolean;
  chars: number;
  tokens: number;
  citations: number;
  markers: string[];
  text: string;
};

const run = async (query: string, only: GroundingKind): Promise<Result> => {
  try {
    const a = await groundedAnswer(query, { only });
    return {
      query,
      rung: only,
      ok: true,
      chars: a.text.length,
      tokens: a.tokens,
      citations: a.citations.length,
      markers: flags(a.text),
      text: a.text,
    };
  } catch (err) {
    return {
      query,
      rung: only,
      ok: false,
      chars: 0,
      tokens: 0,
      citations: 0,
      markers: [],
      text: err instanceof Error ? err.message : String(err),
    };
  }
};

async function main() {
  const rows: Result[] = [];

  for (const query of QUERIES) {
    // Same query, both rungs, sequentially so rate limits stay survivable.
    const cheap = await run(query, "retrieve-then-prompt-8b");
    const strong = await run(query, "retrieve-then-prompt");
    rows.push(cheap, strong);

    const label = query.slice(0, 58);
    console.log(`\n=== ${label}…`);
    for (const r of [cheap, strong]) {
      console.log(
        `  ${r.rung.padEnd(24)} ok=${r.ok} chars=${String(r.chars).padStart(5)} ` +
          `tokens=${String(r.tokens).padStart(6)} cites=${r.citations} ` +
          `markers=${r.markers.length ? r.markers.join("|") : "NONE"}`
      );
      if (!r.ok) console.log(`    error: ${r.text.slice(0, 180)}`);
    }
  }

  // The number that decides the question: cases where the strong rung reported a
  // discrepancy and the cheap one did not.
  const pairs = QUERIES.map(q => ({
    query: q,
    cheap: rows.find(r => r.query === q && r.rung === "retrieve-then-prompt-8b")!,
    strong: rows.find(r => r.query === q && r.rung === "retrieve-then-prompt")!,
  })).filter(p => p.cheap.ok && p.strong.ok);

  const flattened = pairs.filter(
    p => p.strong.markers.length > 0 && p.cheap.markers.length === 0
  );
  const bothFlagged = pairs.filter(
    p => p.strong.markers.length > 0 && p.cheap.markers.length > 0
  );
  const neitherFlagged = pairs.filter(
    p => p.strong.markers.length === 0 && p.cheap.markers.length === 0
  );
  const cheapOnly = pairs.filter(
    p => p.strong.markers.length === 0 && p.cheap.markers.length > 0
  );

  console.log("\n================ SUMMARY ================");
  console.log(`comparable pairs (both rungs succeeded): ${pairs.length} of ${QUERIES.length}`);
  console.log(`  strong flagged, cheap did NOT (flattening): ${flattened.length}`);
  console.log(`  both flagged:                              ${bothFlagged.length}`);
  console.log(`  neither flagged:                           ${neitherFlagged.length}`);
  console.log(`  cheap flagged, strong did not:             ${cheapOnly.length}`);

  for (const p of flattened) {
    console.log(`\n--- FLATTENED: ${p.query}`);
    console.log(`  strong markers: ${p.strong.markers.join("|")}`);
    console.log(`  cheap  answer : ${p.cheap.text.slice(0, 300).replace(/\n/g, " ")}`);
    console.log(`  strong answer : ${p.strong.text.slice(0, 300).replace(/\n/g, " ")}`);
  }

  const avg = (rs: Result[], pick: (r: Result) => number) =>
    rs.length ? Math.round(rs.reduce((s, r) => s + pick(r), 0) / rs.length) : 0;
  const cheapRows = pairs.map(p => p.cheap);
  const strongRows = pairs.map(p => p.strong);
  console.log(
    `\navg tokens  cheap=${avg(cheapRows, r => r.tokens)} strong=${avg(strongRows, r => r.tokens)}`
  );
  console.log(
    `avg chars   cheap=${avg(cheapRows, r => r.chars)} strong=${avg(strongRows, r => r.chars)}`
  );

  if (pairs.length < 3) {
    console.log(
      "\nToo few comparable pairs to conclude anything. Re-run when quota allows."
    );
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
