/**
 * A 429 can mean "slow down" or "come back tomorrow", and Groq uses the same
 * status and the same `rate_limit_exceeded` code for both. Only the limit
 * dimension named in the message tells them apart.
 *
 * Both bodies below are copied verbatim from live responses (03 Aug 2026), which
 * is the point: the previous classifier looked for the words
 * quota/credit/insufficient, and Groq's daily-exhaustion message contains none of
 * them, so a multi-hour outage was labelled a transient rate limit.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invokeAI } from "./aiRouter";
// Imported statically, and deliberately WITHOUT `vi.resetModules()`: the router
// mutates throttle state through its own module-level import, so resetting
// modules between tests would hand the assertions a second, untouched copy of
// `aiThrottle` and every `describeState` read would come back empty.
import { __resetThrottle, describeState } from "./aiThrottle";

const TPD_BODY = JSON.stringify({
  error: {
    message:
      "Rate limit reached for model `openai/gpt-oss-120b` in organization `org_x` service tier `on_demand` on tokens per day (TPD): Limit 200000, Used 199325, Requested 32841. Please try again in 3h51m35.712s.",
    type: "tokens",
    code: "rate_limit_exceeded",
  },
});

const RPM_BODY = JSON.stringify({
  error: {
    message:
      "Rate limit reached for model `llama-3.1-8b-instant` in organization `org_x` service tier `on_demand` on requests per minute (RPM): Limit 30, Used 30, Requested 1. Please try again in 2s.",
    type: "requests",
    code: "rate_limit_exceeded",
  },
});

const respond = (status: number, body: string, retryAfter?: string) =>
  new Response(body, {
    status,
    headers: retryAfter ? { "retry-after": retryAfter } : {},
  });

const OK = () =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
      usage: { total_tokens: 5 },
    }),
    { status: 200 }
  );

describe("daily token exhaustion is not a rate limit", () => {
  beforeEach(() => {
    __resetThrottle();
    process.env.GROQ_API_KEY = "gsk-test";
  });

  it("labels a TPD 429 as quota exhaustion, not as rate limiting", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        const model = JSON.parse(String(init?.body ?? "{}")).model;
        return model === "openai/gpt-oss-120b" ? respond(429, TPD_BODY) : OK();
      })
    );

    const result = await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "hi" }],
      routes: [
        { provider: "groq", model: "openai/gpt-oss-120b" },
        { provider: "groq", model: "llama-3.1-8b-instant" },
      ],
    });

    // It must still fail over — this is about the label and the cooldown.
    expect(result.servedBy.model).toBe("llama-3.1-8b-instant");

    const state = describeState("groq:openai/gpt-oss-120b", {});
    expect(state.cooling).toBe(true);
    expect(state.cooldownReason).toMatch(/quota/i);
    expect(state.cooldownReason).not.toMatch(/^rate limited$/i);
  });

  it("parks an exhausted model for hours when no retry-after is sent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        const model = JSON.parse(String(init?.body ?? "{}")).model;
        // No retry-after header: the fallback is what is under test.
        return model === "openai/gpt-oss-120b" ? respond(429, TPD_BODY) : OK();
      })
    );

    await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "hi" }],
      routes: [
        { provider: "groq", model: "openai/gpt-oss-120b" },
        { provider: "groq", model: "llama-3.1-8b-instant" },
      ],
    });

    const state = describeState("groq:openai/gpt-oss-120b", {});
    // The old behaviour parked it for 60s and then re-offered it all day.
    expect(state.cooldownMsRemaining).toBeGreaterThan(10 * 60_000);
  });

  it("still treats a per-minute 429 as a short rate limit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init?: RequestInit) => {
        const model = JSON.parse(String(init?.body ?? "{}")).model;
        return model === "openai/gpt-oss-120b"
          ? respond(429, RPM_BODY, "2")
          : OK();
      })
    );

    await invokeAI({
      task: "extraction",
      messages: [{ role: "user", content: "hi" }],
      routes: [
        { provider: "groq", model: "openai/gpt-oss-120b" },
        { provider: "groq", model: "llama-3.1-8b-instant" },
      ],
    });

    const state = describeState("groq:openai/gpt-oss-120b", {});
    // retry-after is in seconds (measured: header "2" alongside "try again in 2s").
    expect(state.cooldownMsRemaining).toBeLessThanOrEqual(2_000);
    expect(state.cooldownReason).toMatch(/rate limited/i);
  });
});
