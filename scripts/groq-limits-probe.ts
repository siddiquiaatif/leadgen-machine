/* Ask Groq directly what headroom it thinks we have.
   Written because the router reported "rate limited" for gpt-oss-120b during an
   end-to-end run, and a local throttle decision and a real upstream 429 look
   identical from the outside. Groq returns its own limit headers, so this
   distinguishes the two instead of guessing.
   Usage: npx tsx scripts/groq-limits-probe.ts [model] */
import "dotenv/config";

const MODEL = process.argv[2] || "openai/gpt-oss-120b";

async function main() {
  const key = process.env.GROQ_API_KEY;
  if (!key) {
    console.log("GROQ_API_KEY not present in env");
    return;
  }
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "user", content: "reply with the single word ok" }],
      max_tokens: 10,
    }),
  });
  console.log(`model: ${MODEL}`);
  console.log(`HTTP ${res.status}`);
  for (const h of [
    "x-ratelimit-limit-requests",
    "x-ratelimit-remaining-requests",
    "x-ratelimit-limit-tokens",
    "x-ratelimit-remaining-tokens",
    "x-ratelimit-reset-tokens",
    "retry-after",
  ]) {
    const v = res.headers.get(h);
    if (v !== null) console.log(`${h}: ${v}`);
  }
  console.log((await res.text()).slice(0, 400));
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
