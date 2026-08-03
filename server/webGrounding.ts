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
 * A consequence worth stating: retrieve-then-prompt is not merely a fallback.
 * If it is genuinely cheaper in tokens, it may deserve to run BEFORE the free
 * provider-side budget is exhausted, preserving that budget for the work that
 * actually needs iterative search.
 */

import { invokeAI, type AiResponse } from "./aiRouter";
import { messageText } from "./llmJson";
import {
  hasTavilyKey,
  tavilySearch,
  TavilyKeyMissingError,
  type SearchHit,
} from "./tavilySearch";
import type { Route } from "./aiProviders";

export type GroundingKind = "provider-side" | "retrieve-then-prompt";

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

/** Rung 1: let the model run its own searches. */
const providerSideAnswer = async (
  query: string,
  maxTokens?: number
): Promise<GroundedAnswer> => {
  const started = Date.now();
  const response = await invokeAI({
    task: "research",
    webSearch: true,
    max_tokens: maxTokens,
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

/** Rung 2: retrieve first, then ask a plain chat model to read the sources. */
const retrieveThenPromptAnswer = async (
  query: string,
  maxTokens?: number,
  maxResults = 5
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

  return {
    text: messageText(response.choices?.[0]?.message),
    citations: search.hits.map(h => ({ title: h.title, url: h.url })),
    kind: "retrieve-then-prompt",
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
};

/**
 * Answer `query` with web grounding, trying each rung in turn.
 *
 * Order is provider-side first while its free budget lasts, then Tavily. Both
 * are free; the ordering reflects quality today, and is expected to be revisited
 * once the cost comparison has real numbers behind it.
 */
export const groundedAnswer = async (
  query: string,
  options: GroundedAnswerOptions = {}
): Promise<GroundedAnswer> => {
  const attempts: GroundingAttempt[] = [];

  const rungs: { name: GroundingKind; run: () => Promise<GroundedAnswer> }[] = [
    {
      name: "provider-side",
      run: () => providerSideAnswer(query, options.maxTokens),
    },
    {
      name: "retrieve-then-prompt",
      run: () =>
        retrieveThenPromptAnswer(query, options.maxTokens, options.maxResults),
    },
  ];

  for (const rung of rungs) {
    if (options.only && options.only !== rung.name) continue;
    try {
      const answer = await rung.run();
      if (!answer.text.trim()) {
        attempts.push({ rung: rung.name, error: "returned an empty answer" });
        continue;
      }
      return answer;
    } catch (error) {
      attempts.push({
        rung: rung.name,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  throw new GroundingUnavailableError(attempts);
};
