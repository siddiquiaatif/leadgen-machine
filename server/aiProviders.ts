/**
 * Multi-provider AI layer.
 *
 * Every provider here speaks the OpenAI chat-completions dialect, so one adapter
 * shape covers all of them. What differs between providers is *capability*:
 * whether they can do server-side web search, whether they honour
 * `strict: true` schemas with constrained decoding, and how much traffic they
 * allow per minute and per day. Routing therefore has to be capability-aware —
 * sending a strict schema to a provider that silently ignores it produces
 * plausible-looking invalid JSON, which is worse than an outright error.
 *
 * Rate-limit figures are the published free/base-tier numbers as of Aug 2026.
 * They are used for local throttling only; the provider remains the authority
 * and a 429 always wins over our own accounting.
 */

export type AiTask = "research" | "extraction" | "scoring" | "outreach";

export type ProviderId = "groq" | "manus" | "openrouter" | "cerebras";

/** What a given provider/model combination can actually do. */
export type ModelCapabilities = {
  /** Provider performs web search server-side when asked. */
  webSearch: boolean;
  /** Honours `strict: true` json_schema via constrained decoding. */
  strictSchema: boolean;
  /** Accepts a plain `json_object` response format. */
  jsonObject: boolean;
  /** Function/tool calling. */
  toolUse: boolean;
};

export type ModelSpec = {
  id: string;
  label: string;
  capabilities: ModelCapabilities;
  contextWindow: number;
  /** Published limits; undefined means "not published / not enforced locally". */
  rpm?: number;
  rpd?: number;
  tpm?: number;
  /**
   * Tokens per day. Enforced locally by the throttle, because this is the limit
   * that actually bites: Groq's request ceiling is generous, but a handful of
   * research passes carrying long web results exhaust the token budget first
   * (observed at 199,607/200,000 after a single afternoon of testing).
   */
  tpd?: number;
  /**
   * Rough hallucination rate on summarisation-faithfulness benchmarking
   * (Vectara HHEM-2.3 style). Lower is better. Used to order candidates for
   * extraction/research, where faithfulness matters more than raw reasoning.
   */
  hallucinationRate?: number;
  notes?: string;
};

export type ProviderSpec = {
  id: ProviderId;
  label: string;
  /** Base URL of the OpenAI-compatible endpoint, no trailing slash. */
  baseUrl: string;
  /** Env var holding the bearer token. */
  apiKeyEnv: string;
  /** True when the provider's free tier trains on submitted data. */
  trainsOnData: boolean;
  /** True when usable with no payment method at all. */
  freeWithoutCard: boolean;
  /**
   * How to ask this provider for server-side web search.
   *
   * "Supports web search" is not portable. The capability exists on all three
   * live providers, but each wants a different request shape, and guessing is a
   * hard 400 rather than a graceful downgrade. All three were verified by direct
   * probe against real keys:
   *   - Groq:       tools: [{ type: "browser_search" }]  (`web_search` → 400)
   *   - Manus:      tools: [{ type: "web_search" }]
   *   - OpenRouter: plugins: [{ id: "web" }]             (returns annotations)
   * Undefined means no model on this provider does server-side search.
   *
   * `billed` marks search that costs real money even when the model itself is
   * free. Verified 2026-08-03: an identical prompt to `openai/gpt-oss-20b:free`
   * cost $0.000 without the plugin and $0.005 with it, while
   * `upstream_inference_cost` stayed 0 in both cases — OpenRouter meters web
   * search as a separate service. This is why the flag exists rather than being
   * inferred from the model's free/paid status: the two are independent.
   */
  webSearch?:
    | { kind: "tool"; toolType: string; billed?: boolean }
    | {
        kind: "plugin";
        pluginId: string;
        maxResults?: number;
        billed?: boolean;
        /** Approximate USD per call, for display and for reasoning about chains. */
        approxCostUsd?: number;
      };
  models: ModelSpec[];
  notes?: string;
};

const NO_TOOLS: ModelCapabilities = {
  webSearch: false,
  strictSchema: false,
  jsonObject: true,
  toolUse: true,
};

/**
 * Provider registry.
 *
 * Deliberately excluded: Mistral's and Gemini's large free tiers. Both require
 * opting into training on submitted data, and this pipeline processes
 * third-party personal data (names, phone numbers, email addresses) belonging
 * to people who never agreed to that. The quota gain is not worth the exposure.
 */
export const PROVIDERS: ProviderSpec[] = [
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKeyEnv: "GROQ_API_KEY",
    trainsOnData: false,
    freeWithoutCard: true,
    // Verified by probe: `browser_search` returns cited results; `web_search`
    // is rejected with a 400.
    // Included in the free tier: metered against the 200k token/day budget
    // rather than billed separately.
    webSearch: { kind: "tool", toolType: "browser_search", billed: false },
    notes:
      "Free tier needs no payment method. TPD is the binding constraint for long extraction prompts, not RPD.",
    models: [
      {
        id: "llama-3.3-70b-versatile",
        label: "Llama 3.3 70B (most faithful)",
        capabilities: { ...NO_TOOLS, webSearch: false },
        contextWindow: 131072,
        rpm: 30,
        rpd: 1000,
        tpm: 12000,
        tpd: 100000,
        hallucinationRate: 0.041,
        notes:
          "Lowest measured hallucination rate of the free options. No server-side web search, so pair it with an external search or use it for shaping.",
      },
      {
        id: "openai/gpt-oss-120b",
        label: "GPT-OSS 120B (strict schema + browser search)",
        capabilities: {
          webSearch: true,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 131072,
        rpm: 30,
        rpd: 1000,
        tpm: 8000,
        tpd: 200000,
        hallucinationRate: 0.142,
        notes:
          "Groq documents built-in browser search and code execution. Only Groq family with guaranteed strict-schema decoding.",
      },
      {
        id: "openai/gpt-oss-20b",
        label: "GPT-OSS 20B (strict schema, faster)",
        capabilities: {
          webSearch: true,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 131072,
        rpm: 30,
        rpd: 1000,
        tpm: 8000,
        tpd: 200000,
        notes: "Cheaper sibling of 120B; use for high-volume shaping.",
      },
      {
        id: "llama-3.1-8b-instant",
        label: "Llama 3.1 8B (highest volume)",
        capabilities: { ...NO_TOOLS },
        contextWindow: 131072,
        rpm: 30,
        rpd: 14400,
        tpm: 6000,
        tpd: 500000,
        notes:
          "Much larger daily allowance. Suitable for simple, low-stakes passes only.",
      },
    ],
  },
  {
    id: "manus",
    label: "Manus built-in",
    baseUrl: (process.env.BUILT_IN_FORGE_API_URL ?? "https://forge.manus.im").replace(/\/$/, "") + "/v1",
    apiKeyEnv: "BUILT_IN_FORGE_API_KEY",
    trainsOnData: false,
    freeWithoutCard: false,
    webSearch: { kind: "tool", toolType: "web_search", billed: false },
    notes:
      "Paid usage-based WebDev AI balance. Strongest reasoning available here; also the only provider with the web_search tool this pipeline was written against.",
    models: [
      {
        id: "gemini-3-flash-preview",
        label: "Gemini 3 Flash (strongest reasoning)",
        capabilities: {
          webSearch: true,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 1000000,
        hallucinationRate: 0.135,
        notes:
          "Best general reasoning of the configured options; preferred for scoring and outreach judgement.",
      },
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter (free models)",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
    trainsOnData: false,
    freeWithoutCard: true,
    // Verified by probe: the `web` plugin returns cited answers with an
    // `annotations` array on free slugs — but it is BILLED (~$0.005/call at 3
    // results) regardless of the model being free. Marked `billed` so the router
    // refuses to attach it unless a caller explicitly opts into spending.
    webSearch: {
      kind: "plugin",
      pluginId: "web",
      maxResults: 3,
      billed: true,
      approxCostUsd: 0.005,
    },
    notes:
      "Aggregator. Free `:free` slugs have low daily caps but need no card, which makes it a useful last-resort fallback. Slugs are retired without notice — the ones below were confirmed live against the account's key, and a retired slug returns 404 so the chain fails over rather than silently degrading.",
    models: [
      {
        id: "openai/gpt-oss-20b:free",
        label: "GPT-OSS 20B (free slug, prose only)",
        capabilities: {
          // Search is provided by OpenRouter's plugin layer rather than the
          // model, so it is available on every slug here (probe-confirmed).
          webSearch: true,
          // Probe-corrected 2026-08-03: OpenRouter does NOT enforce
          // `response_format` for this slug. Three identical schema-constrained
          // requests each returned a markdown table of field *names* with
          // `finish_reason: "stop"` — a confident, unparseable answer, which is
          // worse than an error because the chain treats it as success. Its
          // Groq-hosted sibling honours schemas; this OpenRouter-hosted copy
          // does not, so the flag has to be per-route, not per-weights.
          strictSchema: false,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 131072,
        notes:
          "Same weights as the Groq 20B entry, reached through a different quota pool. Usable only for prose tasks: structured outputs are not enforced here (verified 2026-08-03), so the router skips it for schema-constrained work. Slower to first token (~8s observed).",
      },
      {
        id: "nvidia/nemotron-3-super-120b-a12b:free",
        label: "Nemotron 3 Super 120B (free slug, strict schema verified)",
        capabilities: {
          webSearch: true,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 262144,
        notes: "Largest free slug with structured outputs verified end-to-end (2026-08-03): returned complete, schema-valid JSON. Slow — ~27s observed.",
      },
      {
        id: "google/gemma-4-26b-a4b-it:free",
        label: "Gemma 4 26B (free slug, strict schema verified)",
        capabilities: {
          webSearch: true,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 262144,
        notes: "Fastest of the verified free slugs (~5s on the schema probe) and returned complete, schema-valid JSON (verified 2026-08-03).",
      },
    ],
  },
  {
    id: "cerebras",
    label: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    apiKeyEnv: "CEREBRAS_API_KEY",
    trainsOnData: false,
    freeWithoutCard: false,
    notes:
      "NOT a free tier despite older documentation: $5 trial credits require a verified payment method and expire after 30 days. Adapter provided for completeness only.",
    models: [
      {
        id: "llama-3.3-70b",
        label: "Llama 3.3 70B",
        capabilities: { ...NO_TOOLS },
        contextWindow: 131072,
        hallucinationRate: 0.041,
      },
    ],
  },
];

export const getProvider = (id: ProviderId): ProviderSpec | undefined =>
  PROVIDERS.find(p => p.id === id);

export const getModel = (
  providerId: ProviderId,
  modelId: string
): ModelSpec | undefined =>
  getProvider(providerId)?.models.find(m => m.id === modelId);

/** A concrete provider+model pair that a task can be routed to. */
export type Route = { provider: ProviderId; model: string };

/**
 * Default routing per task, in priority order. Failover walks each list.
 *
 * Rationale:
 * - research: needs web search, so gpt-oss-120b (free browser search) leads,
 *   backed by Groq's 20B sibling and then the Manus proxy. OpenRouter is
 *   deliberately ABSENT despite being search-capable: its plugin is billed
 *   ~$0.005/call even on `:free` models, and it would be reached exactly when
 *   Groq's daily tokens are gone — i.e. mid-run, at ~$0.015/lead, on an account
 *   with no balance. A failed research pass is recoverable; silent spending is
 *   not. Depth here comes from same-provider models, and the router will not
 *   attach a billed search mechanism unless a caller opts in.
 * - extraction: pure schema shaping from supplied notes. Every rung MUST support
 *   `response_format: json_schema`, because callers pass `strict: true` and the
 *   router skips any model that cannot honour it. `llama-3.3-70b-versatile` used
 *   to lead this chain on the strength of its low hallucination rate, but Groq
 *   rejects `json_schema` on it outright (measured 2026-08-03, HTTP 400), so the
 *   leading rung was skipped on every extraction call and the chain silently
 *   began at rung 2. Removed rather than relaxed: probing showed all three Groq
 *   models answer loose `json_object` with JSON that drops required keys, which
 *   is the exact failure strict schema prevents. See TASK_CAPABILITIES below —
 *   the invariant test now enforces this so it cannot regress.
 *   No web search is involved, so OpenRouter's free slugs are genuinely $0 here
 *   and provide real failover depth once Groq is exhausted — but only the slugs
 *   whose schema compliance was verified end-to-end. `gpt-oss-20b:free` was
 *   removed on 2026-08-03 after it answered schema-constrained requests with a
 *   markdown table; Gemma leads the OpenRouter rungs because it is ~5x faster
 *   than Nemotron on the same probe.
 * - scoring / outreach: judgement work, where general reasoning matters more
 *   than faithfulness, so the strongest model leads. Also search-free, so the
 *   free OpenRouter slugs are safe as the last rung.
 */
export const DEFAULT_ROUTES: Record<AiTask, Route[]> = {
  research: [
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "groq", model: "openai/gpt-oss-20b" },
    { provider: "manus", model: "gemini-3-flash-preview" },
  ],
  extraction: [
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "groq", model: "openai/gpt-oss-20b" },
    { provider: "manus", model: "gemini-3-flash-preview" },
    { provider: "openrouter", model: "google/gemma-4-26b-a4b-it:free" },
    { provider: "openrouter", model: "nvidia/nemotron-3-super-120b-a12b:free" },
  ],
  scoring: [
    { provider: "manus", model: "gemini-3-flash-preview" },
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "openrouter", model: "nvidia/nemotron-3-super-120b-a12b:free" },
  ],
  outreach: [
    { provider: "manus", model: "gemini-3-flash-preview" },
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "openrouter", model: "nvidia/nemotron-3-super-120b-a12b:free" },
  ],
};

/**
 * Hard capability requirements per task.
 *
 * Declared here so the pairing of "what a task demands" and "which models a task
 * routes to" is checkable, instead of being an implicit agreement between
 * `DEFAULT_ROUTES` and the capability gate in `adaptRequest`. A rung listed for a
 * task whose requirement it cannot meet is dead weight: the router skips it on
 * every call, costing a wasted rung and hiding the real depth of the chain.
 *
 * `webSearch` is intentionally NOT declared for `research`: callers opt into
 * search per request, and the chain is expected to contain search-free rungs that
 * still answer usefully from supplied context.
 */
export const TASK_CAPABILITIES: Partial<
  Record<AiTask, Array<keyof ModelCapabilities>>
> = {
  extraction: ["strictSchema"],
};

/** True when the provider has a usable key in the environment. */
export const hasApiKey = (id: ProviderId): boolean => {
  const provider = getProvider(id);
  if (!provider) return false;
  const value = process.env[provider.apiKeyEnv];
  return typeof value === "string" && value.trim().length > 0;
};

export const apiKeyFor = (id: ProviderId): string | undefined => {
  const provider = getProvider(id);
  if (!provider) return undefined;
  const value = process.env[provider.apiKeyEnv];
  return value && value.trim().length > 0 ? value.trim() : undefined;
};
