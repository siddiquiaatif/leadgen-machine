/**
 * Validation probe for the wired hybrid pipeline.
 *
 * Deliberately imports the SHIPPED modules rather than reimplementing their logic,
 * so a pass here is evidence about production behaviour and not about the probe.
 * Run against a company other than boAt, since boAt drove the design and would
 * only confirm the pipeline fits the example it was built from.
 */
import { discoverContactPages, withCorporateSeeds } from "./server/sitemapDiscovery";
import { harvestContacts } from "./server/contactHarvest";
import { resolveRegistryIdentity } from "./server/verifiedExtraction";
import { assessDomainMailLiveness } from "./server/deliverability";

const COMPANY = process.argv[2] ?? "Nykaa";
const LEGAL_NAME = process.argv[3] ?? "FSN E-Commerce Ventures Limited";
const WEBSITE = process.argv[4] ?? "https://www.nykaa.com";
const COUNTRY = process.argv[5] ?? "India";

const JINA = "https://r.jina.ai/";

async function jinaFetch(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch(JINA + url, {
      headers: { "User-Agent": "LeadLine/1.0 (company-research-bot)" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function domainOf(website: string): string {
  try {
    return new URL(website).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const started = Date.now();
console.log(`\n=== VALIDATING: ${COMPANY} (${LEGAL_NAME}) ===\n`);

// ---- Step 1: registry identity -------------------------------------------
console.log("[1] Registry identity via GLEIF");
const registry = await resolveRegistryIdentity(LEGAL_NAME, COUNTRY);
if (registry) {
  console.log(`    LEI            : ${registry.lei ?? "-"}`);
  console.log(`    Legal name     : ${registry.legalName ?? "-"}`);
  console.log(`    Local reg. no. : ${registry.registeredAs ?? "-"}`);
  console.log(`    Legal form     : ${registry.legalForm ?? "-"}`);
  console.log(`    Status         : ${registry.entityStatus ?? "-"} / ${registry.registrationStatus ?? "-"}`);
  console.log(`    Address        : ${registry.legalAddress ?? "-"}`);
  console.log(`    Corroboration  : ${registry.corroborationLevel ?? "-"} (updated ${registry.lastUpdated ?? "-"})`);
} else {
  console.log("    No register answered for this name.");
}

// ---- Step 2: sitemap page discovery --------------------------------------
console.log("\n[2] Sitemap page discovery");
const fromSitemap = await discoverContactPages(WEBSITE, 8);
const ranked = withCorporateSeeds(WEBSITE, fromSitemap, 8);
if (ranked.length === 0) {
  console.log("    No sitemap reachable — production would fall back to path guessing.");
} else {
  for (const r of ranked) console.log(`    ${String(r.score).padStart(3)}  ${r.url}`);
}

// ---- Step 3: fetch discovered pages -------------------------------------
console.log("\n[3] Fetching top discovered pages");
const pages: { url: string; content: string }[] = [];
for (const r of ranked.slice(0, 5)) {
  const body = await jinaFetch(r.url);
  if (body && body.length >= 400) {
    pages.push({ url: r.url, content: body });
    console.log(`    ok    ${body.length.toString().padStart(7)} chars  ${r.url}`);
  } else {
    console.log(`    skip  ${(body?.length ?? 0).toString().padStart(7)} chars  ${r.url}`);
  }
}

// ---- Step 4: deterministic harvest over FULL text -----------------------
console.log("\n[4] Deterministic harvest (full text, own-domain aware)");
const ownDomain = domainOf(WEBSITE);
const harvested = harvestContacts(pages, { ownDomain });

const own = harvested.emails.filter(e => e.ownDomain);
const other = harvested.emails.filter(e => !e.ownDomain);
console.log(`    Emails: ${harvested.emails.length} total — ${own.length} on ${ownDomain}, ${other.length} elsewhere`);
for (const e of own.slice(0, 12)) console.log(`      OWN    ${e.value}`);
for (const e of other.slice(0, 8)) console.log(`      other  ${e.value}`);

console.log(`    Phones: ${harvested.phones.length}`);
for (const p of harvested.phones.slice(0, 12)) console.log(`      ${p.value}`);

console.log(`    Registry IDs: ${harvested.registryIds.length}`);
for (const r of harvested.registryIds.slice(0, 8)) console.log(`      ${r.value}`);

// ---- Step 5: MX-based mail liveness -------------------------------------
console.log("\n[5] MX-based domain mail liveness");
const domains = Array.from(new Set(harvested.emails.map(e => e.value.split("@")[1]).filter(Boolean))).slice(0, 6);
for (const d of domains) {
  const live = await assessDomainMailLiveness(d!);
  console.log(`    ${live.acceptsMail ? "LIVE" : "DEAD"}  ${d}  [${live.provider}]  ${live.reason}`);
}

console.log(`\n=== done in ${((Date.now() - started) / 1000).toFixed(1)}s ===\n`);
