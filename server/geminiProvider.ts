/**
 * Gemini-only LLM provider.
 *
 * The 68af2aa1 tree calls the Manus built-in endpoint exclusively. That endpoint
 * is currently refusing every request with
 *   HTTP 412 {"code":9,"message":"your account has hit a usage exhausted"}
 * which is account-level and therefore applies to all ten of its models, so no
 * model swap can work around it.
 *
 * This module routes the same calls at Google AI Studio using the tenant's own
 * key. It is deliberately Gemini-only: no Groq, no OpenRouter.
 *
 * Three behaviours here were measured against the live API rather than assumed:
 *
 * 1. `tools: [{ type: "web_search" }]` is REJECTED — HTTP 400 "Invalid tool
 *    type: web_search". The built-in endpoint runs the search loop server-side;
 *    Gemini's free tier has no equivalent (its google_search grounding is the
 *    metered part of the API, ~$35/1000 prompts, which we must never enable
 *    silently). So the tool is STRIPPED rather than forwarded, and callers lose
 *    provider-side retrieval. That is a capability loss, not a bug, and it is
 *    reported through `webSearchStripped` so callers can say so honestly.
 * 2. The free tier meters requests PER MODEL. A 429 on one model says nothing
 *    about its siblings — measured: gemini-2.0-flash and gemini-2.0-flash-lite
 *    both 429 while gemini-3.1-flash-lite and gemini-3.5-flash-lite both
 *    answered 200 in the same minute. So a 429 advances to the next model and
 *    only exhausts the provider once every model has refused.
 * 3. Models are retired while still being listed. gemini-2.5-flash-lite returns
 *    404 "This model ... is not found", so a 404 must advance to the next model
 *    too, never fail the call.
 */
import { ENV } from "./_core/env";
import type { InvokeParams, InvokeResult } from "./_core/llm";

const GEMINI_BASE =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

/**
 * Ordered by measured AVAILABILITY, not latency.
 *
 * The free-tier request budget is per model, so putting the fastest/most
 * capable model first means spending the scarcest budget first. Both entries
 * below returned HTTP 200 on a live probe; the retired 2.5 and rate-limited
 * 2.0 models are deliberately kept as trailing fallbacks so that a future
 * quota reset makes them usable again without a code change.
 */
export const GEMINI_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-2.0-flash-lite",
  "gemini-2.0-flash",
] as const;

export class GeminiKeyMissingError extends Error {
  constructor() {
    super(
      "No Gemini API key configured. Add GEMINI_API_KEY so lead research can run.",
    );
    this.name = "GeminiKeyMissingError";
  }
}

export class GeminiExhaustedError extends Error {
  constructor(public readonly detail: string) {
    super(
      `Gemini is out of free-tier capacity on every available model. ${detail}`.trim(),
    );
    this.name = "GeminiExhaustedError";
  }
}

/** Resolves the key. Kept as a function so tests can run without env. */
export function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY ?? "").trim();
}

/** True when a Gemini call can be attempted at all. */
export function geminiConfigured(): boolean {
  return getGeminiApiKey().length > 0;
}

/** A 429 means this model's per-model budget is spent — try a sibling. */
export function isQuotaRefusal(status: number, body: string): boolean {
  if (status === 429) return true;
  return status === 403 && /quota|exhaust/i.test(body);
}

/** A 404 means the model was retired; it may still appear in /models. */
export function isModelRetired(status: number, body: string): boolean {
  return status === 404 && /not found|no longer available/i.test(body);
}

/**
 * Strips parameters Gemini's OpenAI-compatible endpoint rejects.
 *
 * Asserted three ways in tests, because a stray `google_search` key would be an
 * invisible BILL rather than a visible failure: no tools array survives, the
 * serialised body contains no "google_search", and no tool_config is added.
 */
export function buildGeminiPayload(
  params: InvokeParams,
  model: string,
): { payload: Record<string, unknown>; webSearchStripped: boolean } {
  const {
    messages,
    tools,
    outputSchema,
    output_schema,
    responseFormat,
    response_format,
    maxTokens,
    max_tokens,
  } = params;

  const webSearchStripped = Boolean(
    tools?.some(t => (t as { type?: string }).type === "web_search"),
  );

  const payload: Record<string, unknown> = { model, messages };

  const resolvedMaxTokens = max_tokens ?? maxTokens;
  if (typeof resolvedMaxTokens === "number") {
    payload.max_tokens = resolvedMaxTokens;
  }

  // Any JSON-shaped request maps to json_object, which is measured-supported.
  // json_schema is NOT forwarded: the strict-schema dialects differ between the
  // built-in proxy and Gemini, and parseLLMJson already repairs loose JSON, so
  // forwarding a schema Gemini reads differently would trade a working call for
  // a 400.
  const wantsJson =
    outputSchema ||
    output_schema ||
    (responseFormat && responseFormat.type !== "text") ||
    (response_format && response_format.type !== "text");
  if (wantsJson) {
    payload.response_format = { type: "json_object" };
  }

  return { payload, webSearchStripped };
}

export type GeminiCallResult = InvokeResult & {
  /** Which model actually served the request. */
  servedBy: string;
  /** True when provider-side web_search was requested but could not be honoured. */
  webSearchStripped: boolean;
};

/**
 * Calls Gemini, walking the model list on per-model quota refusals and
 * retirements. Throws GeminiExhaustedError only when EVERY model has refused.
 */
export async function invokeGemini(
  params: InvokeParams,
  fetchImpl: typeof fetch = fetch,
): Promise<GeminiCallResult> {
  const key = getGeminiApiKey();
  if (!key) throw new GeminiKeyMissingError();

  const refusals: string[] = [];

  for (const model of GEMINI_MODELS) {
    const { payload, webSearchStripped } = buildGeminiPayload(params, model);

    let response: Response;
    try {
      response = await fetchImpl(GEMINI_BASE, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      // Transport failure is not a quota fact — record and try the next model.
      refusals.push(
        `${model}: network error (${error instanceof Error ? error.message : "unknown"})`,
      );
      continue;
    }

    if (response.ok) {
      const json = (await response.json()) as InvokeResult;
      return { ...json, servedBy: model, webSearchStripped };
    }

    const body = await response.text();

    if (isQuotaRefusal(response.status, body) || isModelRetired(response.status, body)) {
      refusals.push(`${model}: ${response.status}`);
      continue;
    }

    // A genuine request error (e.g. 400 malformed) is OUR fault and will repeat
    // identically on every model, so failing fast beats burning the whole list.
    throw new Error(
      `Gemini invoke failed on ${model}: ${response.status} ${response.statusText} – ${body.slice(0, 500)}`,
    );
  }

  throw new GeminiExhaustedError(refusals.join("; "));
}

/** True when the built-in endpoint is the one that is exhausted. */
export function isBuiltInExhausted(message: string): boolean {
  return /usage exhausted|412/i.test(message);
}

/** Whether the built-in endpoint is even configured on this deployment. */
export function builtInConfigured(): boolean {
  return Boolean(ENV.forgeApiKey);
}
