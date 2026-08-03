/**
 * Measure the two web-grounding rungs against each other on the same query.
 *
 * The chain order in webGrounding.ts currently puts provider-side search first
 * on the assumption it answers better. That assumption is untested, and it is
 * expensive to be wrong about: provider-side search re-feeds results through the
 * model on every cycle, so if the token gap is large the cheap rung may deserve
 * to run first in normal operation.
 *
 * Costs one Tavily credit per query. Run deliberately, not in CI.
 *
 *   npx tsx scripts/compare-grounding.ts "who are the current directors of X"
 */
import { groundedAnswer, type GroundedAnswer, type GroundingKind } from "../server/webGrounding";

const DEFAULT_QUERY =
  "Who founded Balaji Wafers, who are its current directors, and what is the company's official website?";

type Row = {
  rung: GroundingKind;
  ok: boolean;
  tokens: number;
  credits: number;
  ms: number;
  chars: number;
  citations: number;
  servedBy: string;
  detail: string;
};

const run = async (query: string, only: GroundingKind): Promise<Row> => {
  try {
    const a: GroundedAnswer = await groundedAnswer(query, { only });
    return {
      rung: only,
      ok: true,
      tokens: a.tokens,
      credits: a.credits,
      ms: a.ms,
      chars: a.text.length,
      citations: a.citations.length,
      servedBy: a.servedBy ? `${a.servedBy.provider}/${a.servedBy.model}` : "unknown",
      detail: a.text,
    };
  } catch (error) {
    return {
      rung: only,
      ok: false,
      tokens: 0,
      credits: 0,
      ms: 0,
      chars: 0,
      citations: 0,
      servedBy: "-",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
};

const main = async () => {
  const query = process.argv.slice(2).join(" ").trim() || DEFAULT_QUERY;
  console.log(`QUERY\n${query}\n`);

  // Sequential, not parallel: running both at once would have them competing
  // for the same Groq rate-limit window and distort the latency figures.
  const rows = [
    await run(query, "provider-side"),
    await run(query, "retrieve-then-prompt"),
    // The pre-filter reads the same Tavily sources as the rung above it, so the
    // only differences are the reader model and the daily pool it draws on.
    // Printing all three side by side is the only way to judge whether the
    // cheap reading is good enough to keep first in the chain, or whether it
    // merely adds a wasted pass before the stronger one.
    await run(query, "retrieve-then-prompt-8b"),
  ];

  console.log("rung                  ok   tokens  credits    ms  chars  cites  servedBy");
  for (const r of rows) {
    console.log(
      [
        r.rung.padEnd(21),
        (r.ok ? "y" : "n").padEnd(4),
        String(r.tokens).padStart(6),
        String(r.credits).padStart(8),
        String(r.ms).padStart(6),
        String(r.chars).padStart(6),
        String(r.citations).padStart(6),
        `  ${r.servedBy}`,
      ].join(" ")
    );
  }

  const [provider, retrieve] = rows;
  if (provider.ok && retrieve.ok && retrieve.tokens > 0) {
    const ratio = provider.tokens / retrieve.tokens;
    console.log(
      `\nProvider-side spent ${ratio.toFixed(1)}x the tokens of retrieve-then-prompt ` +
        `(${provider.tokens} vs ${retrieve.tokens}).`
    );
    console.log(
      "Token cost alone does not settle the order — read both answers below and " +
        "judge whether the cheaper one actually names the same verified facts."
    );
  }

  const prefilter = rows[2];
  if (prefilter.ok && retrieve.ok) {
    console.log(
      `\n8B pre-filter: ${prefilter.tokens} tokens against ${retrieve.tokens} for the ` +
        `stronger reader, drawn from a separate 500k/day pool. Compare the two answers ` +
        `below on whether the cheap one still reports source disagreements.`
    );
  } else if (!prefilter.ok) {
    console.log(
      `\n8B pre-filter produced no usable answer: ${prefilter.detail}\n` +
        `In normal operation this escalates automatically, costing one extra pass.`
    );
  }

  for (const r of rows) {
    console.log(`\n${"=".repeat(70)}\n${r.rung} ${r.ok ? "" : "(FAILED)"}\n${"=".repeat(70)}`);
    console.log(r.detail);
  }
};

main().catch(error => {
  console.error(error);
  process.exit(1);
});
