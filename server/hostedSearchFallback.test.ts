/**
 * Tests for the hosted search fallback in `runSearchQueries`.
 *
 * These stub `fetch` rather than mocking `searxngSearch`/`hostedSearch`, because the
 * property under test is *which HTTP requests leave the process, and in what order*.
 * Mocking the two adapters would let a regression that calls the hosted API first —
 * spending metered credit while a free engine is healthy — pass all assertions.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalAiError, getLastSearchEngine, runSearchQueries } from "./selfHostedAi";
import { citeSources } from "./localAiJson";

vi.mock("./db", () => ({
  getSetting: vi.fn().mockResolvedValue(undefined),
}));

const BASE = "https://tunnel.example.dev";

interface Seen {
  url: string;
  host: "searxng" | "tavily" | "other";
}

function classify(url: string): Seen["host"] {
  if (url.includes("tavily.com")) return "tavily";
  if (url.startsWith(BASE)) return "searxng";
  return "other";
}

/** Installs a fetch stub and records every request it receives. */
function captureRequests(handler: (host: Seen["host"], url: string) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    const host = classify(url);
    seen.push({ url, host });
    return handler(host, url);
  });
  return seen;
}

function searxngOk(urls: string[]): Response {
  return new Response(
    JSON.stringify({ results: urls.map(u => ({ title: `t ${u}`, url: u, content: `c ${u}` })) }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function tavilyOk(urls: string[]): Response {
  return new Response(
    JSON.stringify({ results: urls.map(u => ({ title: `hosted ${u}`, url: u, content: `hosted c ${u}` })) }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

const QUERIES = ["zoho corporation", "zoho headquarters"];

beforeEach(() => {
  // Set explicitly rather than inheriting the ambient secret, so the suite behaves
  // the same on a machine that has never had a Tavily key.
  process.env.TAVILY_API_KEY = "test-key";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("runSearchQueries hosted fallback", () => {
  // The important negative: a healthy free engine must never trigger a metered call.
  it("does not touch hosted search when SearXNG answers", async () => {
    const seen = captureRequests(host =>
      host === "searxng" ? searxngOk(["https://a.example"]) : new Response("nope", { status: 500 }),
    );

    const results = await runSearchQueries(BASE, QUERIES);

    expect(results.map(r => r.url)).toEqual(["https://a.example"]);
    expect(seen.filter(s => s.host === "tavily")).toHaveLength(0);
    expect(seen.filter(s => s.host === "searxng")).toHaveLength(2);
  });

  // A partial failure still has grounding, so it must not spend credit either.
  it("does not fall back when only some SearXNG queries fail", async () => {
    let call = 0;
    const seen = captureRequests(host => {
      if (host !== "searxng") return new Response("nope", { status: 500 });
      call++;
      return call === 1 ? new Response("boom", { status: 502 }) : searxngOk(["https://b.example"]);
    });

    const results = await runSearchQueries(BASE, QUERIES);

    expect(results.map(r => r.url)).toEqual(["https://b.example"]);
    expect(seen.filter(s => s.host === "tavily")).toHaveLength(0);
  });

  // The case that motivated the whole change: tunnel off the air.
  it("serves results from hosted search when every SearXNG query fails", async () => {
    const seen = captureRequests(host =>
      host === "searxng"
        ? new Response("tunnel down", { status: 502 })
        : tavilyOk(["https://hosted-1.example", "https://hosted-2.example"]),
    );

    const results = await runSearchQueries(BASE, QUERIES);

    expect(results.map(r => r.url)).toEqual(["https://hosted-1.example", "https://hosted-2.example"]);
    // SearXNG was still tried first, for every query, before any hosted call.
    expect(seen.slice(0, 2).every(s => s.host === "searxng")).toBe(true);
    expect(seen.filter(s => s.host === "tavily")).toHaveLength(2);
  });

  // Deduping must span engines, since two queries can surface the same page.
  it("dedupes hosted results across queries", async () => {
    captureRequests(host =>
      host === "searxng" ? new Response("down", { status: 502 }) : tavilyOk(["https://same.example"]),
    );

    const results = await runSearchQueries(BASE, QUERIES);

    expect(results.map(r => r.url)).toEqual(["https://same.example"]);
  });

  // When both engines are down the user must still get the actionable error — the one
  // that names their tunnel and the URL to curl, not a hosted-provider error.
  it("throws the SearXNG LocalAiError when hosted search also fails", async () => {
    captureRequests(() => new Response("everything is down", { status: 503 }));

    await expect(runSearchQueries(BASE, QUERIES)).rejects.toMatchObject({
      name: "LocalAiError",
      leg: "search",
    });
    await expect(runSearchQueries(BASE, QUERIES)).rejects.toBeInstanceOf(LocalAiError);
  });

  // No key configured is not an error state, it is the previous behaviour.
  it("skips hosted search entirely when no key is configured", async () => {
    delete process.env.TAVILY_API_KEY;
    const seen = captureRequests(() => new Response("down", { status: 502 }));

    await expect(runSearchQueries(BASE, QUERIES)).rejects.toBeInstanceOf(LocalAiError);
    expect(seen.filter(s => s.host === "tavily")).toHaveLength(0);
  });

  // An empty hosted result set is not a recovery; the caller still needs the error.
  it("throws when hosted search returns no usable results", async () => {
    captureRequests(host =>
      host === "searxng" ? new Response("down", { status: 502 }) : tavilyOk([]),
    );

    await expect(runSearchQueries(BASE, QUERIES)).rejects.toBeInstanceOf(LocalAiError);
  });

  // A blank query list is a caller bug, not an outage — it must not spend credit.
  it("returns nothing and calls no engine for an empty query set", async () => {
    const seen = captureRequests(() => new Response("unused", { status: 200 }));

    const results = await runSearchQueries(BASE, ["", "   "]);

    expect(results).toEqual([]);
    expect(seen).toHaveLength(0);
  });
});

/**
 * The citation line is the only place the user learns where an answer came from, so a
 * wrong engine name there is a false provenance claim, not a cosmetic bug. The first
 * verified end-to-end run said "via self-hosted search" while Tavily had served every
 * snippet; these tests exist so that cannot come back.
 */
describe("citeSources engine provenance", () => {
  const chosen = [{ title: "Zoho", url: "https://zoho.com", content: "c" }];

  it("names hosted search when the hosted rung served the results", async () => {
    captureRequests(host =>
      host === "searxng" ? new Response("down", { status: 502 }) : tavilyOk(["https://hosted.example"]),
    );

    const results = await runSearchQueries(BASE, QUERIES);

    expect(getLastSearchEngine()).toBe("hosted");
    expect(citeSources(results, results)).toContain("via hosted web search");
    expect(citeSources(results, results)).not.toContain("self-hosted");
  });

  it("names self-hosted search when SearXNG served the results", async () => {
    captureRequests(host =>
      host === "searxng" ? searxngOk(["https://a.example"]) : new Response("nope", { status: 500 }),
    );

    const results = await runSearchQueries(BASE, QUERIES);

    expect(getLastSearchEngine()).toBe("searxng");
    expect(citeSources(results, results)).toContain("via self-hosted search");
  });

  // The marker is module-level state, so the risk it introduces is staleness: a
  // hosted fallback on one request mislabelling the next one.
  it("resets the engine marker on the next successful SearXNG call", async () => {
    captureRequests(host =>
      host === "searxng" ? new Response("down", { status: 502 }) : tavilyOk(["https://hosted.example"]),
    );
    await runSearchQueries(BASE, QUERIES);
    expect(getLastSearchEngine()).toBe("hosted");

    vi.unstubAllGlobals();
    captureRequests(host =>
      host === "searxng" ? searxngOk(["https://a.example"]) : new Response("nope", { status: 500 }),
    );
    await runSearchQueries(BASE, QUERIES);

    expect(getLastSearchEngine()).toBe("searxng");
  });

  // An explicit argument must win, so a caller holding provenance from an earlier
  // search is not silently relabelled by a later unrelated one.
  it("honours an explicitly passed engine over the recorded one", () => {
    expect(citeSources(chosen, chosen, "hosted")).toContain("via hosted web search");
    expect(citeSources(chosen, chosen, "searxng")).toContain("via self-hosted search");
  });
});
