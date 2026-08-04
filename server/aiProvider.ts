/**
 * Chooses which model backend serves a structured AI call, and makes that choice
 * one decision in one place rather than an import in every feature module.
 *
 * Why this exists at all: the app was built on the metered built-in LLM, moved
 * wholesale onto the user's self-hosted Ollama box when the built-in quota was
 * exhausted, and has now been asked to support both. The naive way to satisfy
 * "support both" is an `if` at each of the ten-odd call sites; that spreads a
 * policy decision across ten files and guarantees they drift. Instead every
 * feature calls `providerJsonCall()` and stays ignorant of which backend answered.
 *
 * The two backends are genuinely not interchangeable, and the differences are the
 * reason this file is more than a switch statement:
 *
 * - The built-in models enforce `response_format: json_schema`, so a caller that
 *   supplies a schema gets a shape guarantee. Ollama's native `/api/chat` has no
 *   such enforcement, so the local path puts the contract in the prompt and
 *   validates afterwards. Both paths therefore still run `validate()` — the schema
 *   is an optimisation, never a substitute.
 * - The built-in models can search the web themselves via the `web_search` tool.
 *   The local model cannot, which is why grounding is passed in as text. Callers
 *   already do their own SearXNG grounding, so this module keeps that behaviour
 *   for BOTH backends: identical evidence in, comparable answers out. Letting the
 *   built-in path search independently would make the two providers' output
 *   incomparable and would quietly reintroduce per-search billing.
 * - Cost is asymmetric in the extreme: built-in is metered per token on every
 *   call (dev preview included — the dev server is not a free tier), local is free
 *   but runs at ~6-7 tok/s on a laptop GPU. So "which is better" has no fixed
 *   answer and belongs to the user, not to us.
 */

import { getSetting } from "./db";
import { invokeLLM } from "./_core/llm";
import { JSON_CONTRACT, localJsonCall, type LocalJsonOptions } from "./localAiJson";
import { LocalAiEmptyAnswerError, parseLocalAiJson } from "./selfHostedAi";

export const AI_PROVIDER_SETTING = "ai_provider";

export type AiProvider = "builtin" | "selfhosted";

/**
 * Default provider.
 *
 * `selfhosted` rather than `builtin`, and that is a measurement-driven choice, not
 * a preference: a probe of `POST /v1/chat/completions` returns
 * 412 `{"code":9,"message":"your account has hit a usage exhausted"}` while
 * `GET /v1/models` still returns 200. Defaulting to a backend that refuses every
 * completion would mean each AI button fails on first click. When credits return,
 * flipping the toggle is enough — no code change.
 */
export const DEFAULT_AI_PROVIDER: AiProvider = "selfhosted";

/**
 * Model used for built-in calls.
 *
 * Chosen for cost per structured extraction rather than raw capability: these are
 * extraction and summarisation jobs over supplied evidence, not reasoning tasks,
 * so the cheapest competent model is the right default. Overridable per call.
 */
export const DEFAULT_BUILTIN_MODEL = "gpt-5-mini";

/** User-facing copy for an exhausted built-in allowance. */
export const BUILTIN_QUOTA_EXHAUSTED =
  "The Manus built-in model has no credits left on this account. Switch the AI provider to your self-hosted model in Settings, or top up credits.";

/** User-facing copy when the built-in model answers but the answer is unusable. */
export const BUILTIN_NO_ANSWER =
  "The Manus built-in model replied but produced no usable answer. Try again, or switch the AI provider in Settings.";

/**
 * Raised when the built-in model returns a reply we cannot use.
 *
 * Extends `LocalAiEmptyAnswerError` so existing `catch` blocks and `instanceof`
 * checks written for the local path keep working unchanged. It exists because that
 * parent class hard-codes its user-facing `message` to the local-stack copy
 * ("Your local model … use a shorter product name"), which would tell the user to
 * go restart a tunnel that was never involved in the failure. The `detail` field
 * carries the diagnostic text; `message` is what the user reads.
 */
export class BuiltinEmptyAnswerError extends LocalAiEmptyAnswerError {
  constructor(detail: string) {
    super(detail);
    this.name = "BuiltinEmptyAnswerError";
    this.message = BUILTIN_NO_ANSWER;
  }
}

/**
 * Raised when the built-in provider refuses a call for lack of credits.
 *
 * A distinct class because this failure is neither transient nor fixable by
 * retrying — the built-in client already retried four times with backoff before
 * surfacing it. Callers need to tell it apart from a genuine outage so the UI can
 * offer the one action that helps (switch provider) instead of "try again", and so
 * `providerJsonCall` can fall back automatically.
 */
export class BuiltinQuotaExhaustedError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(BUILTIN_QUOTA_EXHAUSTED);
    this.name = "BuiltinQuotaExhaustedError";
    this.detail = detail;
  }
}

/**
 * Recognises the quota refusal in whatever form it reaches us.
 *
 * Matching on text is unpleasant but unavoidable: `invokeLLM` flattens the HTTP
 * status and body into an Error message, so the structured 412 is gone by the time
 * a caller sees it. Both the status and the upstream phrase are accepted so a
 * reworded message on either side does not silently turn "out of credits" back
 * into "unknown error".
 */
export function isQuotaExhausted(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("412") ||
    /usage exhausted/i.test(msg) ||
    /quota/i.test(msg) ||
    /insufficient.*(credit|balance)/i.test(msg)
  );
}

/** Reads the persisted provider preference, tolerating an unreadable settings row. */
export async function getAiProvider(): Promise<AiProvider> {
  try {
    const row = await getSetting(AI_PROVIDER_SETTING);
    const value = row?.settingValue?.trim();
    if (value === "builtin" || value === "selfhosted") return value;
  } catch {
    // A settings read failure must not decide provider policy; fall through.
  }
  return DEFAULT_AI_PROVIDER;
}

export interface ProviderJsonOptions<T> extends LocalJsonOptions<T> {
  /**
   * JSON schema for the built-in path. When supplied the built-in call uses
   * `response_format: json_schema` and gets a shape guarantee the local path
   * cannot offer. Omit it and the built-in path falls back to prompt-enforced
   * JSON, exactly like the local path.
   */
  schema?: { name: string; schema: Record<string, unknown> };
  /** Overrides the provider preference for this call. Used by tests and probes. */
  provider?: AiProvider;
  /** Overrides the built-in model for this call. */
  builtinModel?: string;
}

/**
 * Runs one JSON-returning call against the built-in model.
 *
 * Mirrors `localJsonCall`'s contract deliberately — same options in, same
 * validated `T` out, same `LocalAiEmptyAnswerError` when the reply is unusable —
 * so that swapping providers cannot change a caller's error handling. The only
 * asymmetry is `BuiltinQuotaExhaustedError`, which has no local analogue.
 */
export async function builtinJsonCall<T>(opts: ProviderJsonOptions<T>): Promise<T> {
  // Even with a schema, the contract sentence stays: it is what tells the model
  // that an empty field is an acceptable answer. Without it, models pad missing
  // values with plausible-looking guesses, which is precisely the fabricated-data
  // failure this app has already had to clean out of its database once.
  const system = `${opts.system}\n\n${JSON_CONTRACT}`;

  let raw: string;
  try {
    const result = await invokeLLM({
      model: opts.builtinModel ?? DEFAULT_BUILTIN_MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: opts.user },
      ],
      maxTokens: opts.maxTokens ?? 2000,
      ...(opts.schema
        ? {
            responseFormat: {
              type: "json_schema" as const,
              json_schema: { name: opts.schema.name, schema: opts.schema.schema },
            },
          }
        : { responseFormat: { type: "json_object" as const } }),
    });
    const content = result.choices?.[0]?.message?.content;
    raw = typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map(p => (p.type === "text" ? p.text : "")).join("")
        : "";
  } catch (err) {
    if (isQuotaExhausted(err)) {
      throw new BuiltinQuotaExhaustedError(
        `${opts.label}: built-in LLM refused the call — ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    throw err;
  }

  const parsed = parseLocalAiJson<unknown>(raw);
  if (parsed !== null) {
    const validated = opts.validate(parsed);
    if (validated !== null) return validated;
  }
  throw new BuiltinEmptyAnswerError(
    `${opts.label}: built-in model returned no usable JSON (reply ${raw.length} chars)`,
  );
}

export interface ProviderCallResult<T> {
  data: T;
  /** Which backend actually produced this answer. */
  provider: AiProvider;
  /** True when the built-in provider was asked first and fell back to local. */
  fellBack: boolean;
}

/**
 * The single entry point every AI feature uses.
 *
 * Resolves the provider preference, runs the call, and — when the built-in
 * provider is out of credits — transparently retries on the self-hosted stack
 * rather than failing the user's click. The fallback is deliberately one-directional:
 * an exhausted quota is a hard, persistent state, whereas an unreachable laptop is
 * the user's own machine being off, which they can see and fix. Falling back from
 * local to metered built-in would spend money the user did not ask to spend.
 */
export async function providerJsonCallWithMeta<T>(
  opts: ProviderJsonOptions<T>,
): Promise<ProviderCallResult<T>> {
  const provider = opts.provider ?? (await getAiProvider());

  if (provider === "builtin") {
    try {
      const data = await builtinJsonCall<T>(opts);
      return { data, provider: "builtin", fellBack: false };
    } catch (err) {
      if (err instanceof BuiltinQuotaExhaustedError) {
        console.warn(
          `[${opts.label}] built-in quota exhausted — falling back to self-hosted model`,
        );
        const data = await localJsonCall<T>(opts);
        return { data, provider: "selfhosted", fellBack: true };
      }
      throw err;
    }
  }

  const data = await localJsonCall<T>(opts);
  return { data, provider: "selfhosted", fellBack: false };
}

/** Convenience wrapper for callers that do not care which backend answered. */
export async function providerJsonCall<T>(opts: ProviderJsonOptions<T>): Promise<T> {
  const { data } = await providerJsonCallWithMeta<T>(opts);
  return data;
}
