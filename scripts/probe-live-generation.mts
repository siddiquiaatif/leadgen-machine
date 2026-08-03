/**
 * One-off manual probe: runs the real `generateProductDetails` against the
 * user's live self-hosted stack and prints every field plus timings.
 *
 * Not part of the test suite on purpose — it depends on the user's laptop being
 * on, so it must never be able to fail CI. Run it by hand:
 *   npx tsx scripts/probe-live-generation.mts "Product name"
 */
import { generateProductDetails } from "../server/aiEngine";
import { getAiConfig } from "../server/selfHostedAi";

const productName = process.argv[2] ?? "Zoho CRM";
const hints = process.argv[3];

const { baseUrl, model } = await getAiConfig();
console.log(`base URL : ${baseUrl}`);
console.log(`model    : ${model}`);
console.log(`product  : ${productName}`);
console.log("---");

const started = Date.now();
try {
  const out = await generateProductDetails(productName, hints);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`OK in ${seconds}s   foundOnWeb=${out.foundOnWeb}`);
  for (const [key, value] of Object.entries(out)) {
    if (key === "researchSummary") continue;
    console.log(`\n${key}:\n  ${String(value)}`);
  }
  console.log(`\nresearchSummary:\n${out.researchSummary}`);
} catch (err) {
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`FAILED after ${seconds}s`);
  console.log(`name    : ${(err as Error).name}`);
  console.log(`message : ${(err as Error).message}`);
  const detail = (err as { detail?: string }).detail;
  if (detail) console.log(`detail  : ${detail}`);
  process.exitCode = 1;
}
