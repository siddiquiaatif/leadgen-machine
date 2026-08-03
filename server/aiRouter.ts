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
  recordTokens,
} from "./aiThrottle";
import { currentRoutes } from "./aiRoutePreferences";
import { parseLLMJson } from "./llmJson";

export type AiRequest = Omit<InvokeParams, "model"> & {
  task: AiTask;
  /** Ask the provider to search the web. Honoured only where supported. */
  webSearch?: boolean;
  /**
   * Permit routing to a provider whose web search costs money.
   *
   * Defaults to false, and deliberately so. OpenRouter's search plugin bills
   * ~$0.005/call even on `:free` models, and the rung would be reached exactly
   * when the free providers are exhausted — i.e. during a bulk run, repeatedly,
   * with nobody watching. Spending has to be asked for explicitly; the failure
   * mode of forgetting this flag is a failed research pass, which is visible and
   * recoverable, rather than a quiet bill.
   */
  allowPaidWebSearch?: boolean;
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

/**
 * A 429 that means "you are done for the day", not "you are going too fast".
 *
 * Groq expresses both with the same status and the same `rate_limit_exceeded`
 * code; only the limit *dimension* in the message distinguishes them. Measured
 * 2026-08-03 against the real API:
 *   RPM: "... on requests per minute (RPM): Limit 30, Used 30 ... try again in 2s"
 *   TPD: "... on tokens per day (TPD): Limit 200000, Used 199325 ... in 3h51m35s"
 * The existing quota regex (`quota|credit|insufficient`) matches neither, so a
 * day-long exhaustion was reported to the operator as a transient rate limit —
 * which is exactly the wrong thing to read when deciding whether to re-run.
 */
const isDailyTokenExhaustion = (status: number, body: string): boolean =>
  status === 429 && /tokens per day|\bTPD\b/i.test(body);

/**
 * Fallback cooldown when a daily-exhaustion 429 carries no `retry-after`.
 * An hour is deliberately coarse: it is long enough that a bulk run stops paying
 * round-trips to rediscover the same wall, and short enough that the model is
 * re-tried well before a genuine midnight reset would have freed it.
 */
const DAILY_EXHAUSTION_FALLBACK_MS = 60 * 60_000;

const isRetryableUpstream = (status: number) =>
  status === 408 || status === 409 || status >= 500;

/**
 * A rejection of *this provider's credentials*, not of the request.
 *
 * The distinction matters because the two 4xx families need opposite handling.
 * A malformed request (400 bad schema, 404 unknown model) will fail identically
 * everywhere, so retrying elsewhere just multiplies the same error — surface it.
 * A dead or unrecognised key is provider-local: every other rung may be fine.
 *
 * Observed 2026-08-03: OpenRouter began returning `401 {"message":"User not
 * found."}` for a previously working key. Because 401 fell into the
 * "our fault, surface it" branch, it aborted the entire chain — so a dead key on
 * the FOURTH rung took down extraction even though Groq was healthy and first.
 * That is exactly the single-provider dependency this layer exists to remove.
 */
const isCredentialRejection = (status: number) =>
  status === 401 || status === 403;

/**
 * Share of a model's per-minute token budget that may be reserved for output.
 * The remainder is left for the prompt, which is billed against the same TPM
 * window. 0.6 was chosen against the observed extraction shape, where research
 * notes dominate the prompt and the JSON answer is far smaller than the ceiling.
 */
const TPM_OUTPUT_SHARE = 0.6;

/**
 * "Request too large" — the request exceeded a per-request or per-minute size
 * limit. Unlike a 400, this is a property of this model's budget rather than of
 * the request's correctness, so a roomier rung may well accept it.
 */
const isRequestTooLarge = (status: number) => status === 413;

/**
 * Names of the top-level keys a strict schema requires, if the request carries
 * one. Used to check that a rung actually answered in the requested shape.
 */
const requiredSchemaKeys = (params: AiRequest): string[] => {
  const schema = jsonSchemaOf(params);
  if (!schema?.strict) return [];
  const required = (schema.schema as { required?: unknown } | undefined)
    ?.required;
  return Array.isArray(required) ? required.map(String) : [];
};

/**
 * Pull the JsonSchema out of a request regardless of which field carried it.
 *
 * `server/_core/llm.ts` gives the two fields DIFFERENT shapes, which is the whole
 * reason this helper exists:
 *   responseFormat: { type: "json_schema", json_schema: { name, schema, strict } }
 *   outputSchema:   { name, schema, strict }          ← flat, no wrapper
 * Three call sites previously assumed the nested form for both, so a caller using
 * `outputSchema` had its `strict: true` ignored (capability gating skipped) and a
 * flat object serialised into `response_format` (rejected by the API).
 */
type NormalisedSchema = {
  name?: string;
  schema?: unknown;
  strict?: boolean;
};

const jsonSchemaOf = (params: AiRequest): NormalisedSchema | undefined => {
  const nested = params.responseFormat ?? params.response_format;
  if (nested && typeof nested === "object" && "json_schema" in nested) {
    return (nested as { json_schema?: NormalisedSchema }).json_schema;
  }
  const flat = params.outputSchema ?? params.output_schema;
  if (!flat || typeof flat !== "object") return undefined;
  // Tolerate a nested object here too: callers have written it both ways, and
  // silently ignoring one of them is what caused the original bug.
  if ("json_schema" in flat) {
    return (flat as { json_schema?: NormalisedSchema }).json_schema;
  }
  return flat as NormalisedSchema;
};

/**
 * Did this rung answer in the shape the caller demanded?
 *
 * A provider that ignores `response_format` returns HTTP 200 with
 * `finish_reason: "stop"` and confident prose — the single worst failure mode in
 * the chain, because every transport-level signal says success while the payload
 * is unusable. Observed 2026-08-03 on `openai/gpt-oss-20b:free`, which answered a
 * six-field product schema with a markdown table of field names.
 *
 * Validating here rather than at each call site means one unusable answer costs a
 * failover instead of a user-visible error, and the capability registry stops
 * being the only line of defence against a provider that misreports itself.
 */
const schemaViolation = (
  params: AiRequest,
  result: InvokeResult
): string | null => {
  const required = requiredSchemaKeys(params);
  if (required.length === 0) return null;

  const content = result.choices?.[0]?.message?.content;
  const parsed = parseLLMJson<Record<string, unknown>>(content);
  if (!parsed) return "response was not parseable JSON despite a strict schema";

  if (!parsed.data || typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
    return "response JSON was not an object despite a strict schema";
  }
  const missing = required.filter(k => !(k in parsed.data));
  if (missing.length > 0) {
    return `response omitted required schema fields: ${missing.join(", ")}`;
  }
  return null;
};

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
  return jsonSchemaOf(params)?.strict === true;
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
    allowPaidWebSearch: _allowPaid,
    routes: _routes,
    ...rest
  } = params;

  if (requiresStrictSchema(params) && !model.capabilities.strictSchema) {
    return null;
  }
  // A model that claims web search is still unusable for it if the provider
  // never told us how to ask — sending a guess is a hard 400, so treat a missing
  // strategy as "cannot search" and let the chain fail over.
  if (webSearch && (!model.capabilities.webSearch || !provider.webSearch)) {
    return null;
  }

  // Billed search is opt-in. Skipping the candidate (rather than quietly
  // dropping the search and answering from memory) matters: an unsourced answer
  // that looks sourced is the exact failure this layer exists to prevent, so the
  // chain should fail over to a free searcher or fail loudly.
  if (
    webSearch &&
    provider.webSearch?.billed === true &&
    params.allowPaidWebSearch !== true
  ) {
    return null;
  }

  const adapted: InvokeParams = { ...rest, model: model.id };

  // Groq (and other TPM-limited providers) count the tokens a request *asks for*
  // against the per-minute ceiling before generating anything, so an oversized
  // `max_tokens` is rejected outright rather than merely capped:
  //   HTTP 413 — Request too large ... on tokens per minute (TPM):
  //   Limit 12000, Requested 32805
  // Every JSON pass sends JSON_MAX_TOKENS (32768) to avoid truncated JSON, which
  // made the most faithful model unreachable for exactly the JSON work it leads
  // the chain for. The registry knows each model's TPM, so derive the ceiling per
  // route rather than trusting one global constant. Prompt tokens are billed
  // against the same window, hence the reserve.
  if (model.tpm !== undefined && typeof adapted.max_tokens === "number") {
    const admissible = Math.max(1024, Math.floor(model.tpm * TPM_OUTPUT_SHARE));
    if (adapted.max_tokens > admissible) adapted.max_tokens = admissible;
  }

  // Callers ask for the *capability*; the adapter expresses it in whatever shape
  // the destination understands — a non-function tool entry on Groq/Manus, or a
  // plugin block on OpenRouter.
  if (webSearch && model.capabilities.webSearch && provider.webSearch) {
    const strategy = provider.webSearch;
    if (strategy.kind === "tool") {
      const existing = Array.isArray(rest.tools) ? rest.tools : [];
      adapted.tools = [...existing, { type: strategy.toolType } as never];
    } else {
      (adapted as Record<string, unknown>).plugins = [
        strategy.maxResults === undefined
          ? { id: strategy.pluginId }
          : { id: strategy.pluginId, max_results: strategy.maxResults },
      ];
    }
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
  // Provider-specific extras (currently OpenRouter's `plugins`) are set by
  // adaptRequest and are not part of InvokeParams. They must be forwarded
  // explicitly: this body is built from an allow-list, so anything unlisted is
  // dropped silently — which previously meant the web plugin was never sent and
  // the model answered from memory instead of searching.
  const plugins = (params as Record<string, unknown>).plugins;

  const body: Record<string, unknown> = {
    model,
    messages: messages as Message[],
  };
  if (tools && tools.length > 0) body.tools = tools;
  if (Array.isArray(plugins) && plugins.length > 0) body.plugins = plugins;
  const tc = tool_choice ?? toolChoice;
  if (tc) body.tool_choice = tc;
  const mt = max_tokens ?? maxTokens;
  if (typeof mt === "number") body.max_completion_tokens = mt;
  // `response_format` on the wire is always the nested form. A flat
  // `outputSchema` ({name, schema, strict}) must be wrapped rather than passed
  // through, or the provider receives a shape it does not recognise.
  const nestedRf = responseFormat ?? response_format;
  const flatRf = outputSchema ?? output_schema;
  if (nestedRf) {
    body.response_format = nestedRf;
  } else if (flatRf && typeof flatRf === "object") {
    body.response_format =
      "json_schema" in flatRf
        ? flatRf
        : { type: "json_schema", json_schema: flatRf };
  }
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
    const limits = { rpm: model.rpm, rpd: model.rpd, tpd: model.tpd };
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
      // A rung can return 200 with an answer that ignores the schema. That is a
      // failure of this rung, not of the request, so bill the tokens it burned
      // and move on rather than handing the caller something unusable.
      const violation = schemaViolation(params, result);
      if (violation) {
        const burned = (result as { usage?: { total_tokens?: number } })?.usage
          ?.total_tokens;
        if (typeof burned === "number") recordTokens(key, burned);
        attempts.push({ route, error: violation });
        continue;
      }
      // Bill the local ledger with the provider's own figure so the next
      // pre-flight check knows how much daily budget is actually left.
      const spent = (result as { usage?: { total_tokens?: number } })?.usage
        ?.total_tokens;
      if (typeof spent === "number") recordTokens(key, spent);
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
      } else if (status !== undefined && isDailyTokenExhaustion(status, body)) {
        // Same shape as a rate limit, opposite meaning: nothing frees up until
        // the daily window rolls over. Groq does send an accurate `retry-after`
        // here, but the fallback must not assume it — a minute-scale default
        // would have the router re-offer an exhausted model all day.
        markUnavailable(
          key,
          "daily token quota exhausted",
          retryAfterMs ?? DAILY_EXHAUSTION_FALLBACK_MS
        );
      } else if (status !== undefined && isRateLimited(status)) {
        markUnavailable(key, "rate limited", retryAfterMs ?? 60_000);
      } else if (status !== undefined && isCredentialRejection(status)) {
        // Park it: a bad key stays bad, and every later lead in a bulk run would
        // otherwise pay the same round-trip to rediscover that.
        markUnavailable(key, "credentials rejected", 60 * 60_000);
      } else if (status !== undefined && isRequestTooLarge(status)) {
        // Deliberately not parked: this rung stays viable for smaller requests,
        // so only this attempt fails over.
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
      // Search billing is a property of the provider's search *mechanism*, not of
      // the model's price, so the UI cannot infer it from `freeWithoutCard`.
      // OpenRouter's `:free` slugs plus the `web` plugin are exactly the case
      // where a free model still charges, so it is surfaced explicitly.
      search: provider.webSearch
        ? {
            billed: provider.webSearch.billed === true,
            approxCostUsd:
              provider.webSearch.kind === "plugin"
                ? provider.webSearch.approxCostUsd
                : undefined,
          }
        : null,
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
        usage: describeState(`${id}:${m.id}`, { rpm: m.rpm, rpd: m.rpd, tpd: m.tpd }),
      })),
    };
  });
