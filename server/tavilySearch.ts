/**
 * Tavily search client.
 *
 * This is a *retrieval* client, deliberately not an LLM provider. It fetches
 * ranked snippets; turning those into an answer happens in `webGrounding.ts`.
 * Keeping the two apart is what makes the cost of each grounding rung
 * measurable — provider-side search hides retrieval inside the inference loop,
 * so if this were folded into the router the difference would be invisible.
 *
 * Credit discipline: `basic` depth costs 1 credit, `advanced` costs 2, on a
 * 1,000/month free allowance. Basic is the default and `advanced` must be asked
 * for explicitly.
 */

export type SearchHit = {
  title: string;
  url: string;
  content: string;
  /** Tavily's own relevance score, 0-1. Useful for trimming weak hits. */
  score?: number;
};

export type SearchOutcome = {
  query: string;
  /** Tavily's synthesised answer, when requested. May be empty. */
  answer: string;
  hits: SearchHit[];
  /** Credits this call consumed, for budget accounting. */
  creditsUsed: number;
};

export class TavilyKeyMissingError extends Error {
  constructor() {
    // Named precisely so the grounding layer can report "this rung was skipped
    // because it is not configured" rather than an opaque failure that looks
    // like the search itself went wrong.
    super(
      "TAVILY_API_KEY is not set — the Tavily grounding rung is unavailable. " +
        "Sign up at tavily.com (no card, 1,000 credits/month) and set TAVILY_API_KEY."
    );
    this.name = "TavilyKeyMissingError";
  }
}

export const hasTavilyKey = (): boolean =>
  typeof process.env.TAVILY_API_KEY === "string" &&
  process.env.TAVILY_API_KEY.trim().length > 0;

type TavilyResponse = {
  answer?: string | null;
  results?: { title?: string; url?: string; content?: string; score?: number }[];
};

export type TavilySearchOptions = {
  maxResults?: number;
  /** `advanced` doubles the credit cost; opt in only where it earns its keep. */
  depth?: "basic" | "advanced";
  includeAnswer?: boolean;
};

export const tavilySearch = async (
  query: string,
  options: TavilySearchOptions = {}
): Promise<SearchOutcome> => {
  const key = process.env.TAVILY_API_KEY?.trim();
  if (!key) throw new TavilyKeyMissingError();

  const depth = options.depth ?? "basic";
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      query,
      max_results: options.maxResults ?? 5,
      search_depth: depth,
      include_answer: options.includeAnswer === false ? false : "advanced",
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    const err = new Error(
      `Tavily ${response.status} ${response.statusText} – ${text}`
    ) as Error & { status?: number; body?: string };
    err.status = response.status;
    err.body = text;
    throw err;
  }

  const json = (await response.json()) as TavilyResponse;

  // Drop hits with no usable text rather than passing empty strings into a
  // prompt, where they would read as "the source said nothing" instead of "this
  // source failed to fetch".
  const hits: SearchHit[] = (json.results ?? [])
    .filter(r => typeof r.url === "string" && typeof r.content === "string" && r.content.trim())
    .map(r => ({
      title: (r.title ?? "").trim(),
      url: r.url!.trim(),
      content: r.content!.trim(),
      score: typeof r.score === "number" ? r.score : undefined,
    }));

  return {
    query,
    answer: (json.answer ?? "").trim(),
    hits,
    creditsUsed: depth === "advanced" ? 2 : 1,
  };
};
