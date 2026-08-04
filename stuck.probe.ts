import { listLeads, listActivities } from "./server/db";
async function main() {
  const leads = await listLeads(1);
  for (const l of leads.slice(0, 8) as any[]) {
    console.log(`#${l.id} ${l.companyName} | vx=${l.verifiedExtractStatus} | vxAt=${l.verifiedExtractAt} | contact=${l.contactName} | ind=${l.industry} | loc=${l.location} | created=${l.createdAt}`);
  }
  console.log("--- activities ---");
  const acts = await listActivities(1, 12);
  for (const a of acts as any[]) {
    console.log(`#${a.id} lead=${a.leadId} ${a.type} | ${String(a.detail).slice(0, 110)} | ${a.createdAt}`);
  }
  process.exit(0);
}
main().catch(e => { console.error("ERR:", e?.message ?? e); process.exit(1); });
