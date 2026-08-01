import { describe, it, expect } from "vitest";
import { JSON_MAX_TOKENS, parseLLMJson, textContent } from "./llmJson";

describe("textContent", () => {
  it("passes strings through", () => {
    expect(textContent("hello")).toBe("hello");
  });

  it("joins content parts", () => {
    expect(textContent([{ type: "text", text: "a" }, { type: "text", text: "b" }])).toBe("ab");
  });

  it("returns empty string for unsupported shapes", () => {
    expect(textContent(null)).toBe("");
    expect(textContent({ foo: 1 })).toBe("");
  });
});

describe("parseLLMJson", () => {
  it("parses clean JSON without marking it repaired", () => {
    const r = parseLLMJson<{ a: number }>('{"a":1}');
    expect(r).not.toBeNull();
    expect(r!.data.a).toBe(1);
    expect(r!.repaired).toBe(false);
  });

  it("strips markdown fences", () => {
    const r = parseLLMJson<{ a: number }>('```json\n{"a":2}\n```');
    expect(r!.data.a).toBe(2);
  });

  it("ignores prose before the JSON body", () => {
    const r = parseLLMJson<{ a: number }>('Here you go:\n{"a":3}');
    expect(r!.data.a).toBe(3);
  });

  it("recovers a response truncated mid-object inside an array", () => {
    // This is the exact shape the proxy emits with finish_reason "length".
    const truncated = `{
      "companyDomain": "acme.co.in",
      "people": [
        { "name": "A One", "title": "Founder", "role": "both" },
        { "name": "B Two", "title": "Direct`;
    const r = parseLLMJson<{ companyDomain: string; people: { name: string }[] }>(truncated);
    expect(r).not.toBeNull();
    expect(r!.repaired).toBe(true);
    expect(r!.data.companyDomain).toBe("acme.co.in");
    expect(r!.data.people).toHaveLength(1);
    expect(r!.data.people[0].name).toBe("A One");
  });

  it("recovers a response truncated mid-string value", () => {
    const truncated = `{"summary": "Founded in 1974 by the Virani family, the company`;
    const r = parseLLMJson<{ summary?: string }>(truncated);
    // Nothing complete to keep, but it must not throw and must not invent data.
    expect(r === null || r.data.summary === undefined).toBe(true);
  });

  it("keeps completed array items when the tail is cut after a comma", () => {
    const truncated = `{"items": [{"value": "a@b.com"}, {"value": "c@d.com"}, `;
    const r = parseLLMJson<{ items: { value: string }[] }>(truncated);
    expect(r).not.toBeNull();
    expect(r!.data.items.map(i => i.value)).toEqual(["a@b.com", "c@d.com"]);
  });

  it("handles escaped quotes and braces inside strings", () => {
    const r = parseLLMJson<{ note: string }>('{"note": "he said \\"hi {x}\\" loudly"}');
    expect(r!.data.note).toBe('he said "hi {x}" loudly');
  });

  it("returns null for content that is not JSON at all", () => {
    expect(parseLLMJson("I could not find anything.")).toBeNull();
    expect(parseLLMJson("")).toBeNull();
  });

  it("uses a completion budget well above the proxy default", () => {
    // The default (~4k) is what truncated the verified-extraction response.
    expect(JSON_MAX_TOKENS).toBeGreaterThanOrEqual(16384);
  });
});
