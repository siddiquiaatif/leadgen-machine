/**
 * Tests for model selection *inside* the Groq rung.
 *
 * The behaviour under test is a cost/latency decision, not plumbing: a model that
 * rejects `json_schema` must cost one extra request inside Groq, not a descent to
 * the next provider. So the assertions are about which HTTP requests leave the
 * process and in what order — the only externally observable evidence that the
 * retry stayed inside the rung.
 *
 * `fetch` is stubbed rather than mocking `groqJsonCall`, because the thing worth
 * pinning is exactly what that function does with real Groq response shapes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_GROQ_MODEL,
  GROQ_MODEL_LADDER,
  GROQ_SCHEMA_MODELS,
  GroqEmptyAnswerError,
  GroqQuotaExhaustedError,
  GroqUnavailableError,
  groqJsonCall,
} from "./groqAi";

/** The Groq/OpenAI envelope shape, so `groqJsonCall` parses a real reply. */
function ok(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
}

/** The exact 400 Groq returns when a model does not implement `json_schema`. */
function schemaRejection() {
  return new Response(
    JSON.stringify({
      error: {
        message: "response_format json_schema is not supported for this model",
        type: "invalid_request_error",
      },
    }),
    { status: 400 },
  );
}

/**
 * Groq's `json_validate_failed` 400, copied from a live probe.
 *
 * Observed intermittently on `openai/gpt-oss-20b` — roughly one response in six to
 * an identical request — which is why it must not be read as a capability verdict.
 */
function jsonValidateFailed() {
  return new Response(
    JSON.stringify({
      error: {
        message: "Failed to validate JSON. Please adjust your prompt. See 'failed_generation' for more details.",
        type: "invalid_request_error",
        code: "json_validate_failed",
        failed_generation: "",
      },
    }),
    { status: 400 },
  );
}

const baseOpts = {
  label: "test",
  system: "extract things",
  user: "evidence",
  validate: (parsed: unknown) =>
    parsed && typeof parsed === "object" && "ok" in (parsed as Record<string, unknown>)
      ? (parsed as { ok: boolean })
      : null,
};

const schema = { name: "thing", schema: { type: "object" } };

/** Records the model and response_format of every outbound Groq request. */
function captureRequests() {
  const seen: { model: string; format: string }[] = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      model: string;
      response_format?: { type?: string };
    };
    seen.push({ model: body.model, format: body.response_format?.type ?? "none" });
    return handler(body.model);
  });
  let handler: (model: string) => Promise<Response> | Response = () => ok('{"ok":true}');
  vi.stubGlobal("fetch", fetchMock);
  return {
    seen,
    /** Sets how the stub answers, keyed on the model being addressed. */
    respond(fn: (model: string) => Promise<Response> | Response) {
      handler = fn;
    },
  };
}

let req: ReturnType<typeof captureRequests>;

beforeEach(() => {
  vi.clearAllMocks();
  // Set explicitly rather than relying on the ambient secret, so the suite behaves
  // identically on a machine that has never had a Groq key.
  process.env.GROQ_API_KEY = "test-key";
  req = captureRequests();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Groq model ladder", () => {
  // Pins the documented order. The fastest model is first because the rung can
  // recover from a wrong model in milliseconds but cannot recover wasted latency.
  it("is ordered fastest-first with the schema-capable models behind it", () => {
    expect([...GROQ_MODEL_LADDER]).toEqual([
      "llama-3.3-70b-versatile",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
    ]);
    expect(DEFAULT_GROQ_MODEL).toBe("llama-3.3-70b-versatile");
    // Every model after the primary must be able to honour a schema, or the
    // schema-rejection retry would have nowhere to land.
    for (const model of GROQ_MODEL_LADDER.slice(1)) {
      expect(GROQ_SCHEMA_MODELS).toContain(model);
    }
  });

  it("uses only the primary model when it answers", async () => {
    const result = await groqJsonCall({ ...baseOpts });
    expect(result).toEqual({ ok: true });
    expect(req.seen).toHaveLength(1);
    expect(req.seen[0].model).toBe("llama-3.3-70b-versatile");
  });

  // The core of this change: a schema rejection is a fact about one model, so it
  // costs one more Groq request and not the next provider's whole round trip.
  it("advances to the next Groq model when the primary rejects json_schema", async () => {
    req.respond(model => (model.startsWith("llama") ? schemaRejection() : ok('{"ok":true}')));

    const result = await groqJsonCall({ ...baseOpts, schema });

    expect(result).toEqual({ ok: true });
    expect(req.seen.map(r => r.model)).toEqual(["llama-3.3-70b-versatile", "openai/gpt-oss-120b"]);
    // And the retry actually carried the schema — otherwise the caller silently
    // lost the shape guarantee it asked for, which is the failure this replaces.
    expect(req.seen[1].format).toBe("json_schema");
  });

  // A schema-carrying call must not ask a model measured to reject schemas for one;
  // the primary is addressed with json_object so the common case costs one request.
  it("does not request a schema from the model known to reject it", async () => {
    await groqJsonCall({ ...baseOpts, schema });
    expect(req.seen).toHaveLength(1);
    expect(req.seen[0].model).toBe("llama-3.3-70b-versatile");
    expect(req.seen[0].format).toBe("json_object");
  });

  it("stops at the first model that answers, leaving later models untried", async () => {
    req.respond(model =>
      model === "openai/gpt-oss-20b" ? ok('{"ok":true}') : schemaRejection(),
    );

    await groqJsonCall({ ...baseOpts, schema, groqModel: undefined });

    expect(req.seen.map(r => r.model)).toEqual([
      "llama-3.3-70b-versatile",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
    ]);
  });

  it("reports the model that actually answered, not the one tried first", async () => {
    req.respond(model => (model.startsWith("llama") ? schemaRejection() : ok('{"ok":true}')));
    const seenModels: string[] = [];

    await groqJsonCall({ ...baseOpts, schema, onModelResolved: m => seenModels.push(m) });

    expect(seenModels).toEqual(["openai/gpt-oss-120b"]);
  });

  // A pinned model is a probe or a test asking about one model specifically. The
  // ladder must not paper over that model's behaviour.
  it("honours a pinned model and does not walk the ladder", async () => {
    req.respond(() => schemaRejection());

    await expect(
      groqJsonCall({ ...baseOpts, schema, groqModel: "llama-3.3-70b-versatile" }),
    ).rejects.toBeInstanceOf(GroqUnavailableError);

    expect(req.seen.map(r => r.model)).toEqual(["llama-3.3-70b-versatile"]);
    // Pinned means trusted: the schema is still sent, so the probe sees the real 400.
    expect(req.seen[0].format).toBe("json_schema");
  });

  // Quota is an account-level verdict and every model shares the account, so
  // walking the list would just collect a second 429 and delay the real fallback.
  it("cascades out immediately on a quota refusal instead of trying more models", async () => {
    req.respond(() => new Response("Rate limit reached", { status: 429 }));

    await expect(groqJsonCall({ ...baseOpts, schema })).rejects.toBeInstanceOf(
      GroqQuotaExhaustedError,
    );

    expect(req.seen).toHaveLength(1);
  });

  // A 500 is about one model, not the account, so the rung keeps going — this is
  // what "only cascade once every Groq model fails" means in practice.
  it("tries the next model after a transient server error, then gives up", async () => {
    req.respond(() => new Response("internal server error", { status: 500 }));

    await expect(groqJsonCall({ ...baseOpts })).rejects.toBeInstanceOf(GroqUnavailableError);

    expect(req.seen.map(r => r.model)).toEqual([
      "llama-3.3-70b-versatile",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
    ]);
  });

  // Measured behaviour, not a hypothetical: an identical request to gpt-oss-20b
  // returns this 400 about one time in six. Retrying the same model is what makes
  // that a non-event; skipping to the next model would spend the ladder on a fault
  // that clears immediately, and on the last model would fail the click outright.
  it("retries the same model after a json_validate_failed 400", async () => {
    let first = true;
    req.respond(() => {
      if (first) {
        first = false;
        return jsonValidateFailed();
      }
      return ok('{"ok":true}');
    });

    const result = await groqJsonCall({ ...baseOpts, schema });

    expect(result).toEqual({ ok: true });
    expect(req.seen.map(r => r.model)).toEqual([
      "llama-3.3-70b-versatile",
      "llama-3.3-70b-versatile",
    ]);
  });

  // The bound still holds: one repair retry per model, never a loop.
  it("moves on after a second json_validate_failed on the same model", async () => {
    req.respond(model => (model === "openai/gpt-oss-20b" ? ok('{"ok":true}') : jsonValidateFailed()));

    const result = await groqJsonCall({ ...baseOpts });

    expect(result).toEqual({ ok: true });
    expect(req.seen.map(r => r.model)).toEqual([
      "llama-3.3-70b-versatile",
      "llama-3.3-70b-versatile",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
    ]);
  });

  // `validate()` remains the authority on every model. A schema is an optimisation,
  // never a substitute — the rule the rest of this codebase already follows.
  it("still validates, and only surfaces empty-answer after the whole ladder fails", async () => {
    req.respond(() => ok('{"wrong":"shape"}'));

    await expect(groqJsonCall({ ...baseOpts })).rejects.toBeInstanceOf(GroqEmptyAnswerError);

    // Two repair attempts per model, across all three models.
    expect(req.seen).toHaveLength(GROQ_MODEL_LADDER.length * 2);
  });
});
