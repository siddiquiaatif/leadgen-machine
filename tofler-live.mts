import { fetchToflerByCin } from "/home/ubuntu/leadgen-machine/server/toflerAdapter";

const cases = [
  ["FSN E-Commerce Ventures (Nykaa)", "L52600MH2012PLC230136"],
  ["Imagine Marketing (boAt)", "U52300MH2013PLC249758"],
];

for (const [label, cin] of cases) {
  const t0 = Date.now();
  const out = await fetchToflerByCin(cin);
  console.log(`\n=== ${label} (${cin}) — ${Date.now() - t0}ms — status=${out.status}`);
  if (out.status === "ok") {
    const r = out.record;
    console.log("email:", r.details.companyEmail ?? "(none)");
    console.log("type:", r.details.companyType, "| incorporated:", r.details.incorporationYear, "| AGM:", r.details.lastAgm);
    console.log("paid-up:", r.details.paidUpCapital, "| authorised:", r.details.authorisedCapital);
    console.log(`officers: ${r.officers.length}`);
    for (const o of r.officers) {
      console.log(`  ${o.designation.padEnd(22)} ${o.name.padEnd(38)} DIN:${o.din ?? "-".padEnd(8)} ${o.tenure ?? ""}`);
    }
  } else {
    console.log(JSON.stringify(out));
  }
}
