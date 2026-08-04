/**
 * Probes the built-in LLM proxy with the smallest possible request.
 *
 * Several todo items are blocked on an "account has hit a usage exhausted"
 * (HTTP 412) response from this proxy rather than on any defect in our code.
 * This script exists so that state can be re-checked cheaply instead of
 * re-running an expensive end-to-end pipeline to discover the same thing.
 *
 *   pnpm tsx scripts/probe-llm-quota.ts
 */
import { ENV } from "../server/_core/env";

async function main() {
  const url = `${ENV.forgeApiUrl}/v1/chat/completions`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ENV.forgeApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4.1-mini",
      messages: [{ role: "user", content: "Reply with the single word OK." }],
      max_tokens: 5,
    }),
  });

  const text = await res.text();
  console.log(`HTTP ${res.status}`);
  console.log(text.slice(0, 500));

  if (res.status === 412) {
    console.log("\nVERDICT: still quota-exhausted — the blocked items stay blocked.");
  } else if (res.ok) {
    console.log("\nVERDICT: proxy answers — blocked verification items can be re-run.");
  } else {
    console.log("\nVERDICT: unexpected failure, not a quota signal. Investigate before re-running pipelines.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
