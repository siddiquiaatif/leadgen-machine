/**
 * Read-only probe: is the built-in LLM proxy answering, or is the account still
 * over quota? Prints the raw HTTP status so a 412 "usage exhausted" is obvious.
 */
import "dotenv/config";

async function main() {
  const url = process.env.BUILT_IN_FORGE_API_URL;
  const key = process.env.BUILT_IN_FORGE_API_KEY;
  if (!url || !key) {
    console.error("Missing BUILT_IN_FORGE_API_URL / BUILT_IN_FORGE_API_KEY");
    process.exit(2);
  }

  const res = await fetch(`${url.replace(/\/$/, "")}/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4.1-mini",
      messages: [{ role: "user", content: "Reply with the single word OK." }],
      max_tokens: 5,
    }),
  });

  const body = await res.text();
  console.log(`HTTP ${res.status}`);
  console.log(body.slice(0, 500));
  process.exit(res.ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
