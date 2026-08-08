/**
 * Regression tests for Gemini model retirement.
 *
 * These exist because of a real, measured failure: the rung shipped pinned to
 * `gemini-2.5-flash` / `gemini-2.5-flash-lite`, and on a live free-tier key BOTH
 * return 404 "This model is no longer available to new users." The rung was therefore
 * dead weight, and worse, a 404 was classified as neither quota nor outage — so it
 * failed the user's click instead of descending to Groq.
 *
 * The important lesson pinned here: **the models list endpoint is not an availability
 * signal.** `GET /v1beta/models` returns gemini-2.5-flash with full metadata and
 * `generateContent` listed among its supported methods, and it then 404s on use. Do
 * not "fix" model selection by reading that list; availability can only be measured
 * by attempting a generation.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import {
  GEMINI_MODEL_LADDER,
  geminiJsonCall,
  geminiTextCall,
  isGeminiModelRetired,
  GeminiUnavailableError,
} from "./geminiAi";

/** Verbatim shape of Google's retirement response, copied from a live 404. */
const RETIRED_BODY = JSON.stringify({
  error: {
    code: 404,
    message:
      "This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use a newer model for the latest features and improvements.",
    status: "NOT_FOUND",
  },
});

function okBody(payload: unknown) {
  return JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] });
}

const originalKey = process.env.GEMINI_API_KEY;

beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-key";
});

afterEach(() => {
  if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalKey;
  vi.restoreAllMocks();
});

describe("isGeminiModelRetired", () => {
  it("recognises the live retirement 404", () => {
    expect(isGeminiModelRetired(404, RETIRED_BODY)).toBe(true);
  });

  it("does not claim retirement for a quota 429", () => {
    // A 429 must stay a quota refusal: it is temporary and the model still exists,
    // so advancing to a sibling model would waste the rung's remaining budget.
    expect(
      isGeminiModelRetired(429, '{"error":{"message":"You exceeded your current quota"}}'),
    ).toBe(false);
  });

  it("does not claim retirement for a 400 schema rejection", () => {
    expect(isGeminiModelRetired(400, "response_format json_schema not supported")).toBe(false);
  });

  it("does not claim retirement for a 500", () => {
    expect(isGeminiModelRetired(500, "internal error")).toBe(false);
  });
});

describe("GEMINI_MODEL_LADDER", () => {
  it("contains no model Google has retired for new users", () => {
    // Measured live: every 2.0 and 2.5 model refuses on a fresh free-tier project.
    for (const model of GEMINI_MODEL_LADDER) {
      expect(model).not.toMatch(/^gemini-2\./);
    }
  });

  it("does not use a -preview model as the primary", () => {
    // Previews are withdrawn without notice, which is the failure this list fixes.
    expect(GEMINI_MODEL_LADDER[0]).not.toMatch(/preview/);
  });

  it("offers more than one model so a single retirement cannot kill the rung", () => {
    expect(GEMINI_MODEL_LADDER.length).toBeGreaterThan(1);
  });
});

describe("geminiJsonCall model retirement handling", () => {
  it("advances to the next model when the first is retired, rather than failing", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const model = JSON.parse(String(init.body)).model as string;
        calls.push(model);
        if (model === GEMINI_MODEL_LADDER[0]) {
          return new Response(RETIRED_BODY, { status: 404 });
        }
        return new Response(okBody({ ok: true }), { status: 200 });
      }),
    );

    const value = await geminiJsonCall<{ ok: boolean }>({
      label: "test",
      system: "s",
      user: "u",
      validate: v => (v as { ok?: boolean })?.ok === true ? { ok: true } : null,
    });

    expect(value).toEqual({ ok: true });
    expect(calls[0]).toBe(GEMINI_MODEL_LADDER[0]);
    expect(calls[1]).toBe(GEMINI_MODEL_LADDER[1]);
  });

  it("descends the outer ladder when EVERY model is retired", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(RETIRED_BODY, { status: 404 })));

    // GeminiUnavailableError is what the outer ladder treats as "this rung cannot
    // serve" — so a fully retired rung reaches Groq instead of failing the click.
    await expect(
      geminiJsonCall({
        label: "test",
        system: "s",
        user: "u",
        validate: () => ({ ok: true }),
      }),
    ).rejects.toBeInstanceOf(GeminiUnavailableError);
  });

  it("names the retired models in the error so the ladder can be updated", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(RETIRED_BODY, { status: 404 })));

    // Deliberately asserted on `detail`, not `message`. By design every provider error
    // in this codebase keeps a plain-English `message` for the user and the diagnostic
    // text on `detail` — a user has no use for a model identifier, whereas whoever has
    // to update GEMINI_MODEL_LADDER needs to know exactly which names died.
    await expect(
      geminiJsonCall({ label: "test", system: "s", user: "u", validate: () => ({ ok: true }) }),
    ).rejects.toMatchObject({
      detail: expect.stringContaining(GEMINI_MODEL_LADDER[0]),
    });
  });
});

describe("geminiTextCall model retirement handling", () => {
  it("walks the ladder rather than failing on a retired primary", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const model = JSON.parse(String(init.body)).model as string;
        calls.push(model);
        if (model === GEMINI_MODEL_LADDER[0]) {
          return new Response(RETIRED_BODY, { status: 404 });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "drafted" } }] }),
          { status: 200 },
        );
      }),
    );

    await expect(geminiTextCall("s", "u", "test")).resolves.toBe("drafted");
    expect(calls.length).toBe(2);
  });
});
