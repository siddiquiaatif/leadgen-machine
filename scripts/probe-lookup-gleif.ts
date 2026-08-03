/**
 * End-to-end probe of lookupCompany with GLEIF pre-resolution.
 * Hits live GLEIF + live national registers, so it is slow and network-dependent.
 */
import "dotenv/config";
import { lookupCompany } from "../server/registry/lookup";

const cases: { label: string; input: Parameters<typeof lookupCompany>[0] }[] = [
  { label: "GB by-number route", input: { companyName: "Barclays Bank PLC", jurisdiction: "GB" } },
  { label: "FR by-number route", input: { companyName: "Danone", jurisdiction: "FR" } },
  { label: "IN name-fallback (no number route)", input: { companyName: "Infosys Limited", jurisdiction: "IN" } },
  { label: "DE identified, no adapter", input: { companyName: "Siemens Aktiengesellschaft" } },
  { label: "No LEI at all", input: { companyName: "Nonexistent Fictional Widgets Ltd", jurisdiction: "GB" } },
];

for (const c of cases) {
  process.stdout.write(`\n=== ${c.label} ===\n`);
  try {
    const r = await lookupCompany(c.input);
    console.log(`outcome: ${r.outcome}`);
    console.log(`explanation: ${r.explanation.slice(0, 300)}`);
    if (r.gleif) {
      console.log(`gleif.outcome: ${r.gleif.outcome}`);
      console.log(`gleif.routing.mode: ${r.gleif.routing?.mode}`);
      if (r.gleif.routing?.numberUnusableReason) {
        console.log(`gleif.routing.numberUnusableReason: ${r.gleif.routing.numberUnusableReason}`);
      }
      if (r.gleif.identity) {
        console.log(`gleif.identity: LEI ${r.gleif.identity.lei} | ${r.gleif.identity.legalName.value} | local# ${r.gleif.identity.localRegistryNumber.value ?? "(none)"} | ${r.gleif.identity.corroborationLevel}`);
        console.log(`gleif.identity.legalName.provenance: ${r.gleif.identity.legalName.provenance}`);
      }
    } else {
      console.log("gleif: (not consulted)");
    }
    if (r.profile) {
      console.log(`profile: ${r.profile.legalName} | ${r.profile.registryNumber} | ${r.profile.sourceLabel}`);
      console.log(`matchScore: ${r.matchScore}`);
      console.log(`matchReasons[0]: ${r.matchReasons?.[0]}`);
    }
  } catch (e) {
    console.log(`THREW: ${e instanceof Error ? e.message : e}`);
  }
}
