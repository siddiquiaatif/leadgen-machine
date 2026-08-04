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
import { recordLlmUsage } from "./db";
import { invokeLLM } from "./_core/llm";
import { JSON_CONTRACT, localJsonCall, type LocalJsonOptions } from "./localAiJson";
import { LocalAiEmptyAnswerError, parseLocalAiJson } from "./selfHostedAi";
import {
  DEFAULT_GROQ_MODEL,
  GroqQuotaExhaustedError,
  GroqUnavailableError,
  groqJsonCall,
  isGroqConfigured,
} from "./groqAi";

export const AI_PROVIDER_SETTING = "ai_provider";

/**
 * `groq` was added as a third rung after both original rungs were observed down at
 * the same moment: the built-in proxy refusing every completion with 412, and the
 * self-hosted tunnel refusing connections because the user's machine was off. With
 * only two rungs that state left every AI feature in the app dead on first click.
 */
export type AiProvider = "builtin" | "groq" | "selfhosted";

/**
 * Default provider.
 *
 * `groq` rather than `selfhosted`, and as before this is measurement-driven. The
 * built-in proxy answers `POST /v1/chat/completions` with 412 `usage exhausted`,
 * and the self-hosted stack is reachable only while the user's laptop and ngrok
 * tunnel are both up — a probe returns connection-refused. Groq's free tier
 * answers today with a key already present in the environment, so it is the only
 * default under which the app's AI features work on a first click. Changing this
 * is a settings flip, not a code change.
 */
export const DEFAULT_AI_PROVIDER: AiProvider = "groq";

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
    if (value === "builtin" || value === "groq" || value === "selfhosted") return value;
  } catch {
    // A settings read failure must not decide provider policy; fall through.
  }
  return DEFAULT_AI_PROVIDER;
}

export interface ProviderJsonOptions<T> extends LocalJsonOptions<T> {
  /**
   * JSON schema for the hosted paths. When supplied, both the built-in call and
   * the Groq call use `response_format: json_schema` and get a shape guarantee the
   * self-hosted path cannot offer. Omit it and they fall back to prompt-enforced
   * JSON, exactly like the self-hosted path.
   */
  schema?: { name: string; schema: Record<string, unknown> };
  /** Overrides the provider preference for this call. Used by tests and probes. */
  provider?: AiProvider;
  /** Overrides the built-in model for this call. */
  builtinModel?: string;
  /** Overrides the Groq model for this call. */
  groqModel?: string;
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
  /** True when the preferred provider could not serve and a lower rung answered. */
  fellBack: boolean;
}

/**
 * Classifies a rung failure into the small `outcome` vocabulary the audit table
 * records. Lives here rather than in each rung so the vocabulary has one owner.
 */
function usageOutcome(err: unknown): "quota" | "unreachable" | "empty" | "error" {
  if (err instanceof BuiltinQuotaExhaustedError || err instanceof GroqQuotaExhaustedError) return "quota";
  if (err instanceof GroqUnavailableError) return "unreachable";
  if (err instanceof LocalAiEmptyAnswerError) return "empty";
  // The self-hosted rung surfaces an unreachable tunnel as a plain fetch failure.
  const msg = err instanceof Error ? err.message : String(err);
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|abort|timeout/i.test(msg)) return "unreachable";
  return "error";
}

/**
 * Runs one rung and records the attempt, whatever the outcome.
 *
 * Every rung goes through here so the audit table cannot drift from the ladder's
 * real behaviour — there is no path that tries a provider without writing a row.
 * The write is awaited rather than detached because production is serverless and
 * may freeze the instant the response is sent; a fire-and-forget insert would be
 * lost in exactly the cases where the ladder misbehaved and we need the evidence.
 * The write goes through `audit()`, which cannot throw, so recording an attempt can
 * never turn a good answer into a failed click.
 */
async function runRung<T>(
  provider: AiProvider,
  model: ModelRef,
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  const started = Date.now();
  try {
    const data = await fn();
    await audit({ provider, model: resolveModel(model), label, ok: true, ms: Date.now() - started });
    return data;
  } catch (err) {
    await audit({
      provider,
      model: resolveModel(model),
      label,
      ok: false,
      outcome: usageOutcome(err),
      detail: err instanceof Error ? err.message : String(err),
      ms: Date.now() - started,
    });
    throw err;
  }
}

/**
 * Lets a rung name the model it actually used.
 *
 * The Groq rung walks its own model list, so the model is not known until the call
 * returns. `runRung` is handed a thunk instead of a value so the audit row records
 * the model that answered rather than the one that was tried first — otherwise an
 * intra-rung retry is invisible in the very table built to make provider behaviour
 * auditable, and its latency is misattributed to a model that only returned a 400.
 */
type ModelRef = string | null | (() => string | null);

function resolveModel(model: ModelRef): string | null {
  return typeof model === "function" ? model() : model;
}

/**
 * Runs the Groq rung, letting it report which of its models answered.
 *
 * Kept as one helper because both entry paths into the Groq rung — the descent from
 * an exhausted built-in provider, and Groq being the chosen provider — need the same
 * audit fidelity. Two inline copies would be two places to forget it.
 */
function runGroqRung<T>(requested: string | undefined, opts: ProviderJsonOptions<T>): Promise<T> {
  // Falls back to the requested/default model so a failure before any model
  // resolves is still attributed to the model that was about to be tried.
  let answered: string | null = requested ?? DEFAULT_GROQ_MODEL;
  return runRung(
    "groq",
    () => answered,
    opts.label,
    () =>
      groqJsonCall<T>({
        ...opts,
        onModelResolved: model => {
          answered = model;
        },
      }),
  );
}

/**
 * Audit write that cannot become a failure mode of its own.
 *
 * `recordLlmUsage` already swallows database errors, but the guarantee that matters
 * — observability never breaks the thing it observes — should not depend on another
 * function keeping that discipline forever. Enforcing it at the call site makes it
 * true regardless of how the writer is later changed.
 */
async function audit(row: Parameters<typeof recordLlmUsage>[0]): Promise<void> {
  try {
    await recordLlmUsage(row);
  } catch (err) {
    console.warn(
      `[${row.label ?? "llm"}] usage audit write failed:`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * The single entry point every AI feature uses.
 *
 * Resolves the provider preference, runs the call, and descends the ladder rather
 * than failing the user's click when a rung cannot serve. Rung order is
 * builtin -> groq -> selfhosted.
 *
 * Descent is strictly one-directional, and that is a spending guarantee, not a
 * stylistic choice: a lower rung is always free-or-cheaper than the one above, so
 * the ladder can never escalate a click into metered spend the user did not choose.
 *
 * Groq sits above self-hosted because it is a hosted free tier that answers whether
 * or not the user's laptop is on, making it the rung most likely to actually serve
 * the request; the self-hosted stack remains the floor because it is free and works
 * offline when it happens to be running.
 *
 * The Groq rung additionally walks its own model list internally (see
 * `GROQ_MODEL_LADDER`), so a model that rejects `json_schema` costs a few
 * milliseconds inside the rung rather than a descent to the next provider. That
 * detail is deliberately invisible here: to this function Groq is one rung that
 * either serves or does not.
 */
export async function providerJsonCallWithMeta<T>(
  opts: ProviderJsonOptions<T>,
): Promise<ProviderCallResult<T>> {
  const provider = opts.provider ?? (await getAiProvider());

  if (provider === "builtin") {
    try {
      const data = await runRung("builtin", opts.builtinModel ?? DEFAULT_BUILTIN_MODEL, opts.label, () =>
        builtinJsonCall<T>(opts),
      );
      return { data, provider: "builtin", fellBack: false };
    } catch (err) {
      if (err instanceof BuiltinQuotaExhaustedError) {
        if (isGroqConfigured()) {
          console.warn(`[${opts.label}] built-in quota exhausted — falling back to Groq`);
          try {
            const data = await runGroqRung(opts.groqModel, opts);
            return { data, provider: "groq", fellBack: true };
          } catch (groqErr) {
            // Only quota/unreachable justify descending further. A validation
            // failure means Groq answered and the answer was unusable — something
            // a 7B self-hosted model is very unlikely to improve on, so descending
            // would only add tens of seconds before the same error reaches the user.
            if (!(groqErr instanceof GroqQuotaExhaustedError) && !(groqErr instanceof GroqUnavailableError)) {
              throw groqErr;
            }
            console.warn(`[${opts.label}] Groq could not serve — falling back to self-hosted model`);
          }
        }
        const data = await runRung("selfhosted", null, opts.label, () => localJsonCall<T>(opts));
        return { data, provider: "selfhosted", fellBack: true };
      }
      throw err;
    }
  }

  if (provider === "groq") {
    try {
      const data = await runGroqRung(opts.groqModel, opts);
      return { data, provider: "groq", fellBack: false };
    } catch (err) {
      if (err instanceof GroqQuotaExhaustedError || err instanceof GroqUnavailableError) {
        console.warn(`[${opts.label}] Groq could not serve — falling back to self-hosted model`);
        const data = await runRung("selfhosted", null, opts.label, () => localJsonCall<T>(opts));
        return { data, provider: "selfhosted", fellBack: true };
      }
      throw err;
    }
  }

  const data = await runRung("selfhosted", null, opts.label, () => localJsonCall<T>(opts));
  return { data, provider: "selfhosted", fellBack: false };
}

/** Convenience wrapper for callers that do not care which backend answered. */
export async function providerJsonCall<T>(opts: ProviderJsonOptions<T>): Promise<T> {
  const { data } = await providerJsonCallWithMeta<T>(opts);
  return data;
}
