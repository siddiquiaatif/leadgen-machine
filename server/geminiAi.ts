/**
 * The Gemini rung of the AI provider ladder.
 *
 * Exists because Groq's free allowance is the app's binding constraint, measured
 * rather than assumed: `llm_usage` records 308 Groq calls with 71 successes, and
 * 236 of the 237 failures are quota refusals. Groq's free tier is capped on
 * TOKENS/day (~200k), and this app's calls are token-heavy by design — each one
 * carries ~12KB of harvested evidence — so a token cap binds early. Gemini's free
 * tier is capped on REQUESTS/day with input and output tokens free of charge,
 * which is the opposite shape and therefore suits a pipeline that makes few, large
 * calls. At 2-3 calls per lead that is a materially higher lead ceiling.
 *
 * Deliberately mirrors `groqAi` / `openRouterAi`: same options in, same validated
 * `T` out, same error family. A caller must not be able to tell which rung served
 * it except by reading the returned metadata.
 *
 * Two decisions worth stating because both are about not spending money:
 *
 * 1. Google Search grounding is NOT enabled. Gemini can retrieve the web itself via
 *    the `google_search` tool, and it is metered ($35/1,000 grounded prompts beyond
 *    a small daily allowance) — i.e. the one part of Gemini that is not free is the
 *    part that duplicates work Jina Reader already does at zero cost. This client
 *    sends no `tools` array at all, and a test pins that.
 * 2. Quota refusals are classified into their own error type so the ladder DESCENDS
 *    to Groq rather than surfacing a failure. Google returns 429 RESOURCE_EXHAUSTED
 *    for both free-tier limits and depleted prepay credits; from the ladder's point
 *    of view both mean "this rung cannot serve now".
 *
 * Endpoint: Google publishes an OpenAI-compatible surface at
 * `generativelanguage.googleapis.com/v1beta/openai`, verified live (a bogus key
 * returns "Please pass a valid API key", so the route exists). Using it rather than
 * the native `generateContent` shape means this file is a near-copy of the
 * OpenRouter client instead of a new response parser to maintain.
 */

import { JSON_CONTRACT, type LocalJsonOptions } from "./localAiJson";
import { LocalAiEmptyAnswerError, parseLocalAiJson } from "./selfHostedAi";

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

/**
 * Models tried inside the Gemini rung, in order.
 *
 * 1. `gemini-2.5-flash` — the intended workhorse: strong extraction quality with a
 *    large free request allowance.
 * 2. `gemini-2.5-flash-lite` — cheaper on Google's side and carries its own limit,
 *    so a per-model cap on (1) does not cost the whole rung.
 *
 * Both share the project's free-tier request budget, so walking this list cannot
 * escalate into spend the user did not choose — the same property the outer ladder
 * guarantees.
 */
export const GEMINI_MODEL_LADDER = ["gemini-2.5-flash", "gemini-2.5-flash-lite"] as const;

/** First model tried on the Gemini rung. */
export const DEFAULT_GEMINI_MODEL = GEMINI_MODEL_LADDER[0];

/**
 * DB setting key for a tenant-supplied Gemini API key.
 *
 * Mirrors GROQ_KEY_SETTING and OPENROUTER_KEY_SETTING: a per-user row wins over the
 * platform-wide row, which wins over the GEMINI_API_KEY env var.
 */
export const GEMINI_KEY_SETTING = "gemini_api_key";

/** User-facing copy when Gemini's free allowance is spent. */
export const GEMINI_QUOTA_EXHAUSTED =
  "The free Google AI Studio allowance for this key is used up. Leadline will use Groq or OpenRouter for this call.";

/**
 * User-facing copy when the key's project is on prepaid billing with no credits.
 *
 * Separate from GEMINI_QUOTA_EXHAUSTED because the two arrive identically (429
 * RESOURCE_EXHAUSTED) and have opposite remedies. A free-tier cap clears by itself
 * at midnight US Pacific; depleted prepay credits never clear with the clock, so
 * telling the user their "free allowance is used up" would send them to wait out a
 * reset that is never coming. Measured verbatim against a live key.
 */
export const GEMINI_PREPAY_DEPLETED =
  "This Gemini key's Google Cloud project is on prepaid billing with no credits left, so it cannot serve requests and will not reset daily. Create a key on a project with no billing account attached to use the free tier. Leadline will use Groq or OpenRouter meanwhile.";

/** True when a 429 body identifies depleted prepaid credits rather than a free-tier cap. */
export function isGeminiPrepayDepleted(body: string): boolean {
  return /prepayment credits|prepay/i.test(body);
}

/** User-facing copy when Gemini answers but the answer is unusable. */
export const GEMINI_NO_ANSWER =
  "The Gemini model replied but produced no usable answer. Try again, or switch the AI provider in Settings.";

/**
 * Raised when Gemini returns a reply we cannot use.
 *
 * Extends `LocalAiEmptyAnswerError` for the same reason the Groq and built-in
 * variants do: existing `instanceof` checks keep working, while `message` is
 * overridden so the user is not told to restart infrastructure never involved.
 */
export class GeminiEmptyAnswerError extends LocalAiEmptyAnswerError {
  constructor(detail: string) {
    super(detail);
    this.name = "GeminiEmptyAnswerError";
    this.message = GEMINI_NO_ANSWER;
  }
}

/**
 * Raised when Gemini refuses for rate-limit or quota reasons.
 *
 * Distinct so the ladder advances to Groq instead of failing the click.
 */
export class GeminiQuotaExhaustedError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    // The message is chosen from the detail, so every surface that shows
    // `err.message` — toasts, the failure block, the activity log — reports the
    // remedy that actually applies, without each of them re-deriving it.
    super(isGeminiPrepayDepleted(detail) ? GEMINI_PREPAY_DEPLETED : GEMINI_QUOTA_EXHAUSTED);
    this.name = "GeminiQuotaExhaustedError";
    this.detail = detail;
  }
}

/** Raised when Gemini is unreachable or misconfigured (no key, network error, 5xx). */
export class GeminiUnavailableError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super("The Gemini provider is not reachable right now.");
    this.name = "GeminiUnavailableError";
    this.detail = detail;
  }
}

/**
 * Resolves the active Gemini key for a tenant.
 *
 * Priority: this tenant's own key → platform-wide DB key → env var. Stored values
 * are decrypted; pre-encryption plaintext rows pass through unchanged.
 */
export async function getGeminiKey(userId?: number | null): Promise<string> {
  try {
    const { getUserSetting } = await import("./db");
    const { decryptSecret } = await import("./secretCrypto");
    const row = await getUserSetting(userId, GEMINI_KEY_SETTING);
    const stored = row?.settingValue?.trim();
    if (stored) {
      const plain = decryptSecret(stored).trim();
      if (plain) return plain;
    }
  } catch {
    // DB unavailable — fall through to env
  }
  return (process.env.GEMINI_API_KEY ?? "").trim();
}

/**
 * Fast synchronous "skip the rung entirely" guard, matching `isGroqConfigured`.
 *
 * Env-only on purpose: this is called in the ladder's hot path where an await adds
 * latency to every call. A tenant whose key lives only in the DB is still served,
 * because `getGeminiKey` inside the attempt resolves it.
 */
export function isGeminiConfigured(): boolean {
  return (process.env.GEMINI_API_KEY ?? "").trim().length > 0;
}

/**
 * Recognises a Gemini rate-limit/quota refusal.
 *
 * 429 covers both per-minute rate limits and daily free-tier exhaustion, and also
 * the depleted-prepay-credits case. All three mean the same thing to the ladder.
 * Body text is matched too so a reworded upstream message does not silently become
 * an "unknown error" and strand the click instead of descending.
 */
export function isGeminiQuotaResponse(status: number, body: string): boolean {
  if (status === 429) return true;
  return /RESOURCE_EXHAUSTED|rate.?limit|quota|prepayment credits|insufficient.*(credit|balance)|too many requests/i.test(
    body,
  );
}

/** True for the 400 that means "this model rejects json_schema". */
function isSchemaUnsupported(status: number, body: string): boolean {
  return status === 400 && /response.?format/i.test(body) && /json_schema/i.test(body);
}

export interface GeminiJsonOptions<T> extends LocalJsonOptions<T> {
  /** Passed through as `json_schema` when the model supports it. */
  schema?: { name: string; schema: Record<string, unknown> };
  /** Pins the model for this call, skipping the in-rung ladder. Used by tests. */
  geminiModel?: string;
  /** Names the model that actually answered, so the audit row is accurate. */
  onModelResolved?: (model: string) => void;
  /**
   * Uses this key verbatim instead of resolving one from the tenant/platform/env
   * chain, so a key the user has typed but not yet saved can be probed without
   * being persisted first.
   */
  apiKey?: string;
}

interface GeminiAttemptResult {
  raw: string;
  /** Set when the model rejected json_schema, so the caller can retry plainly. */
  schemaRejected: boolean;
}

/** One HTTP round trip. Separated so the schema-degrade retry stays readable. */
async function geminiAttempt<T>(
  opts: GeminiJsonOptions<T>,
  system: string,
  useSchema: boolean,
  timeoutMs: number,
  model: string,
): Promise<GeminiAttemptResult> {
  const key = opts.apiKey?.trim() || (await getGeminiKey(opts.userId));
  if (!key) throw new GeminiUnavailableError(`${opts.label}: GEMINI_API_KEY is not set`);

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: opts.user },
    ],
    max_tokens: opts.maxTokens ?? 2000,
    // Low but non-zero, matching the Groq rung: these are extraction tasks, and
    // zero temperature makes some models repeat degenerately on long evidence.
    temperature: 0.2,
    response_format:
      useSchema && opts.schema
        ? { type: "json_schema", json_schema: { name: opts.schema.name, schema: opts.schema.schema } }
        : { type: "json_object" },
  };
  // NOTE: no `tools` key. Gemini's google_search grounding is metered, and Jina
  // Reader already performs retrieval for free. See the file header.

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${GEMINI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GeminiUnavailableError(`${opts.label}: Gemini request failed — ${detail}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (res.status !== 200) {
    if (isGeminiQuotaResponse(res.status, text)) {
      throw new GeminiQuotaExhaustedError(
        `${opts.label}: Gemini refused (${res.status}) — ${text.slice(0, 300)}`,
      );
    }
    if (isSchemaUnsupported(res.status, text)) {
      return { raw: "", schemaRejected: true };
    }
    throw new GeminiUnavailableError(`${opts.label}: Gemini returned ${res.status} — ${text.slice(0, 300)}`);
  }

  let content = "";
  try {
    const parsed = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
    content = parsed.choices?.[0]?.message?.content ?? "";
  } catch {
    throw new GeminiUnavailableError(`${opts.label}: Gemini returned unparseable envelope`);
  }
  return { raw: content, schemaRejected: false };
}

/**
 * Runs one JSON call against a single Gemini model, retrying once when the reply
 * will not parse or fails validation.
 *
 * Returns `null` for "this model rejects json_schema" so the caller can advance to
 * one that does — a routing decision, and therefore not this function's to make.
 */
async function geminiModelCall<T>(
  opts: GeminiJsonOptions<T>,
  system: string,
  timeoutMs: number,
  model: string,
  useSchema: boolean,
): Promise<{ value: T } | null> {
  let lastRaw = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await geminiAttempt(opts, system, useSchema, timeoutMs, model);
    if (result.schemaRejected) return null;
    lastRaw = result.raw;
    const parsed = parseLocalAiJson<unknown>(result.raw);
    if (parsed !== null) {
      const validated = opts.validate(parsed);
      if (validated !== null) return { value: validated };
    }
    if (attempt === 0) {
      console.warn(
        `[${opts.label}] Gemini ${model} reply failed JSON validation (${result.raw.length} chars) — retrying once`,
      );
    }
  }

  throw new GeminiEmptyAnswerError(
    `${opts.label}: Gemini ${model} returned no usable JSON after a repair retry (last reply ${lastRaw.length} chars)`,
  );
}

/**
 * Runs a JSON-returning call on the Gemini rung, walking `GEMINI_MODEL_LADDER`.
 *
 * A schema rejection advances to the next model rather than descending the outer
 * ladder, for the same reason the Groq rung does it: a 400 about `response_format`
 * is a statement about one model, not about the provider, and the sibling model is
 * milliseconds away while the next provider is a full round trip.
 */
export async function geminiJsonCall<T>(
  opts: GeminiJsonOptions<T>,
  timeoutMs = 120_000,
): Promise<T> {
  const system = `${opts.system}\n\n${JSON_CONTRACT}`;
  const models = opts.geminiModel ? [opts.geminiModel] : [...GEMINI_MODEL_LADDER];

  let lastSchemaRejection: string | null = null;
  for (const model of models) {
    opts.onModelResolved?.(model);
    const result = await geminiModelCall(opts, system, timeoutMs, model, Boolean(opts.schema));
    if (result) return result.value;
    // Model rejected json_schema. Try the next model, which may accept it.
    lastSchemaRejection = model;
  }

  // Every model rejected the schema. Rather than fail, retry the first model
  // WITHOUT the schema: `validate()` is the real gate on every path in this
  // codebase, so prompt-enforced JSON is a genuine answer, not a degraded one.
  if (lastSchemaRejection) {
    console.warn(
      `[${opts.label}] all Gemini models rejected json_schema — retrying ${models[0]} with prompt-enforced JSON`,
    );
    const plain = await geminiModelCall(opts, system, timeoutMs, models[0], false);
    if (plain) return plain.value;
  }

  throw new GeminiEmptyAnswerError(`${opts.label}: no Gemini model produced usable JSON`);
}

/**
 * Plain text (non-JSON) call via Gemini, for free-text generation such as meeting
 * request messages.
 */
export async function geminiTextCall(
  system: string,
  user: string,
  label: string,
  maxTokens = 1200,
  timeoutMs = 60_000,
  userId?: number | null,
): Promise<string> {
  const key = await getGeminiKey(userId);
  if (!key) throw new GeminiUnavailableError(`${label}: GEMINI_API_KEY is not set`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${GEMINI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: DEFAULT_GEMINI_MODEL,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: maxTokens,
        temperature: 0.7,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GeminiUnavailableError(`${label}: Gemini request failed — ${detail}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (res.status !== 200) {
    if (isGeminiQuotaResponse(res.status, text)) {
      throw new GeminiQuotaExhaustedError(`${label}: Gemini refused (${res.status}) — ${text.slice(0, 300)}`);
    }
    throw new GeminiUnavailableError(`${label}: Gemini returned ${res.status} — ${text.slice(0, 300)}`);
  }

  try {
    const parsed = JSON.parse(text) as { choices?: { message?: { content?: string } }[] };
    return parsed.choices?.[0]?.message?.content ?? "";
  } catch {
    throw new GeminiUnavailableError(`${label}: Gemini returned unparseable envelope`);
  }
}
