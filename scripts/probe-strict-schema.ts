/**
 * Probes whether each OpenRouter free slug ACTUALLY honours `response_format`
 * with a strict JSON schema, rather than trusting the registry's claim.
 *
 * The registry currently marks all three slugs `strictSchema: true`. One of them
 * was observed returning a markdown table for a schema-constrained request, so
 * the flag is measured here instead of assumed. Three small calls, free slugs.
 */
import "dotenv/config";
import { invokeAI } from "../server/aiRouter";
import { parseLLMJson, textContent } from "../server/llmJson";

const SLUGS = [
  "openai/gpt-oss-20b:free",
  "nvidia/nemotron-3-super-120b-a12b:free",
  "google/gemma-4-26b-a4b-it:free",
];

const SCHEMA = {
  type: "json_schema" as const,
  json_schema: {
    name: "product_details",
    strict: true,
    schema: {
      type: "object",
      properties: {
        description: { type: "string" },
        valueProposition: { type: "string" },
        icpIndustry: { type: "string" },
        icpCompanySize: { type: "string" },
        icpJobTitles: { type: "string" },
        icpGeography: { type: "string" },
      },
      required: [
        "description",
        "valueProposition",
        "icpIndustry",
        "icpCompanySize",
        "icpJobTitles",
        "icpGeography",
      ],
      additionalProperties: false,
    },
  },
};

const REQUIRED = Object.keys(SCHEMA.json_schema.schema.properties);

async function probe(slug: string) {
  const started = Date.now();
  try {
    const res = await invokeAI({
      task: "extraction",
      max_tokens: 4096,
      routes: [{ provider: "openrouter", model: slug }],
      messages: [
        {
          role: "system",
          content:
            "You are a B2B go-to-market strategist. Produce concise fields for a lead-generation tool.",
        },
        {
          role: "user",
          content:
            "PRODUCT NAME: LoadGo\n\nRESEARCH:\n(no research available — infer from the name)",
        },
      ],
      response_format: SCHEMA,
    });
    const content = res.choices?.[0]?.message?.content;
    const parsed = parseLLMJson<Record<string, unknown>>(content);
    const keys = parsed ? Object.keys(parsed.data) : [];
    const missing = REQUIRED.filter(k => !keys.includes(k));
    console.log(
      JSON.stringify({
        slug,
        ms: Date.now() - started,
        finish: res.choices?.[0]?.finish_reason,
        parsed: Boolean(parsed),
        repaired: parsed?.repaired ?? false,
        missingFields: missing,
        honoursSchema: Boolean(parsed) && missing.length === 0,
        preview: textContent(content).slice(0, 120),
      })
    );
  } catch (e) {
    console.log(
      JSON.stringify({ slug, error: e instanceof Error ? e.message.slice(0, 200) : String(e) })
    );
  }
}

async function main() {
  for (const slug of SLUGS) await probe(slug);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
