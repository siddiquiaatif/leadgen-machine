/**
 * The AI Providers page must be able to show that a route's web search costs
 * money BEFORE an operator selects it.
 *
 * This is not cosmetic. The bug that motivated it was invisible in the UI: the
 * OpenRouter research rung looked like the safest option on the page (free
 * models, no card, key present) while its `web` plugin billed ~$0.005 per call
 * against a zero balance. Search billing lives on the provider's search
 * mechanism, not on the model's price, so no combination of the fields the page
 * already had could express it — hence a dedicated `search` field, pinned here.
 */

import { describe, expect, it } from "vitest";
import { providerHealth } from "./aiRouter";
import { PROVIDERS, getProvider } from "./aiProviders";

describe("providerHealth exposes web-search billing", () => {
  it("reports a search descriptor for every search-capable provider", () => {
    for (const health of providerHealth()) {
      const spec = getProvider(health.id)!;
      if (spec.webSearch) {
        expect(health.search, `${health.id} should describe its search`).not.toBeNull();
        expect(health.search!.billed).toBe(spec.webSearch.billed === true);
      } else {
        expect(health.search, `${health.id} cannot search`).toBeNull();
      }
    }
  });

  it("marks OpenRouter's search as billed and carries the observed price", () => {
    const openrouter = providerHealth().find(p => p.id === "openrouter")!;
    expect(openrouter.search?.billed).toBe(true);
    // Measured 2026-08-03 with a controlled pair: plugin off $0.000, on $0.005.
    expect(openrouter.search?.approxCostUsd).toBeGreaterThan(0);
  });

  it("does not mark free provider-side search as billed", () => {
    const groq = providerHealth().find(p => p.id === "groq")!;
    expect(groq.search).not.toBeNull();
    expect(groq.search?.billed).toBe(false);
  });

  it("keeps billing independent of whether the provider needs a card", () => {
    // The whole trap was that these two are unrelated. If a future registry edit
    // makes them correlate perfectly, the distinction has probably been lost.
    const billedButCardless = PROVIDERS.filter(
      p => p.webSearch?.billed === true && p.freeWithoutCard
    );
    expect(billedButCardless.map(p => p.id)).toContain("openrouter");
  });
});
