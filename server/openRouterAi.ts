/**
 * OpenRouter fallback rung.
 *
 * Used when Groq is unavailable or quota-exhausted. OpenRouter's `openrouter/free`
 * alias auto-selects the best available free model, giving the app a reliable
 * hosted fallback that works without any user-side infrastructure.
 *
 * Uses `json_object` format (not `json_schema`) because free-tier models on
 * OpenRouter do not universally support strict schema enforcement. The contract
 * is enforced by the caller's `validate()` function instead, exactly as the old
 * self-hosted path did.
 */

import { JSON_CONTRACT, type LocalJsonOptions } from "./localAiJson";
import { parseLocalAiJson } from "./selfHostedAi";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
/** Free-tier alias: OpenRouter picks the best available free model automatically. */
const OPENROUTER_FREE_MODEL = "openrouter/free";

export class OpenRouterUnavailableError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "OpenRouterUnavailableError";
  }
}

export class OpenRouterEmptyAnswerError extends Error {
  constructor(detail: string) {
    super(`OpenRouter returned no usable answer. ${detail}`);
    this.name = "OpenRouterEmptyAnswerError";
  }
}

export function isOpenRouterConfigured(): boolean {
  return (process.env.OPENROUTER_API_KEY ?? "").trim().length > 0;
}

/**
 * One JSON-returning call via OpenRouter.
 *
 * Retries once on an empty/invalid reply (same policy as the Groq rung).
 * Throws `OpenRouterUnavailableError` on network/HTTP failures and
 * `OpenRouterEmptyAnswerError` when both attempts produce no usable JSON.
 */
export async function openRouterJsonCall<T>(
  opts: LocalJsonOptions<T>,
  timeoutMs = 120_000,
): Promise<T> {
  const key = (process.env.OPENROUTER_API_KEY ?? "").trim();
  if (!key) throw new OpenRouterUnavailableError(`${opts.label}: OPENROUTER_API_KEY is not set`);

  const system = `${opts.system}\n\n${JSON_CONTRACT}`;
  let lastRaw = "";

  // Up to 2 JSON-validation retries; 429 rate-limit responses get their own
  // exponential-backoff retries (10s → 20s → 40s) before the attempt advances.
  const MAX_RATE_LIMIT_RETRIES = 3;
  let rateLimitRetries = 0;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://leadg.manus.space",
          "X-Title": "LeadLine",
        },
        body: JSON.stringify({
          model: OPENROUTER_FREE_MODEL,
          messages: [
            { role: "system", content: system },
            { role: "user", content: opts.user },
          ],
          max_tokens: opts.maxTokens ?? 4000,
          temperature: 0.2,
          response_format: { type: "json_object" },
        }),
        signal: controller.signal,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new OpenRouterUnavailableError(`${opts.label}: OpenRouter request failed — ${detail}`);
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    if (res.status !== 200) {
      if (res.status === 429 || /rate.?limit|quota/i.test(text)) {
        if (rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
          // Honour Retry-After header if provided, otherwise exponential backoff.
          const retryAfterHeader = res.headers.get("Retry-After");
          const retryAfterSecs = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
          const backoffMs = Number.isFinite(retryAfterSecs) && retryAfterSecs > 0
            ? retryAfterSecs * 1000
            : Math.min(10_000 * Math.pow(2, rateLimitRetries), 60_000);
          rateLimitRetries++;
          console.warn(
            `[${opts.label}] OpenRouter rate-limited (429) — waiting ${Math.round(backoffMs / 1000)}s before retry ${rateLimitRetries}/${MAX_RATE_LIMIT_RETRIES}`,
          );
          await new Promise<void>(resolve => setTimeout(resolve, backoffMs));
          // Redo this attempt without advancing the JSON-validation counter.
          attempt--;
          continue;
        }
        throw new OpenRouterUnavailableError(
          `${opts.label}: OpenRouter rate-limited (${res.status}) after ${rateLimitRetries} retries`,
        );
      }
      throw new OpenRouterUnavailableError(`${opts.label}: OpenRouter returned ${res.status} — ${text.slice(0, 300)}`);
    }

    let content = "";
    try {
      const parsed = JSON.parse(text) as {
        choices?: { message?: { content?: string } }[];
      };
      content = parsed.choices?.[0]?.message?.content ?? "";
    } catch {
      throw new OpenRouterUnavailableError(`${opts.label}: OpenRouter returned unparseable envelope`);
    }

    lastRaw = content;
    const parsed = parseLocalAiJson<unknown>(content);
    if (parsed !== null) {
      const validated = opts.validate(parsed);
      if (validated !== null) return validated;
    }

    if (attempt === 0) {
      console.warn(
        `[${opts.label}] OpenRouter reply failed JSON validation (${content.length} chars) — retrying once`,
      );
    }
  }

  throw new OpenRouterEmptyAnswerError(
    `${opts.label}: no usable JSON after repair retry (last reply ${lastRaw.length} chars)`,
  );
}

/**
 * Plain text (non-JSON) call via OpenRouter.
 * Used for free-text generation like meeting request messages.
 */
export async function openRouterTextCall(
  system: string,
  user: string,
  label: string,
  maxTokens = 1200,
  timeoutMs = 60_000,
): Promise<string> {
  const key = (process.env.OPENROUTER_API_KEY ?? "").trim();
  if (!key) throw new OpenRouterUnavailableError(`${label}: OPENROUTER_API_KEY is not set`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://leadg.manus.space",
        "X-Title": "LeadLine",
      },
      body: JSON.stringify({
        model: OPENROUTER_FREE_MODEL,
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
    throw new OpenRouterUnavailableError(`${label}: OpenRouter request failed — ${detail}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (res.status !== 200) {
    throw new OpenRouterUnavailableError(`${label}: OpenRouter returned ${res.status} — ${text.slice(0, 300)}`);
  }

  try {
    const parsed = JSON.parse(text) as {
      choices?: { message?: { content?: string } }[];
    };
    return parsed.choices?.[0]?.message?.content ?? "";
  } catch {
    throw new OpenRouterUnavailableError(`${label}: OpenRouter returned unparseable envelope`);
  }
}
