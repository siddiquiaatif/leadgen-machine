/**
 * Does Groq's llama-3.3-70b-versatile actually support `response_format:
 * json_schema`?
 *
 * Why this matters: the registry marks it `strictSchema: false` (it inherits
 * `NO_TOOLS`), which makes it the *leading* rung of the extraction chain and
 * simultaneously ineligible for every extraction call — so extraction always
 * burns a wasted rung before it starts. That flag was inherited, not measured.
 * Rather than flip it on assumption, ask the provider.
 *
 * Sends the same strict schema three ways and reports what comes back:
 *   1. json_schema  — the strict form the router uses
 *   2. json_object  — the loose form
 * A model that returns valid schema-conforming JSON for (1) supports it.
 */
import "dotenv/config";

const KEY = process.env.GROQ_API_KEY;
if (!KEY) {
  console.log("GROQ_API_KEY not present in env");
  process.exit(1);
}

const MODELS = [
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "openai/gpt-oss-120b",
];

const SCHEMA = {
  type: "object",
  properties: {
    company: { type: "string" },
    directors: { type: "array", items: { type: "string" } },
    employeeCount: { type: "number" },
  },
  required: ["company", "directors", "employeeCount"],
  additionalProperties: false,
};

const PROMPT =
  "Balaji Wafers is an Indian snack manufacturer founded by the Virani brothers. " +
  "Return the company name, its directors, and an approximate employee count.";

async function attempt(model: string, mode: "json_schema" | "json_object") {
  const response_format =
    mode === "json_schema"
      ? {
          type: "json_schema",
          json_schema: { name: "company_facts", strict: true, schema: SCHEMA },
        }
      : { type: "json_object" };

  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content:
            mode === "json_object"
              ? `${PROMPT} Reply with JSON only.`
              : PROMPT,
        },
      ],
      max_tokens: 600,
      response_format,
    }),
  });

  const raw = await res.text();
  if (!res.ok) {
    return `HTTP ${res.status} :: ${raw.slice(0, 200)}`;
  }

  let content = "";
  try {
    content = JSON.parse(raw).choices?.[0]?.message?.content ?? "";
  } catch {
    return `HTTP 200 but envelope unparseable :: ${raw.slice(0, 120)}`;
  }

  // The real test: does the content parse, and does it carry every required key?
  try {
    const parsed = JSON.parse(content);
    const missing = SCHEMA.required.filter(k => !(k in parsed));
    return missing.length
      ? `HTTP 200, valid JSON but MISSING ${missing.join(",")}`
      : `HTTP 200, schema-conforming JSON ✓ :: ${JSON.stringify(parsed).slice(0, 120)}`;
  } catch {
    return `HTTP 200 but content is NOT JSON :: ${content.slice(0, 120).replace(/\n/g, " ")}`;
  }
}

for (const model of MODELS) {
  for (const mode of ["json_schema", "json_object"] as const) {
    console.log(`${model.padEnd(26)} ${mode.padEnd(12)} ${await attempt(model, mode)}`);
  }
}
