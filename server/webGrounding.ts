/**
 * Web grounding as an interface, not a provider capability.
 *
 * The operation callers want is "answer this query with web grounding". There
 * are two structurally different ways to fulfil it, and the important design
 * decision here is to NOT pretend they are the same:
 *
 *   provider-side  the model searches inside its own inference loop, choosing
 *                  and refining queries as it reads (Groq `browser_search`).
 *                  Higher quality on open-ended research, but each cycle
 *                  re-feeds results through the model, so token cost is high
 *                  and hard to predict.
 *
 *   retrieve-then-prompt
 *                  we fetch ranked snippets ourselves (Tavily), stuff them into
 *                  one prompt, and call a plain chat model. One pass, so far
 *                  fewer tokens and a fixed retrieval cost, but the model cannot
 *                  reformulate a bad query.
 *
 * Modelling both as "a provider with web search" would have buried the
 * retrieval step inside the request adapter and made that cost/quality
 * difference invisible. Instead each rung reports what it spent, so the
 * trade-off is measured rather than assumed — see `scripts/compare-grounding.ts`.
 *
 * MEASURED (2026-08-03, scripts/compare-grounding.ts, same query): provider-side
 * spent 90,775 tokens / 18.6s; retrieve-then-prompt spent 2,026 tokens, 1 credit
 * and 4.8s — 44.8x cheaper — and both named the identical current board.
 * Retrieve-then-prompt also reported that its sources disagreed on the founding
 * year instead of asserting one, which is the behaviour a "verified data"
 * pipeline wants. So it is the PRIMARY rung, not a fallback.
 *
 * RE-MEASURED across a day of real traffic (`scripts/token-budget-report.ts`),
 * because that single-query figure was far too kind to provider-side. Over 33
 * metered calls:
 *
 *   provider-side            11 calls  3,884,072 tokens  avg 353,097  worst 830,809
 *   retrieve-then-prompt-8b   6 calls     10,298 tokens  avg   1,716
 *   retrieve-then-prompt     16 calls      2,232 tokens  avg     140
 *
 * Provider-side was 99.7% of all token spend. The 90,775 sample was a cheap
 * outlier: the search loop runs as many cycles as it likes, and one call can cost
 * 830k against a 200k/day pool — enough to exhaust the day four times over. That
 * is the whole reason this project kept hitting "daily token quota exhausted".
 *
 * Consequences, both enforced below:
 *   1. Provider-side is opt-in (`allowProviderSide`), never an automatic rung.
 *      Its value is reformulating a bad query on an obscure company; that is
 *      worth a deliberate call, not an invisible 353k-token default.
 *   2. It always sends a bounded `max_tokens`. Passing `undefined` let the
 *      router's TPM clamp skip it entirely, since that clamp only narrows a
 *      number already present.
 */

import { invokeAI, type AiResponse } from "./aiRouter";
import { messageText } from "./llmJson";
import { recordGroundingUsage } from "./groundingUsage";
import {
  hasTavilyKey,
  tavilySearch,
  TavilyKeyMissingError,
  type SearchHit,
} from "./tavilySearch";
import type { Route } from "./aiProviders";

/**
 * Output ceiling for provider-side search.
 *
 * Not tuned for answer quality — chosen so that a single call cannot swallow a
 * whole day's pool. A grounded answer about a company's directors ran 464–1,313
 * characters in the conflict measurement, so 4k output tokens is generous for the
 * prose while capping the blast radius. It does NOT bound the search loop's own
 * re-feeding, which is the larger cost, so opt-in gating carries the rest of the
 * protection.
 */
export const PROVIDER_SIDE_MAX_TOKENS = 4096;

export type GroundingKind =
  | "provider-side"
  | "retrieve-then-prompt"
  | "retrieve-then-prompt-8b";

export type Citation = { title: string; url: string };

export type GroundedAnswer = {
  text: string;
  /** Normalised across rungs so extraction never has to know which one ran. */
  citations: Citation[];
  kind: GroundingKind;
  /** Which model produced the prose, for diagnostics and cost attribution. */
  servedBy?: Route;
  /** Model tokens consumed. The headline number in the cost comparison. */
  tokens: number;
  /** Tavily credits consumed; zero for provider-side search. */
  credits: number;
  ms: number;
};

export type GroundingAttempt = { rung: string; error: string };

export class GroundingUnavailableError extends Error {
  attempts: GroundingAttempt[];
  constructor(attempts: GroundingAttempt[]) {
    super(
      `No web-grounding rung could answer. Tried — ${attempts
        .map(a => `${a.rung}: ${a.error}`)
        .join("; ")}`
    );
    this.name = "GroundingUnavailableError";
    this.attempts = attempts;
  }
};

const tokensOf = (r: AiResponse): number =>
  (r as { usage?: { total_tokens?: number } })?.usage?.total_tokens ?? 0;

/**
 * Citations from provider-side search arrive inconsistently — some providers
 * annotate the message, others only embed URLs in the prose. Extract whatever
 * is available so both rungs hand back the same shape.
 */
const citationsFromResponse = (response: AiResponse): Citation[] => {
  const message = response.choices?.[0]?.message as
    | { annotations?: unknown[] }
    | undefined;
  const out: Citation[] = [];

  for (const raw of message?.annotations ?? []) {
    const a = raw as {
      url?: string;
      title?: string;
      url_citation?: { url?: string; title?: string };
    };
    const url = a.url_citation?.url ?? a.url;
    const title = a.url_citation?.title ?? a.title ?? "";
    if (typeof url === "string" && url.startsWith("http")) {
      out.push({ title: title.trim(), url: url.trim() });
    }
  }

  if (out.length === 0) {
    const text = messageText(response.choices?.[0]?.message);
    const urls = text.match(/https?:\/\/[^\s)\]}"'<>]+/g) ?? [];
    for (const url of urls) {
      out.push({ title: "", url: url.replace(/[.,;]+$/, "") });
    }
  }

  const seen = new Set<string>();
  return out.filter(c => (seen.has(c.url) ? false : (seen.add(c.url), true)));
};

/** Fallback rung: let the model run and refine its own searches. */
const providerSideAnswer = async (
  query: string,
  maxTokens?: number
): Promise<GroundedAnswer> => {
  const started = Date.now();
  const response = await invokeAI({
    task: "research",
    webSearch: true,
    // Never `undefined`: the router's TPM clamp only narrows an existing number,
    // so an absent value meant this rung — the only one that can spend six
    // figures per call — was also the only one running unbounded.
    max_tokens: Math.min(maxTokens ?? PROVIDER_SIDE_MAX_TOKENS, PROVIDER_SIDE_MAX_TOKENS),
    messages: [{ role: "user", content: query }],
  });
  return {
    text: messageText(response.choices?.[0]?.message),
    citations: citationsFromResponse(response),
    kind: "provider-side",
    servedBy: response.servedBy,
    tokens: tokensOf(response),
    credits: 0,
    ms: Date.now() - started,
  };
};

const renderSources = (hits: SearchHit[]): string =>
  hits
    .map(
      (h, i) =>
        `[${i + 1}] ${h.title || h.url}\nURL: ${h.url}\n${h.content.slice(0, 2000)}`
    )
    .join("\n\n");

/**
 * Groq's highest-volume free model, pinned as the *first* reader of retrieved
 * sources.
 *
 * Why a separate rung rather than another entry in the extraction chain: the
 * binding budget is tokens-per-day, and each Groq model has its own daily pool
 * — 500k for 8B against 200k for 120B and 100k for 70B. Reading five Tavily
 * snippets is a summarisation job, which is the kind of work an 8B model does
 * acceptably, so spending the *largest* pool on it first leaves the more
 * faithful models for extraction and for queries the cheap reader botches.
 *
 * It is a pre-filter, not a replacement: 8B is materially weaker at noticing
 * that sources contradict each other, which is exactly the behaviour this
 * pipeline values. Its answer is therefore accepted only when it clears
 * `looksUsable` below; anything doubtful falls through at a cost of one extra
 * model pass.
 */
const PREFILTER_ROUTES: Route[] = [
  { provider: "groq", model: "llama-3.1-8b-instant" },
];

/**
 * Accept a pre-filter answer only when it shows evidence of having read the
 * supplied sources.
 *
 * Deliberately shallow — this cannot judge correctness, only whether the reply
 * has the *shape* of a sourced answer. A very short reply, or one that cites no
 * source number when numbered sources were supplied, is the failure mode small
 * models actually exhibit here: fluent generic prose that ignores the retrieved
 * text. Rejecting it costs one stronger pass; accepting it silently would put
 * unsourced claims into a product whose entire proposition is verification.
 */
export const looksUsable = (text: string): boolean => {
  const trimmed = text.trim();
  if (trimmed.length < 80) return false;
  return /\[\d+\]/.test(trimmed);
};

/** Retrieve first, then ask a plain chat model to read the sources. */
const retrieveThenPromptAnswer = async (
  query: string,
  maxTokens?: number,
  maxResults = 5,
  routes?: Route[],
  kind: GroundingKind = "retrieve-then-prompt"
): Promise<GroundedAnswer> => {
  const started = Date.now();
  if (!hasTavilyKey()) throw new TavilyKeyMissingError();

  const search = await tavilySearch(query, { maxResults, depth: "basic" });
  if (search.hits.length === 0) {
    throw new Error("Tavily returned no usable results for this query");
  }

  // `task: "extraction"` deliberately: this is reading supplied sources, which
  // is the faithfulness-first job, not open-ended research. It also keeps the
  // call off the search-capable chain, so it can run when that chain is spent.
  const response = await invokeAI({
    task: "extraction",
    max_tokens: maxTokens,
    // Pinning routes is what makes this a distinct rung: 8B cannot do strict
    // schemas or provider search, so it must never be reachable through the
    // shared extraction chain, only through an explicit override like this.
    ...(routes ? { routes } : {}),
    messages: [
      {
        role: "system",
        content:
          "Answer strictly from the numbered sources supplied. Cite the source " +
          "number inline as [1], [2] for every factual claim. If the sources " +
          "disagree, say so and give both readings with their sources. If they " +
          "do not contain the answer, say exactly what is missing — never fill " +
          "the gap from prior knowledge.",
      },
      { role: "user", content: `QUESTION\n${query}\n\nSOURCES\n${renderSources(search.hits)}` },
    ],
  });

  const text = messageText(response.choices?.[0]?.message);

  // An unsourced pre-filter answer is this rung's failure, not the caller's
  // result. The Tavily credit is already spent either way, so escalating costs
  // one model pass rather than one credit.
  if (kind === "retrieve-then-prompt-8b" && !looksUsable(text)) {
    const err = new Error(
      "8B pre-filter answer did not cite the supplied sources; escalating to a stronger reader"
    ) as Error & { tokens?: number; credits?: number };
    err.tokens = tokensOf(response);
    err.credits = search.creditsUsed;
    throw err;
  }

  return {
    text,
    citations: search.hits.map(h => ({ title: h.title, url: h.url })),
    kind,
    servedBy: response.servedBy,
    tokens: tokensOf(response),
    credits: search.creditsUsed,
    ms: Date.now() - started,
  };
};

export type GroundedAnswerOptions = {
  maxTokens?: number;
  maxResults?: number;
  /** Force one rung, for measurement and for the provider test button. */
  only?: GroundingKind;
  /**
   * Skip the 8B pre-filter and read the sources with the full extraction chain.
   *
   * For callers whose text is shown to the user as verified data rather than
   * used for triage, where one stronger pass beats a weak reading.
   */
  skipPrefilter?: boolean;
  /**
   * Permit the provider-side search rung as a last resort.
   *
   * Off by default because it averaged 353,097 tokens per call over real traffic
   * against Groq's 200k/day pool (see the file header). Turn it on only where a
   * query genuinely needs reformulating and the caller accepts that one call may
   * consume the day's budget.
   */
  allowProviderSide?: boolean;
};


/**
 * Answer `query` with web grounding, trying each rung in turn.
 *
 * Both retrieval rungs run by default, cheapest reader first. Provider-side is
 * NOT tried automatically: measured over real traffic it averaged 353k tokens per
 * call against a 200k/day pool, so leaving it at the end of the chain meant any
 * pair of retrieval failures silently spent the whole day's budget. Callers that
 * genuinely want query reformulation opt in with `allowProviderSide`.
 *
 * The failure mode this replaces is worth stating plainly: a rung that only runs
 * when the others fail looks harmless, but it runs precisely when something is
 * already wrong — the worst moment to spend 353k tokens.
*/
export const groundedAnswer = async (
  query: string,
  options: GroundedAnswerOptions = {}
): Promise<GroundedAnswer> => {
  const attempts: GroundingAttempt[] = [];

  const rungs: { name: GroundingKind; run: () => Promise<GroundedAnswer> }[] = [
    {
      name: "retrieve-then-prompt-8b",
      run: () =>
        retrieveThenPromptAnswer(
          query,
          options.maxTokens,
          options.maxResults,
          PREFILTER_ROUTES,
          "retrieve-then-prompt-8b"
        ),
    },
    {
      name: "retrieve-then-prompt",
      run: () =>
        retrieveThenPromptAnswer(query, options.maxTokens, options.maxResults),
    },
    {
      name: "provider-side",
      run: () => providerSideAnswer(query, options.maxTokens),
    },
  ];

  for (const rung of rungs) {
    if (options.only && options.only !== rung.name) continue;
    // Opt-in only. `only: "provider-side"` still reaches it, which is how the
    // measurement scripts and the provider test button exercise the rung.
    if (
      rung.name === "provider-side" &&
      !options.allowProviderSide &&
      options.only !== "provider-side"
    ) {
      continue;
    }
    if (
      options.skipPrefilter &&
      rung.name === "retrieve-then-prompt-8b" &&
      options.only !== "retrieve-then-prompt-8b"
    ) {
      continue;
    }
    const startedAt = Date.now();
    try {
      const answer = await rung.run();
      if (!answer.text.trim()) {
        // An empty answer is a failed attempt that still burned tokens, so it
        // goes on the record with its real cost rather than being skipped.
        void recordGroundingUsage({
          rung: rung.name,
          ok: false,
          tokens: answer.tokens,
          credits: answer.credits,
          ms: answer.ms,
          provider: answer.servedBy?.provider,
          model: answer.servedBy?.model,
          query,
          error: "returned an empty answer",
        });
        attempts.push({ rung: rung.name, error: "returned an empty answer" });
        continue;
      }
      void recordGroundingUsage({
        rung: rung.name,
        ok: true,
        tokens: answer.tokens,
        credits: answer.credits,
        ms: answer.ms,
        provider: answer.servedBy?.provider,
        model: answer.servedBy?.model,
        query,
      });
      return answer;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A rejected pre-filter answer still burned tokens and a credit. Carry
      // them onto the record, or the meter reports the cheap rung as free when
      // it is not, and the pre-filter's true cost stays invisible.
      const spent = error as { tokens?: number; credits?: number };
      // Failures are counted deliberately: a rung permanently skipped for a
      // missing key, or failing on exhausted quota, is indistinguishable from
      // an unused rung unless the attempt itself is recorded.
      void recordGroundingUsage({
        rung: rung.name,
        ok: false,
        tokens: typeof spent?.tokens === "number" ? spent.tokens : undefined,
        credits: typeof spent?.credits === "number" ? spent.credits : undefined,
        ms: Date.now() - startedAt,
        query,
        error: message,
      });
      attempts.push({
        rung: rung.name,
        error: message,
      });
    }
  }

  throw new GroundingUnavailableError(attempts);
};
