import { searchViaJinaDetailed } from "./server/hostedSearch";

const queries = [
  "Nykaa contact email phone",
  "Nykaa justdial indiamart tradeindia listing",
  "FSN E-Commerce Ventures tofler directors",
];

for (const q of queries) {
  const t = Date.now();
  const out = await searchViaJinaDetailed(q);
  console.log(`\n[${out.status}] "${q}"  ${Date.now() - t}ms  ${out.results.length} results`);
  for (const r of out.results.slice(0, 4)) {
    console.log(`   - ${r.url}`);
  }
}
