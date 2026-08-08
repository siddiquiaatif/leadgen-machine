import { harvestContacts } from "./server/contactHarvest";

async function fetchPage(url: string): Promise<string> {
  const r = await fetch(`https://r.jina.ai/${url}`, {
    headers: { "X-Return-Format": "markdown" },
    signal: AbortSignal.timeout(45000),
  });
  if (!r.ok) return "";
  return await r.text();
}

(async () => {
  const targets = [
    "https://www.atherenergy.com/",
    "https://www.freshworks.com/company/contact/",
  ];
  const pages: { url: string; content: string }[] = [];
  for (const t of targets) {
    try {
      const content = await fetchPage(t);
      console.log(`fetched ${t} -> ${content.length} chars`);
      pages.push({ url: t, content });
    } catch (e) {
      console.log(`FAILED ${t}: ${(e as Error).message}`);
    }
  }
  const h = harvestContacts(pages);
  console.log("\n=== EMAILS (" + h.emails.length + ") ===");
  h.emails.forEach(e => console.log("  " + e.value + "   <- " + e.source));
  console.log("\n=== PHONES (" + h.phones.length + ") ===");
  h.phones.forEach(p => console.log("  " + p.value + "   <- " + p.source));
  console.log("\n=== REGISTRY IDS (" + h.registryIds.length + ") ===");
  h.registryIds.forEach(i => console.log("  " + i.value + "   <- " + i.source));
})();
