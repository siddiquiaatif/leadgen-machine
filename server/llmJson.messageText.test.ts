import { describe, expect, it } from "vitest";
import { messageText } from "./llmJson";

/**
 * Regression cover for a silent-failure bug: OpenRouter's free reasoning slugs
 * can return `content: null` with the actual answer in `reasoning`. Reading
 * only `content` scored those responses as empty, and the research layer
 * reported "no research data available" — blaming the search step for what was
 * really a response-parsing gap.
 */
describe("messageText", () => {
  it("prefers content when the model fills it normally", () => {
    expect(messageText({ content: "hello", reasoning: "ignored" })).toBe("hello");
  });

  it("falls back to reasoning when content is null", () => {
    expect(messageText({ content: null, reasoning: "the answer" })).toBe("the answer");
  });

  it("falls back to reasoning when content is only whitespace", () => {
    expect(messageText({ content: "   \n ", reasoning: "the answer" })).toBe("the answer");
  });

  it("joins reasoning_details parts, preferring them over the plain field", () => {
    const message = {
      content: null,
      reasoning: "short form",
      reasoning_details: [{ text: "part one " }, { text: "part two" }],
    };
    expect(messageText(message)).toBe("part one part two");
  });

  it("reads the camelCase reasoningDetails spelling too", () => {
    const message = { content: null, reasoningDetails: [{ text: "detailed" }] };
    expect(messageText(message)).toBe("detailed");
  });

  it("flattens array-style content parts", () => {
    expect(messageText({ content: [{ text: "a" }, { text: "b" }] })).toBe("ab");
  });

  it("returns empty string for genuinely empty or malformed messages", () => {
    expect(messageText({ content: null })).toBe("");
    expect(messageText({ content: null, reasoning_details: [] })).toBe("");
    expect(messageText(undefined)).toBe("");
    expect(messageText(null)).toBe("");
    expect(messageText("not an object")).toBe("");
  });
});
