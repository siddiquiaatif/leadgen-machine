/**
 * Task-aware LLM invocation with capability adaptation and failover.
 *
 * `invokeAI` is a drop-in replacement for `invokeLLM` plus one extra field —
 * `task` — which selects the routing chain. The chain is walked in order until
 * a provider succeeds, so a quota-exhausted provider degrades to the next
 * instead of failing the user's request.
 *
 * Capability adaptation is the important part. Providers differ in what they
 * accept, and the failure modes are silent rather than loud:
 *   - asking for web search where it is unsupported yields a confidently
 *     hallucinated answer with no sources;
 *   - sending `strict: true` where constrained decoding is absent yields JSON
 *     that looks right but violates the schema.
 * So each request is rewritten to what the chosen model actually supports, and
 * a candidate that cannot meet a hard requirement is skipped rather than
 * silently downgraded.
 */

import type { InvokeParams, InvokeResult, Message } from "./_core/llm";
import { invokeLLM } from "./_core/llm";
import {
  DEFAULT_ROUTES,
  apiKeyFor,
  getModel,
  getProvider,
  hasApiKey,
  type AiTask,
  type ModelSpec,
  type ProviderId,
  type ProviderSpec,
  type Route,
} from "./aiProviders";
import {
  acquireSlot,
  checkAvailability,
  describeState,
  markUnavailable,
} from "./aiThrottle";
import { currentRoutes } from "./aiRoutePreferences";

export type AiRequest = Omit<InvokeParams, "model"> & {
  task: AiTask;
  /** Ask the provider to search the web. Honoured only where supported. */
  webSearch?: boolean;
  /** Override the routing chain, mainly for tests and the "test provider" button. */
  routes?: Route[];
};

export type AiResponse = InvokeResult & {
  /** Which provider/model actually served the call. */
  servedBy: Route;
  /** Providers that were skipped or failed, with the reason, for diagnostics. */
  attempts: { route: Route; error: string }[];
};

const throttleKey = (route: Route) => `${route.provider}:${route.model}`;

/** Quota exhaustion, as opposed to transient rate limiting. */
const isQuotaExhausted = (status: number, body: string): boolean =>
  status === 402 ||
  status === 412 ||
  /usage exhausted|insufficient|quota|credit/i.test(body);

const isRateLimited = (status: number) => status === 429;

const isRetryableUpstream = (status: number) =>
  status === 408 || status === 409 || status >= 500;

const parseRetryAfterMs = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
};

/**
 * Does this request need a schema honoured exactly?
 * `strict: true` is a correctness requirement, not a preference — downstream
 * code indexes into the parsed object, so an unconstrained provider would
 * produce data that fails validation or, worse, silently mis-shapes fields.
 */
const requiresStrictSchema = (params: AiRequest): boolean => {
  const rf = params.responseFormat ?? params.response_format;
  if (rf && typeof rf === "object" && "json_schema" in rf) {
    const schema = (rf as { json_schema?: { strict?: boolean } }).json_schema;
    if (schema?.strict) return true;
  }
  const os = params.outputSchema ?? params.output_schema;
  if (os && typeof os === "object" && "json_schema" in os) {
    const schema = (os as { json_schema?: { strict?: boolean } }).json_schema;
    if (schema?.strict) return true;
  }
  return false;
};

/**
 * Rewrite the request for one specific model.
 *
 * Returns `null` when the model cannot satisfy a hard requirement, which tells
 * the router to skip this candidate rather than send a request whose result it
 * could not trust.
 */
export const adaptRequest = (
  params: AiRequest,
  provider: ProviderSpec,
  model: ModelSpec
): InvokeParams | null => {
  const {
    task: _task,
    webSearch,
    routes: _routes,
    ...rest
  } = params;

  if (requiresStrictSchema(params) && !model.capabilities.strictSchema) {
    return null;
  }
  if (webSearch && !model.capabilities.webSearch) {
    return null;
  }

  const adapted: InvokeParams = { ...rest, model: model.id };

  // The pipeline's search tool is a non-function tool shape that only some
  // providers understand, so it is attached here rather than by callers.
  if (webSearch && model.capabilities.webSearch) {
    const existing = Array.isArray(rest.tools) ? rest.tools : [];
    adapted.tools = [...existing, { type: "web_search" } as never];
  }

  return adapted;
};

/** Direct call against a non-Manus OpenAI-compatible endpoint. */
const callOpenAiCompatible = async (
  provider: ProviderSpec,
  params: InvokeParams
): Promise<InvokeResult> => {
  const key = apiKeyFor(provider.id);
  if (!key) throw new Error(`${provider.label}: no API key configured`);

  const { messages, model, tools, tool_choice, toolChoice, maxTokens, max_tokens, responseFormat, response_format, outputSchema, output_schema, reasoning, thinking } = params;

  const body: Record<string, unknown> = {
    model,
    messages: messages as Message[],
  };
  if (tools && tools.length > 0) body.tools = tools;
  const tc = tool_choice ?? toolChoice;
  if (tc) body.tool_choice = tc;
  const mt = max_tokens ?? maxTokens;
  if (typeof mt === "number") body.max_completion_tokens = mt;
  const rf = responseFormat ?? response_format ?? outputSchema ?? output_schema;
  if (rf) body.response_format = rf;
  if (reasoning) body.reasoning = reasoning;
  if (thinking) body.thinking = thinking;

  const response = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    const err = new Error(
      `${provider.label} ${response.status} ${response.statusText} – ${text}`
    ) as Error & { status?: number; body?: string; retryAfterMs?: number };
    err.status = response.status;
    err.body = text;
    err.retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    throw err;
  }

  return (await response.json()) as InvokeResult;
};

/** Extract an HTTP status from either adapter's error shape. */
const statusOf = (error: unknown): number | undefined => {
  const withStatus = error as { status?: number };
  if (typeof withStatus?.status === "number") return withStatus.status;
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/\b(4\d\d|5\d\d)\b/);
  return match ? Number(match[1]) : undefined;
};

const bodyOf = (error: unknown): string => {
  const withBody = error as { body?: string };
  if (typeof withBody?.body === "string") return withBody.body;
  return error instanceof Error ? error.message : String(error);
};

/**
 * Explicit `routes` win (tests, the "test provider" button). Otherwise the
 * operator's persisted preference chain is used, which already has the registry
 * defaults appended behind it as failover depth.
 */
export const resolveRoutes = async (params: AiRequest): Promise<Route[]> => {
  if (params.routes && params.routes.length > 0) return params.routes;
  try {
    return await currentRoutes(params.task);
  } catch {
    return DEFAULT_ROUTES[params.task];
  }
};

export async function invokeAI(params: AiRequest): Promise<AiResponse> {
  const routes = await resolveRoutes(params);
  const attempts: { route: Route; error: string }[] = [];

  for (const route of routes) {
    const provider = getProvider(route.provider);
    const model = getModel(route.provider, route.model);
    if (!provider || !model) {
      attempts.push({ route, error: "unknown provider or model" });
      continue;
    }
    if (!hasApiKey(route.provider)) {
      attempts.push({ route, error: `no ${provider.apiKeyEnv} configured` });
      continue;
    }

    const adapted = adaptRequest(params, provider, model);
    if (!adapted) {
      attempts.push({
        route,
        error: "model lacks a required capability (strict schema or web search)",
      });
      continue;
    }

    const key = throttleKey(route);
    const limits = { rpm: model.rpm, rpd: model.rpd };
    const availability = checkAvailability(key, limits);
    if (!availability.ok) {
      attempts.push({ route, error: availability.reason });
      continue;
    }

    try {
      await acquireSlot(key, limits);
      const result =
        route.provider === "manus"
          ? await invokeLLM(adapted)
          : await callOpenAiCompatible(provider, adapted);
      return { ...result, servedBy: route, attempts };
    } catch (error) {
      const status = statusOf(error);
      const body = bodyOf(error);
      const retryAfterMs =
        (error as { retryAfterMs?: number })?.retryAfterMs ?? undefined;

      if (status !== undefined && isQuotaExhausted(status, body)) {
        // Quota does not recover on retry; park the provider for a while so
        // subsequent leads skip it immediately.
        markUnavailable(key, "quota exhausted", retryAfterMs ?? 15 * 60_000);
      } else if (status !== undefined && isRateLimited(status)) {
        markUnavailable(key, "rate limited", retryAfterMs ?? 60_000);
      } else if (status !== undefined && !isRetryableUpstream(status)) {
        // 4xx that is our fault (bad schema, bad model id). Failing over would
        // just repeat the same mistake elsewhere, so surface it.
        attempts.push({ route, error: body });
        throw new Error(
          `AI request rejected by ${provider.label} (${status}): ${body}`
        );
      }

      attempts.push({ route, error: body });
    }
  }

  const detail = attempts
    .map(a => `${a.route.provider}/${a.route.model}: ${a.error}`)
    .join("; ");
  throw new Error(
    `All AI providers unavailable for task "${params.task}". Tried — ${detail || "no candidates"}`
  );
}

/**
 * Health snapshot for the settings UI.
 *
 * Includes live throttle state per model, because "configured" and "usable right
 * now" are different things: a keyed provider that is cooling down after a 429
 * looks healthy on paper while every request is skipping past it.
 */
export const providerHealth = () =>
  (["groq", "manus", "openrouter", "cerebras"] as ProviderId[]).map(id => {
    const provider = getProvider(id)!;
    return {
      id,
      label: provider.label,
      hasKey: hasApiKey(id),
      apiKeyEnv: provider.apiKeyEnv,
      freeWithoutCard: provider.freeWithoutCard,
      trainsOnData: provider.trainsOnData,
      notes: provider.notes,
      models: provider.models.map(m => ({
        id: m.id,
        label: m.label,
        capabilities: m.capabilities,
        rpm: m.rpm,
        rpd: m.rpd,
        tpm: m.tpm,
        tpd: m.tpd,
        hallucinationRate: m.hallucinationRate,
        notes: m.notes,
        usage: describeState(`${id}:${m.id}`, { rpm: m.rpm, rpd: m.rpd }),
      })),
    };
  });
