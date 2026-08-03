/**
 * Shared helpers for JSON-schema LLM calls.
 *
 * Two failure modes were hitting the structured-extraction paths in production:
 *
 * 1. The proxy's default completion budget (~4k tokens) is small relative to
 *    what a rich research prompt produces. When the model runs out of budget
 *    it stops mid-token with `finish_reason: "length"`, so the emitted text is
 *    valid-looking JSON that simply never closes its brackets, and JSON.parse
 *    throws. `JSON_MAX_TOKENS` raises the ceiling so this stops happening.
 * 2. Even with a generous budget, a single very long list can still be cut
 *    off. `parseLLMJson` repairs that shape of damage — trailing partial
 *    object/string, unclosed brackets — instead of throwing away an otherwise
 *    good extraction.
 */

/** Generous completion budget for structured extraction calls. */
export const JSON_MAX_TOKENS = 32768;

/** Flattens the proxy's string-or-parts message content into plain text. */
export function textContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw
      .map(p =>
        typeof p === "string"
          ? p
          : p && typeof p === "object" && "text" in p
            ? String((p as { text: unknown }).text ?? "")
            : "",
      )
      .join("");
  }
  return "";
}

/**
 * Reads the text of a whole assistant message, not just its `content`.
 *
 * Reasoning models (OpenRouter's gpt-oss free slugs, among others) can return
 * `content: null` and put the answer in `reasoning` — usually when the
 * completion budget runs out during the thinking phase. Reading only `content`
 * scores those responses as empty, which upstream reports as "no research data
 * available" and blames the wrong thing. Preferring `content` and falling back
 * to the reasoning fields keeps a partial answer usable while still returning
 * "" for a genuinely empty message.
 */
export function messageText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const m = message as Record<string, unknown>;
  const primary = textContent(m.content).trim();
  if (primary) return primary;
  const reasoningDetails = m.reasoning_details ?? m.reasoningDetails;
  if (Array.isArray(reasoningDetails)) {
    const joined = reasoningDetails
      .map(d =>
        d && typeof d === "object" && "text" in d
          ? String((d as { text: unknown }).text ?? "")
          : ""
      )
      .join("")
      .trim();
    if (joined) return joined;
  }
  return textContent(m.reasoning).trim();
}

/** Strips markdown fences and any prose surrounding the JSON body. */
function stripToJson(text: string): string {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.search(/[{[]/);
  if (start > 0) t = t.slice(start);
  return t.trim();
}

/**
 * Closes a JSON document that was truncated mid-stream.
 *
 * Walks the text tracking string/escape state and the bracket stack, drops the
 * incomplete tail (a partial string, or a partial object/array element), then
 * appends the closing brackets that are still open.
 */
function repairTruncatedJson(text: string): string | null {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  // Last index that is a safe truncation point: end of a completed
  // value/element inside the currently open container.
  let safeCut = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "{" || ch === "[") { stack.push(ch); continue; }
    if (ch === "}" || ch === "]") {
      stack.pop();
      safeCut = i;
      continue;
    }
    if (ch === ",") {
      // A comma is only a safe cut when it separates elements of an array
      // (a completed element), not fields of an object that may still be
      // missing required keys.
      if (stack[stack.length - 1] === "[") safeCut = i - 1;
      continue;
    }
  }

  if (stack.length === 0) return null; // not a truncation problem

  if (safeCut < 0) return null;
  let body = text.slice(0, safeCut + 1);

  // Recompute the open stack for the trimmed body.
  const open: string[] = [];
  inString = false;
  escaped = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === "{" || ch === "[") open.push(ch);
    else if (ch === "}" || ch === "]") open.pop();
  }
  if (inString) return null;

  body = body.replace(/,\s*$/, "");
  while (open.length > 0) {
    body += open.pop() === "{" ? "}" : "]";
  }
  return body;
}

export type ParsedLLMJson<T> = { data: T; repaired: boolean };

/**
 * Parses a JSON-schema LLM response, salvaging truncated output when possible.
 * Returns null when the text cannot be recovered at all.
 */
export function parseLLMJson<T>(raw: unknown): ParsedLLMJson<T> | null {
  const text = stripToJson(textContent(raw));
  if (!text) return null;
  try {
    return { data: JSON.parse(text) as T, repaired: false };
  } catch {
    // fall through to repair
  }
  const repaired = repairTruncatedJson(text);
  if (!repaired) return null;
  try {
    return { data: JSON.parse(repaired) as T, repaired: true };
  } catch {
    return null;
  }
}
