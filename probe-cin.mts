import { resolveRegistryIdentity } from "./server/verifiedExtraction";
// Zomato's CIN, as printed on its own investor pages.
const cin = "L93030DL2010PLC198141";
console.log("--- name path (renamed entity, expect miss) ---");
const byName = await resolveRegistryIdentity("Zomato Limited", "Gurugram, Haryana, India");
console.log("gleif by name:", byName ? "resolved" : "no record");
console.log("--- CIN fallback ---");
const byCin = await resolveRegistryIdentity("", undefined, cin);
console.log("source:", byCin?.source, "| registeredAs:", byCin?.registeredAs, "| legalForm:", byCin?.legalForm);
console.log("officers:", byCin?.filedOfficers?.length ?? 0);
for (const o of (byCin?.filedOfficers ?? []).slice(0, 8)) console.log("  ", o.name, "|", o.designation, "| DIN", o.din, "|", o.tenure);
