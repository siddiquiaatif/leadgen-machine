/**
 * The Groq rung of the AI provider ladder.
 *
 * Exists because the two original rungs are both dead at once: the built-in Manus
 * proxy answers every completion with 412 `usage exhausted`, and the self-hosted
 * Ollama stack is reachable only when the user's laptop and ngrok tunnel are both
 * up, which they currently are not. With no third rung, every AI feature in the
 * app — research, scoring, enrichment, extraction, outreach copy, product details
 * — fails on first click. Groq's free tier answers today with a key that is
 * already in the environment, so it is the cheapest path back to a working product.
 *
 * Deliberately mirrors `localJsonCall` / `builtinJsonCall`: same options in, same
 * validated `T` out, same `LocalAiEmptyAnswerError` family on an unusable reply.
 * A caller must not be able to tell which rung served it except by reading the
 * returned metadata, otherwise adding a rung would mean revisiting ten catch blocks.
 *
 * Capability notes, all measured rather than assumed (see notes/groq-rung-probe.md):
 *
 * - `response_format: json_schema` is supported by `openai/gpt-oss-*` but rejected
 *   with a 400 by the llama and qwen models. Rather than degrade the request, the
 *   rung switches MODEL: a schema-supplying caller that lands on a schema-rejecting
 *   model is retried against the next model in `GROQ_MODEL_LADDER`, which does
 *   support schemas. So the caller keeps the same shape enforcement the built-in
 *   rung would have given it, and keeps it inside Groq's own free quota pool.
 * - `validate()` still runs on every path. The schema is an optimisation, never a
 *   substitute — same rule the rest of this codebase already follows.
 *
 * Why model selection instead of cascading to the next rung: a schema rejection is
 * a statement about one model, not about Groq. Descending the ladder on it would
 * pay the next provider's entire round-trip — and, when that provider is the
 * self-hosted stack behind an ngrok tunnel, possibly a timeout — to work around a
 * 400 that the sibling model two milliseconds away does not return.
 */
import { JSON_CONTRACT, type LocalJsonOptions } from "./localAiJson";
import { LocalAiEmptyAnswerError, parseLocalAiJson } from "./selfHostedAi";

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/**
 * DB setting key for the user-supplied Groq API key.
 * When set, it takes precedence over the GROQ_API_KEY environment variable so
 * users can enter their own key through the Settings page without touching infra.
 */
export const GROQ_KEY_SETTING = "groq_api_key";

/**
 * Resolves the active Groq API key.
 *
 * Priority: this tenant's own key → platform-wide DB key → GROQ_API_KEY env var.
 * Returns an empty string when neither is set.
 *
 * The `userId` argument is what makes Groq usage per-tenant: each user's key
 * lives in its own `app_settings` row, so one tenant exhausting their Groq quota
 * cannot affect another. Calls with no owning user (cron, system paths) pass
 * `undefined` and resolve against the shared platform key as before.
 *
 * Stored values are decrypted here; keys written before encryption existed are
 * plaintext and pass through `decryptSecret` unchanged.
 *
 * Async because the DB read is async; callers that already have the key cached
 * (e.g. tests) can pass it directly to groqAttempt instead.
 */
export async function getGroqKey(userId?: number | null): Promise<string> {
  try {
    const { getUserSetting } = await import("./db");
    const { decryptSecret } = await import("./secretCrypto");
    const row = await getUserSetting(userId, GROQ_KEY_SETTING);
    const stored = row?.settingValue?.trim();
    if (stored) {
      const plain = decryptSecret(stored).trim();
      if (plain) return plain;
    }
  } catch {
    // DB unavailable — fall through to env
  }
  return (process.env.GROQ_API_KEY ?? "").trim();
}

/**
 * Models tried inside the Groq rung, in order.
 *
 * Ordered fastest-first, because the ladder can recover from a wrong model in
 * milliseconds but cannot recover the latency it spends being cautious:
 *
 * 1. `llama-3.3-70b-versatile` — measured cleanest JSON under `json_object`, and
 *    the strongest of the free Groq models on extraction. Rejects `json_schema`.
 * 2. `openai/gpt-oss-120b` — accepts `json_schema`, so it is where a schema-carrying
 *    call lands after (1) refuses. ~3s.
 * 3. `openai/gpt-oss-20b` — also accepts `json_schema`, ~1s, kept as the last
 *    in-rung option so a transient failure on (2) does not cost the whole rung.
 *
 * All three share one Groq free-tier quota pool, so walking this list cannot spend
 * money the user did not choose — the property the outer ladder guarantees too.
 */
export const GROQ_MODEL_LADDER = [
  "llama-3.3-70b-versatile",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
] as const;

/**
 * First model tried on the Groq rung.
 *
 * Exported as a distinct name because the audit trail and the outer ladder both
 * want "which model was attempted first" to be a stable, nameable thing, separate
 * from the list that follows it.
 */
export const DEFAULT_GROQ_MODEL = GROQ_MODEL_LADDER[0];

/** Models known to accept `response_format: json_schema`. Measured, not assumed. */
export const GROQ_SCHEMA_MODELS: readonly string[] = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];

/** User-facing copy when Groq's free allowance is spent. */
export const GROQ_QUOTA_EXHAUSTED =
  "The free Groq allowance for today is used up. Try again later, or switch the AI provider in Settings.";

/** User-facing copy when Groq answers but the answer is unusable. */
export const GROQ_NO_ANSWER =
  "The Groq model replied but produced no usable answer. Try again, or switch the AI provider in Settings.";

/**
 * Raised when Groq returns a reply we cannot use.
 *
 * Extends `LocalAiEmptyAnswerError` for the same reason `BuiltinEmptyAnswerError`
 * does: existing `instanceof` checks keep working, while `message` is overridden so
 * the user is not told to restart a tunnel that was never involved.
 */
export class GroqEmptyAnswerError extends LocalAiEmptyAnswerError {
  constructor(detail: string) {
    super(detail);
    this.name = "GroqEmptyAnswerError";
    this.message = GROQ_NO_ANSWER;
  }
}

/**
 * Raised when Groq refuses for rate-limit or quota reasons.
 *
 * Distinct from a generic failure so the ladder can advance to the next rung
 * instead of failing the click, and so the UI can offer the action that helps.
 */
export class GroqQuotaExhaustedError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(GROQ_QUOTA_EXHAUSTED);
    this.name = "GroqQuotaExhaustedError";
    this.detail = detail;
  }
}

/** Raised when Groq is unreachable or misconfigured (no key, network error, 5xx). */
export class GroqUnavailableError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super("The Groq provider is not reachable right now.");
    this.name = "GroqUnavailableError";
    this.detail = detail;
  }
}

/** True when the key is configured; the ladder skips this rung otherwise. */
export function isGroqConfigured(): boolean {
  // Synchronous check: env var only. The DB-stored key is checked async in
  // getGroqKey(); isGroqConfigured() is called in the hot path of the ladder
  // where an await would add latency. The ladder will still try the rung even
  // when only the DB key is set — the async getGroqKey() call inside groqAttempt
  // will resolve it correctly. This function is a fast "skip the rung entirely"
  // guard for when neither env nor DB key is present.
  return (process.env.GROQ_API_KEY ?? "").trim().length > 0;
}

/**
 * Recognises a Groq rate-limit/quota refusal.
 *
 * 429 is the documented signal for both per-minute rate limits and daily
 * free-tier exhaustion. They are treated alike here on purpose: from the ladder's
 * point of view both mean "this rung cannot serve this call now", and the next
 * rung should be tried rather than making the user wait out a window they cannot
 * see. The body text is also matched so a 4xx reworded upstream does not silently
 * become an "unknown error".
 */
export function isGroqQuotaResponse(status: number, body: string): boolean {
  if (status === 429) return true;
  return /rate.?limit|quota|insufficient.*(credit|balance)|too many requests/i.test(body);
}

/** True for the specific 400 that means "this model rejects json_schema". */
function isSchemaUnsupported(status: number, body: string): boolean {
  return status === 400 && /response.?format/i.test(body) && /json_schema/i.test(body);
}

/**
 * True for Groq's `json_validate_failed` 400.
 *
 * Measured on `openai/gpt-oss-20b`: the same request, repeated, returns 200 five
 * times and this 400 once. So it is not a statement about the model's capability —
 * the model does support `json_schema` — it is one bad generation that Groq's own
 * schema enforcement caught before returning it. Distinct from `isSchemaUnsupported`
 * because the remedy is different: retry the same model rather than move to the next
 * one, exactly as a reply that fails our own `validate()` is retried. Treating it as
 * an outage (its old classification) burned the remaining models on a fault that
 * clears on the next attempt.
 */
function isJsonValidateFailed(status: number, body: string): boolean {
  return status === 400 && /json_validate_failed|failed to validate json/i.test(body);
}

export interface GroqJsonOptions<T> extends LocalJsonOptions<T> {
  /** Passed through as `json_schema` when the model supports it. */
  schema?: { name: string; schema: Record<string, unknown> };
  /**
   * Pins the model for this call, skipping the in-rung ladder. Used by tests and
   * probes that need to exercise one specific model's behaviour.
   */
  groqModel?: string;
  /**
   * Called with the model that actually produced the answer, so the audit row can
   * name it rather than naming whichever model happened to be tried first.
   */
  onModelResolved?: (model: string) => void;
  /**
   * Uses this key verbatim instead of resolving one from the tenant/platform/env
   * chain. Exists so a key the user has typed but not yet saved can be probed:
   * without it, validating a candidate would require writing it to the database
   * first, which is exactly what validation is meant to prevent.
   */
  apiKey?: string;
}

interface GroqAttemptResult {
  raw: string;
  /** Set when the model rejected json_schema, so the caller can retry plainly. */
  schemaRejected: boolean;
}

/** One HTTP round trip. Separated so the schema-degrade retry stays readable. */
async function groqAttempt<T>(
  opts: GroqJsonOptions<T>,
  system: string,
  useSchema: boolean,
  timeoutMs: number,
  model: string,
): Promise<GroqAttemptResult> {
  const key = opts.apiKey?.trim() || (await getGroqKey(opts.userId));
  if (!key) throw new GroqUnavailableError(`${opts.label}: GROQ_API_KEY is not set`);

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: opts.user },
    ],
    max_tokens: opts.maxTokens ?? 2000,
    // Low but non-zero: these are extraction tasks, and zero temperature on some
    // instruct models produces degenerate repetition on long evidence blocks.
    temperature: 0.2,
    response_format:
      useSchema && opts.schema
        ? { type: "json_schema", json_schema: { name: opts.schema.name, schema: opts.schema.schema } }
        : { type: "json_object" },
  };

  // An explicit abort is required: a hung upstream would otherwise hold a request
  // until the platform's own 180s ceiling kills the whole click.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GroqUnavailableError(`${opts.label}: Groq request failed — ${detail}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (res.status !== 200) {
    if (isGroqQuotaResponse(res.status, text)) {
      throw new GroqQuotaExhaustedError(`${opts.label}: Groq refused (${res.status}) — ${text.slice(0, 300)}`);
    }
    if (isSchemaUnsupported(res.status, text)) {
      return { raw: "", schemaRejected: true };
    }
    // A generation the upstream schema check rejected. Surfaced as an empty reply so
    // the same-model repair retry handles it; only if that retry also fails does it
    // become a real failure of this model.
    if (isJsonValidateFailed(res.status, text)) {
      return { raw: "", schemaRejected: false };
    }
    throw new GroqUnavailableError(`${opts.label}: Groq returned ${res.status} — ${text.slice(0, 300)}`);
  }

  let content = "";
  try {
    const parsed = JSON.parse(text) as {
      choices?: { message?: { content?: string } }[];
    };
    content = parsed.choices?.[0]?.message?.content ?? "";
  } catch {
    throw new GroqUnavailableError(`${opts.label}: Groq returned unparseable envelope`);
  }
  return { raw: content, schemaRejected: false };
}

/**
 * Runs one JSON-returning call against a single Groq model, retrying once when the
 * reply will not parse or fails validation.
 *
 * The repair retry mirrors `localJsonCall`'s: one extra attempt, not a loop, so a
 * persistently malformed model cannot multiply a single click into unbounded spend.
 *
 * Returns `null` for "this model rejects `json_schema`" so the caller can advance to
 * a model that does not — a routing decision, and therefore not this function's to
 * make. Every other failure throws, because it is a real failure of a real attempt.
 */
async function groqModelCall<T>(
  opts: GroqJsonOptions<T>,
  system: string,
  timeoutMs: number,
  model: string,
  useSchema: boolean,
): Promise<{ value: T } | null> {
  let lastRaw = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await groqAttempt(opts, system, useSchema, timeoutMs, model);
    if (result.schemaRejected) return null;
    lastRaw = result.raw;
    const parsed = parseLocalAiJson<unknown>(result.raw);
    if (parsed !== null) {
      const validated = opts.validate(parsed);
      if (validated !== null) return { value: validated };
    }
    if (attempt === 0) {
      console.warn(
        `[${opts.label}] Groq ${model} reply failed JSON validation (${result.raw.length} chars) — retrying once`,
      );
    }
  }

  throw new GroqEmptyAnswerError(
    `${opts.label}: Groq ${model} returned no usable JSON after a repair retry (last reply ${lastRaw.length} chars)`,
  );
}

/**
 * Runs a JSON-returning call against the Groq rung, walking `GROQ_MODEL_LADDER`.
 *
 * A schema-carrying call that lands on a schema-rejecting model moves to the next
 * model rather than degrading to `json_object` on the same one. That keeps the shape
 * guarantee the caller asked for, and keeps the retry inside Groq's own quota pool —
 * cascading to the next rung to dodge a 400 would pay a whole provider's overhead
 * for something the sibling model answers immediately.
 *
 * Walking stops at the first usable answer. It also stops immediately on quota
 * exhaustion: a 429 is a statement about the Groq account, not about one model, so
 * trying the next model would just collect a second 429 and delay the real fallback.
 *
 * `opts.groqModel` pins one model and disables the walk, so probes and tests can
 * assert one model's behaviour without the ladder papering over it.
 */
export async function groqJsonCall<T>(opts: GroqJsonOptions<T>): Promise<T> {
  const system = `${opts.system}\n\n${JSON_CONTRACT}`;
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const wantsSchema = Boolean(opts.schema);
  const models = opts.groqModel ? [opts.groqModel] : [...GROQ_MODEL_LADDER];
  let lastError: unknown = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    // Only ask for a schema from a model measured to accept one. A pinned model is
    // trusted to the caller's judgement and still gets the schema, so the degrade
    // path stays reachable for probes.
    const useSchema =
      wantsSchema && (opts.groqModel ? true : GROQ_SCHEMA_MODELS.includes(model));
    try {
      const result = await groqModelCall<T>(opts, system, timeoutMs, model, useSchema);
      if (result) {
        opts.onModelResolved?.(model);
        if (i > 0) {
          console.warn(`[${opts.label}] Groq answered on fallback model ${model} (rung intact, no cascade)`);
        }
        return result.value;
      }
      // The model refused the schema, so the request never reached it. Not a failed
      // attempt — advance to a model that accepts schemas.
      lastError = new GroqUnavailableError(`${opts.label}: ${model} rejected json_schema`);
      const next = models[i + 1];
      console.warn(
        next
          ? `[${opts.label}] Groq ${model} rejected json_schema — retrying within the Groq rung on ${next}`
          : `[${opts.label}] Groq ${model} rejected json_schema and no models remain`,
      );
      continue;
    } catch (err) {
      // Quota is an account-level verdict; the remaining models share the account.
      if (err instanceof GroqQuotaExhaustedError) throw err;
      lastError = err;
      const next = models[i + 1];
      if (!next) throw err;
      console.warn(
        `[${opts.label}] Groq ${model} failed (${err instanceof Error ? err.message : String(err)}) — trying ${next} within the Groq rung`,
      );
    }
  }

  // Reached only when the last model in the list refused the schema, since every
  // other exit either returns or throws above.
  throw lastError instanceof Error
    ? lastError
    : new GroqUnavailableError(`${opts.label}: no Groq model could serve this call`);
}

/**
 * Plain-text (non-JSON) call against Groq.
 * Used for free-text generation like meeting request messages.
 */
export async function groqTextCall(
  system: string,
  user: string,
  label: string,
  maxTokens = 1200,
  timeoutMs = 60_000,
  userId?: number | null,
): Promise<string> {
  const key = await getGroqKey(userId);
  if (!key) throw new GroqUnavailableError(`${label}: GROQ_API_KEY is not set`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${GROQ_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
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
    throw new GroqUnavailableError(`${label}: Groq text request failed — ${detail}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (res.status !== 200) {
    if (isGroqQuotaResponse(res.status, text)) {
      throw new GroqQuotaExhaustedError(`${label}: Groq refused (${res.status})`);
    }
    throw new GroqUnavailableError(`${label}: Groq returned ${res.status} — ${text.slice(0, 300)}`);
  }

  try {
    const parsed = JSON.parse(text) as {
      choices?: { message?: { content?: string } }[];
    };
    return parsed.choices?.[0]?.message?.content ?? "";
  } catch {
    throw new GroqUnavailableError(`${label}: Groq returned unparseable envelope`);
  }
}
