import { describe, expect, it } from "vitest";

import {
  AI_TASKS,
  mergeWithDefaults,
  parseRoutePreferences,
  resolvePreferredRoutes,
  selectableRoutes,
} from "./aiRoutePreferences";
import { DEFAULT_ROUTES, getModel } from "./aiProviders";

describe("route preference parsing", () => {
  it("treats missing or unparseable settings as no preference", () => {
    expect(parseRoutePreferences(null)).toEqual({});
    expect(parseRoutePreferences("")).toEqual({});
    expect(parseRoutePreferences("not json")).toEqual({});
    expect(parseRoutePreferences("[1,2,3]")).toEqual({});
  });

  it("drops routes naming a model that is not in the registry", () => {
    // A preference saved before a model was retired must not survive, otherwise
    // every request would burn its first attempt on an unknown model.
    const raw = JSON.stringify({
      extraction: [
        { provider: "groq", model: "openai/gpt-oss-120b" },
        { provider: "groq", model: "retired-model" },
      ],
    });
    expect(parseRoutePreferences(raw).extraction).toEqual([
      { provider: "groq", model: "openai/gpt-oss-120b" },
    ]);
  });

  it("ignores malformed entries and tasks it does not recognise", () => {
    const raw = JSON.stringify({
      extraction: [{ provider: "groq" }, null, "x"],
      nonsense: [{ provider: "groq", model: "openai/gpt-oss-120b" }],
    });
    expect(parseRoutePreferences(raw)).toEqual({});
  });

  it("removes duplicate routes while preserving the operator's order", () => {
    const raw = JSON.stringify({
      scoring: [
        { provider: "groq", model: "openai/gpt-oss-20b" },
        { provider: "groq", model: "openai/gpt-oss-120b" },
        { provider: "groq", model: "openai/gpt-oss-20b" },
      ],
    });
    expect(parseRoutePreferences(raw).scoring).toEqual([
      { provider: "groq", model: "openai/gpt-oss-20b" },
      { provider: "groq", model: "openai/gpt-oss-120b" },
    ]);
  });
});

describe("merging preferences with defaults", () => {
  it("puts the operator's choice first", () => {
    const merged = mergeWithDefaults("scoring", [
      { provider: "groq", model: "openai/gpt-oss-20b" },
    ]);
    expect(merged[0]).toEqual({ provider: "groq", model: "openai/gpt-oss-20b" });
  });

  it("keeps the default chain behind the choice as failover depth", () => {
    // Choosing a free model must not delete the safety net that keeps the
    // pipeline working once that free quota is spent.
    const merged = mergeWithDefaults("scoring", [
      { provider: "groq", model: "openai/gpt-oss-20b" },
    ]);
    for (const fallback of DEFAULT_ROUTES.scoring) {
      expect(merged).toContainEqual(fallback);
    }
    expect(merged.length).toBeGreaterThan(1);
  });

  it("does not duplicate a default that the operator also chose", () => {
    const preferred = DEFAULT_ROUTES.scoring[1];
    const merged = mergeWithDefaults("scoring", [preferred]);
    const occurrences = merged.filter(
      r => r.provider === preferred.provider && r.model === preferred.model
    );
    expect(occurrences).toHaveLength(1);
    expect(merged[0]).toEqual(preferred);
  });

  it("falls back to the plain defaults when a task has no preference", () => {
    expect(mergeWithDefaults("research", undefined)).toEqual(DEFAULT_ROUTES.research);
  });

  it("resolves a complete chain for every task", () => {
    const resolved = resolvePreferredRoutes({});
    for (const task of AI_TASKS) {
      expect(resolved[task]).toEqual(DEFAULT_ROUTES[task]);
    }
  });
});

describe("selectable routes for the settings UI", () => {
  it("offers only routes that exist in the registry", () => {
    const options = selectableRoutes();
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      expect(getModel(option.route.provider, option.route.model)).toBeDefined();
      expect(option.label).toContain("—");
    }
  });
});
