/**
 * Manual probe that splits the two legs so a slow generation can be attributed:
 * how long search takes and how large the resulting prompt is, then a streamed
 * generation so token throughput is visible even if the whole call is slow.
 *
 * Run: npx tsx scripts/probe-live-timing.mts "Product name"
 */
import { productResearchQueries } from "../server/aiEngine";
import {
  formatSearchResults,
  getAiConfig,
  runSearchQueries,
  selectSnippets,
  tunnelHeaders,
} from "../server/selfHostedAi";

const productName = process.argv[2] ?? "Zoho CRM";
const { baseUrl, model } = await getAiConfig();

const searchStart = Date.now();
const results = await runSearchQueries(baseUrl, productResearchQueries(productName));
// Mirror production: only the selected snippets reach the model. Without this the
// probe measures a prompt the app never sends, which is how the 134s figure below
// was produced and briefly looked like a regression.
const chosen = selectSnippets(results, productName);
const snippets = formatSearchResults(chosen);
console.log(
  `search: ${((Date.now() - searchStart) / 1000).toFixed(1)}s  results=${results.length}  sent=${chosen.length}  chars=${snippets.length}  ~tokens=${Math.round(snippets.length / 4)}`,
);

const genStart = Date.now();
const res = await fetch(`${baseUrl}/ollama/api/chat`, {
  method: "POST",
  headers: tunnelHeaders({ "Content-Type": "application/json" }),
  body: JSON.stringify({
    model,
    stream: true,
    // Must match production, or the measurement is meaningless.
    think: false,
    options: { temperature: 0.3, num_predict: 2000 },
    messages: [
      {
        role: "system",
        content:
          "Return ONLY a JSON object with the six string keys description, valueProposition, icpIndustry, icpCompanySize, icpJobTitles, icpGeography.",
      },
      { role: "user", content: `PRODUCT NAME: ${productName}\n\nWEB SEARCH RESULTS:\n${snippets}` },
    ],
  }),
});

if (!res.ok || !res.body) {
  console.log(`generation HTTP ${res.status}`);
  process.exit(1);
}

const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = "";
let thinkingChars = 0;
let contentChars = 0;
let firstByteMs = 0;
let final: Record<string, unknown> | null = null;

for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  if (!firstByteMs) firstByteMs = Date.now() - genStart;
  buffer += decoder.decode(value, { stream: true });
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const msg = (obj.message ?? {}) as { content?: string; thinking?: string };
    thinkingChars += (msg.thinking ?? "").length;
    contentChars += (msg.content ?? "").length;
    if (obj.done) final = obj;
  }
}

const totalS = ((Date.now() - genStart) / 1000).toFixed(1);
console.log(`generation: ${totalS}s  first byte ${firstByteMs}ms`);
console.log(`thinking chars: ${thinkingChars}   content chars: ${contentChars}`);
if (final) {
  const evalCount = Number(final.eval_count ?? 0);
  const evalNs = Number(final.eval_duration ?? 0);
  console.log(
    `eval_count=${evalCount}  eval=${(evalNs / 1e9).toFixed(1)}s  => ${(evalCount / (evalNs / 1e9)).toFixed(2)} tok/s  done_reason=${String(final.done_reason)}`,
  );
  console.log(`prompt_eval_count=${String(final.prompt_eval_count)}`);
}
