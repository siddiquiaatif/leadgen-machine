import { describe, expect, it } from "vitest";
import { adaptRequest } from "./aiRouter";
import {
  DEFAULT_ROUTES,
  getModel,
  getProvider,
  type AiTask,
  type Route,
} from "./aiProviders";

/**
 * Cost safety for web search.
 *
 * Background: OpenRouter's `web` plugin is billed even on `:free` slugs
 * (measured: $0.000 without the plugin, $0.005 with it, same model and prompt).
 * The danger is structural rather than theoretical — a paid search rung sits
 * idle until the free providers are exhausted, then starts spending silently in
 * the middle of a bulk run. These tests pin the two defences: the routing
 * tables must not contain a billing provider on a search task, and the adapter
 * must refuse to attach a billed mechanism without an explicit opt-in.
 */

const searchTasks: AiTask[] = ["research"];

const billsForSearch = (route: Route): boolean =>
  getProvider(route.provider)?.webSearch?.billed === true;

describe("paid web search is opt-in", () => {
  it.each(searchTasks)(
    "no default %s route bills for web search",
    task => {
      const offenders = DEFAULT_ROUTES[task]
        .filter(billsForSearch)
        .map(r => `${r.provider}/${r.model}`);
      expect(offenders).toEqual([]);
    }
  );

  it("keeps the research chain deep enough to survive one provider dying", () => {
    // The reason the paid rung was added in the first place was depth. Removing
    // it must not leave a single point of failure.
    const providers = new Set(DEFAULT_ROUTES.research.map(r => r.provider));
    expect(DEFAULT_ROUTES.research.length).toBeGreaterThanOrEqual(3);
    expect(providers.size).toBeGreaterThanOrEqual(2);
  });

  it("skips a billing provider for a web-search request by default", () => {
    const provider = getProvider("openrouter")!;
    const model = getModel("openrouter", "openai/gpt-oss-20b:free")!;
    expect(provider.webSearch?.billed).toBe(true);

    const adapted = adaptRequest(
      { task: "research", webSearch: true, messages: [] },
      provider,
      model
    );
    // null means "skip this candidate", not "send it without search".
    expect(adapted).toBeNull();
  });

  it("attaches the plugin only when spending is explicitly permitted", () => {
    const provider = getProvider("openrouter")!;
    const model = getModel("openrouter", "openai/gpt-oss-20b:free")!;

    const adapted = adaptRequest(
      {
        task: "research",
        webSearch: true,
        allowPaidWebSearch: true,
        messages: [],
      },
      provider,
      model
    );
    expect(adapted).not.toBeNull();
    expect((adapted as Record<string, unknown>).plugins).toEqual([
      { id: "web", max_results: 3 },
    ]);
  });

  it("still routes to a billing provider for non-search work", () => {
    // The models themselves are genuinely free; only search costs. Excluding
    // OpenRouter entirely would throw away real failover depth.
    const provider = getProvider("openrouter")!;
    const model = getModel("openrouter", "openai/gpt-oss-20b:free")!;

    const adapted = adaptRequest(
      { task: "extraction", messages: [] },
      provider,
      model
    );
    expect(adapted).not.toBeNull();
    expect((adapted as Record<string, unknown>).plugins).toBeUndefined();
    expect(
      DEFAULT_ROUTES.extraction.some(r => r.provider === "openrouter")
    ).toBe(true);
  });

  it("does not gate free search behind the opt-in", () => {
    const provider = getProvider("groq")!;
    const model = getModel("groq", "openai/gpt-oss-120b")!;
    expect(provider.webSearch?.billed).toBe(false);

    const adapted = adaptRequest(
      { task: "research", webSearch: true, messages: [] },
      provider,
      model
    );
    expect(adapted).not.toBeNull();
    expect(adapted!.tools).toEqual([{ type: "browser_search" }]);
  });

  it("never leaves the opt-in flag in the outgoing request body", () => {
    const provider = getProvider("groq")!;
    const model = getModel("groq", "openai/gpt-oss-120b")!;
    const adapted = adaptRequest(
      {
        task: "research",
        webSearch: true,
        allowPaidWebSearch: true,
        messages: [],
      },
      provider,
      model
    )!;
    expect("allowPaidWebSearch" in adapted).toBe(false);
    expect("webSearch" in adapted).toBe(false);
    expect("task" in adapted).toBe(false);
  });
});
