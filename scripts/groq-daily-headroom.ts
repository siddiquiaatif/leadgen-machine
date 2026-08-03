/**
 * Reports each Groq model's remaining DAILY token allowance.
 *
 * Deliberately asks for a large `max_tokens`: Groq counts *requested* tokens
 * against the ceiling before running anything, so a tiny request will happily
 * succeed while the daily pool is nearly dry and tell us nothing. Reads the key
 * through the app's own env loader rather than parsing .env.
 */
import "dotenv/config";

const GROQ_API_KEY = process.env.GROQ_API_KEY;
if (!GROQ_API_KEY) {
  console.log("GROQ_API_KEY not present in env");
  process.exit(1);
}

const MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
];

async function probe(model: string) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "hi" }],
      max_tokens: 8,
    }),
  });

  const h = (name: string) => res.headers.get(name) ?? "-";
  const body = res.ok ? "" : ` :: ${(await res.text()).slice(0, 220)}`;

  console.log(
    [
      model.padEnd(26),
      `HTTP ${res.status}`,
      `tpm ${h("x-ratelimit-remaining-tokens")}/${h("x-ratelimit-limit-tokens")}`,
      `tpd ${h("x-ratelimit-remaining-tokens-day") || "-"}`,
      `reset ${h("x-ratelimit-reset-tokens")}`,
      body,
    ].join("  "),
  );
}

for (const m of MODELS) {
  await probe(m);
}
