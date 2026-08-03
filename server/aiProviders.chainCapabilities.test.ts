/**
 * Guards a bug class rather than a single bug.
 *
 * `llama-3.3-70b-versatile` led the `extraction` chain while being incapable of
 * strict schema, so the router skipped it on every extraction call. Nothing
 * failed loudly — the chain just silently started one rung later, and the model
 * chosen for its faithfulness never ran the work it was placed there to do. The
 * mismatch was only visible after a live run printed every rung's skip reason.
 *
 * These tests make that shape of mistake fail here instead.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROUTES,
  TASK_CAPABILITIES,
  getProvider,
  type AiTask,
} from "./aiProviders";

const modelSpec = (providerId: string, modelId: string) => {
  const provider = getProvider(providerId as never);
  return provider?.models.find(m => m.id === modelId);
};

describe("task chains only list rungs capable of the task", () => {
  it("every route in every chain resolves to a registered provider and model", () => {
    // A typo'd slug degrades identically to an incapable one: skipped forever,
    // silently. Worth pinning alongside the capability check.
    const unresolved: string[] = [];
    for (const [task, routes] of Object.entries(DEFAULT_ROUTES)) {
      for (const route of routes) {
        if (!modelSpec(route.provider, route.model)) {
          unresolved.push(`${task} → ${route.provider}/${route.model}`);
        }
      }
    }
    expect(unresolved).toEqual([]);
  });

  it.each(Object.keys(TASK_CAPABILITIES) as AiTask[])(
    "%s chain contains no rung missing a required capability",
    task => {
      const required = TASK_CAPABILITIES[task] ?? [];
      const offenders: string[] = [];

      for (const route of DEFAULT_ROUTES[task]) {
        const spec = modelSpec(route.provider, route.model);
        if (!spec) continue; // covered by the resolution test above
        for (const capability of required) {
          if (spec.capabilities[capability] !== true) {
            offenders.push(
              `${route.provider}/${route.model} lacks ${String(capability)}`
            );
          }
        }
      }

      expect(offenders).toEqual([]);
    }
  );

  it("extraction requires strict schema, and its chain still has real depth", () => {
    // Removing the incapable rung must not leave the chain one-deep — the whole
    // point of failover is that Groq's daily exhaustion is survivable.
    expect(TASK_CAPABILITIES.extraction).toContain("strictSchema");
    expect(DEFAULT_ROUTES.extraction.length).toBeGreaterThanOrEqual(3);

    // And it must not be single-provider, or one dead account ends extraction.
    const providers = new Set(DEFAULT_ROUTES.extraction.map(r => r.provider));
    expect(providers.size).toBeGreaterThanOrEqual(2);
  });

  it("the schema-incapable Llama model is absent from extraction but kept elsewhere", () => {
    const inExtraction = DEFAULT_ROUTES.extraction.some(
      r => r.model === "llama-3.3-70b-versatile"
    );
    expect(inExtraction).toBe(false);

    // It is still registered: its low hallucination rate is useful for
    // schema-free work, so this is a routing decision, not a deletion.
    expect(modelSpec("groq", "llama-3.3-70b-versatile")).toBeDefined();
  });

  it("records that Groq rejects json_schema on the Llama models", () => {
    // Pins the measured provider fact the routing change rests on. If a future
    // Groq release adds support and someone flips these flags, this test fails
    // and forces a re-measurement rather than a silent assumption.
    expect(
      modelSpec("groq", "llama-3.3-70b-versatile")?.capabilities.strictSchema
    ).toBe(false);
    expect(
      modelSpec("groq", "llama-3.1-8b-instant")?.capabilities.strictSchema
    ).toBe(false);
    expect(
      modelSpec("groq", "openai/gpt-oss-120b")?.capabilities.strictSchema
    ).toBe(true);
  });
});
