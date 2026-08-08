import { describe, it, expect } from "vitest";

import { GEMINI_MODEL_LADDER } from "./geminiAi";

/**
 * Live credential check for GEMINI_API_KEY.
 *
 * Deliberately probes the OpenAI-compatible surface rather than Google's native
 * one, because that is the surface the client will actually use — a key that
 * works on `/v1beta/models` but not on `/v1beta/openai/chat/completions` would
 * pass a native-endpoint test and still fail in production.
 *
 * Skips rather than fails when the key is absent so the suite stays green in
 * environments that legitimately have no Gemini credential.
 *
 * The model under test is read from `GEMINI_MODEL_LADDER` rather than hard-coded.
 * The first version pinned `gemini-2.5-flash`, and when Google retired that model
 * for new projects the test failed with a 404 — reporting a *credential* problem for
 * what was actually a *model availability* problem, i.e. the opposite of what this
 * file exists to distinguish. Reading the ladder means this probe always tests what
 * production would really call.
 */

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";
const key = process.env.GEMINI_API_KEY;
const MODEL = GEMINI_MODEL_LADDER[0];

/**
 * A 429 is not a credential failure and must not be reported as one.
 *
 * Measured 08 Aug 2026: the supplied key lists models with 200 but every
 * generation call returns 429 "prepayment credits are depleted" — the project is
 * on prepaid billing with a zero balance, not on the free tier. Treating that as
 * an invalid key would send the user to regenerate a key that is already fine.
 * Equally, treating it as success would be dishonest, so these tests assert
 * "authenticated" separately from "can serve traffic".
 */
function isCapacityRefusal(status: number, body: string): boolean {
  if (status !== 429) return false;
  return /RESOURCE_EXHAUSTED|credits are depleted|quota/i.test(body);
}

/**
 * A 404 "no longer available" is a model retirement, not a bad key.
 *
 * Measured 09 Aug 2026 on a valid free-tier key: `gemini-2.5-flash` returns this while
 * the same key serves `gemini-3.5-flash` fine. Failing the suite here would send the
 * user to replace a working credential; the correct response is to update
 * GEMINI_MODEL_LADDER, so the message says exactly that.
 */
function isModelRetired(status: number, body: string): boolean {
  return status === 404 && /no longer available|NOT_FOUND/i.test(body);
}

describe.skipIf(!key)("GEMINI_API_KEY is valid against the OpenAI-compatible endpoint", () => {
  it("lists models, proving the credential is accepted", async () => {
    const res = await fetch(`${GEMINI_BASE}/models`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    const body = await res.text();
    // Surface the body on failure: "invalid key" and "API not enabled for this
    // project" both arrive as 400s and need entirely different remedies.
    expect(res.ok, `models list failed ${res.status}: ${body.slice(0, 400)}`).toBe(true);
    expect(body).toContain("gemini");
  }, 30_000);

  it(`completes a minimal chat request on ${MODEL}`, async () => {
    const res = await fetch(`${GEMINI_BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
        max_tokens: 16,
      }),
    });
    const body = await res.text();
    if (isCapacityRefusal(res.status, body)) {
      // Authenticated but out of capacity. Record it plainly rather than failing
      // the suite over a billing state the code cannot fix.
      console.warn(
        "[gemini] key authenticates but cannot serve: " + body.replace(/\s+/g, " ").slice(0, 200),
      );
      expect(res.status).toBe(429);
      return;
    }
    expect(
      isModelRetired(res.status, body),
      `${MODEL} has been retired by Google — update GEMINI_MODEL_LADDER in server/geminiAi.ts. Body: ${body.slice(0, 300)}`,
    ).toBe(false);
    expect(res.ok, `chat failed ${res.status}: ${body.slice(0, 400)}`).toBe(true);
    const json = JSON.parse(body) as { choices?: { message?: { content?: string } }[] };
    expect(json.choices?.[0]?.message?.content ?? "").toBeTruthy();
  }, 60_000);

  it("honours a JSON schema, which is why Gemini can hold the top rung", async () => {
    // The ladder ranks rungs partly on shape enforcement. If Gemini could not do
    // this, it would belong below Groq rather than above it — so this is a
    // placement assumption, not a nice-to-have.
    const res = await fetch(`${GEMINI_BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "user", content: "The company is Acme Ltd in Mumbai." }],
        max_tokens: 200,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "company",
            schema: {
              type: "object",
              properties: { name: { type: "string" }, city: { type: "string" } },
              required: ["name", "city"],
              additionalProperties: false,
            },
          },
        },
      }),
    });
    const body = await res.text();
    if (isCapacityRefusal(res.status, body)) {
      console.warn("[gemini] schema probe skipped: project out of capacity");
      expect(res.status).toBe(429);
      return;
    }
    expect(
      isModelRetired(res.status, body),
      `${MODEL} has been retired by Google — update GEMINI_MODEL_LADDER in server/geminiAi.ts.`,
    ).toBe(false);
    expect(res.ok, `schema call failed ${res.status}: ${body.slice(0, 400)}`).toBe(true);
    const json = JSON.parse(body) as { choices?: { message?: { content?: string } }[] };
    const parsed = JSON.parse(json.choices?.[0]?.message?.content ?? "{}") as Record<string, unknown>;
    expect(parsed).toHaveProperty("name");
    expect(parsed).toHaveProperty("city");
  }, 60_000);
});
