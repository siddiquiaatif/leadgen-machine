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
    notes:
      "Aggregator. Free `:free` slugs have low daily caps but need no card, which makes it a useful last-resort fallback. Slugs are retired without notice — the ones below were confirmed live against the account's key, and a retired slug returns 404 so the chain fails over rather than silently degrading.",
    models: [
      {
        id: "openai/gpt-oss-20b:free",
        label: "GPT-OSS 20B (free slug, strict schema)",
        capabilities: {
          webSearch: false,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 131072,
        notes:
          "Same weights as the Groq 20B entry, reached through a different quota pool — useful precisely because it does not share Groq's daily cap. Slower to first token (~8s observed).",
      },
      {
        id: "nvidia/nemotron-3-super-120b-a12b:free",
        label: "Nemotron 3 Super 120B (free slug, strict schema)",
        capabilities: {
          webSearch: false,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 262144,
        notes: "Largest free slug that advertises structured outputs.",
      },
      {
        id: "google/gemma-4-26b-a4b-it:free",
        label: "Gemma 4 26B (free slug, strict schema)",
        capabilities: {
          webSearch: false,
          strictSchema: true,
          jsonObject: true,
          toolUse: true,
        },
        contextWindow: 262144,
        notes: "Fastest of the verified free slugs (~1s).",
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
 * - research: needs web search, so gpt-oss-120b (documented browser search) is
 *   first, with the Manus proxy behind it since the pipeline's `web_search`
 *   tool shape originates there.
 * - extraction: pure schema shaping from supplied notes. Faithfulness dominates,
 *   so the lowest-hallucination model leads, backed by strict-schema models.
 * - scoring / outreach: judgement work, where general reasoning matters more
 *   than faithfulness, so the strongest model leads.
 */
export const DEFAULT_ROUTES: Record<AiTask, Route[]> = {
  research: [
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "manus", model: "gemini-3-flash-preview" },
  ],
  extraction: [
    { provider: "groq", model: "llama-3.3-70b-versatile" },
    { provider: "groq", model: "openai/gpt-oss-120b" },
    { provider: "manus", model: "gemini-3-flash-preview" },
    { provider: "openrouter", model: "openai/gpt-oss-20b:free" },
  ],
  scoring: [
    { provider: "manus", model: "gemini-3-flash-preview" },
    { provider: "groq", model: "openai/gpt-oss-120b" },
  ],
  outreach: [
    { provider: "manus", model: "gemini-3-flash-preview" },
    { provider: "groq", model: "openai/gpt-oss-120b" },
  ],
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
