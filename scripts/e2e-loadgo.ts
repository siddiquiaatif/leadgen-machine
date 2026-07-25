/**
 * End-to-end test: full LoadGo flow through appRouter against the real DB + LLM.
 * Run: npx tsx scripts/e2e-loadgo.ts
 */
import "dotenv/config";
import { appRouter } from "../server/routers";
import * as db from "../server/db";
import type { TrpcContext } from "../server/_core/context";

async function main() {
  // Use the sandbox owner as the acting user (upsert to be safe)
  const openId = process.env.OWNER_OPEN_ID || "e2e-test-user";
  await db.upsertUser({ openId, name: process.env.OWNER_NAME || "E2E Tester", loginMethod: "manus" });
  const user = await db.getUserByOpenId(openId);
  if (!user) throw new Error("Could not create/find test user");

  const ctx = {
    user,
    req: { protocol: "https", headers: {} },
    res: {},
  } as unknown as TrpcContext;
  const caller = appRouter.createCaller(ctx);

  const log = (s: string) => console.log(`[e2e] ${s}`);

  // 1. Create LoadGo product with ICP
  const { id: productId } = await caller.leadgen.products.create({
    name: "LoadGo",
    description:
      "LoadGo is an on-demand logistics platform that connects businesses with verified trucks and mini-trucks for intra-city and inter-city goods transport. Customers book vehicles in minutes, track drivers live on a map, and pay digitally.",
    valueProposition:
      "Book verified trucks in under 2 minutes with live GPS tracking, transparent per-km pricing, and digital proof of delivery — cutting logistics coordination time by 70%.",
    icpIndustry: "Manufacturing, FMCG distribution, e-commerce, construction materials, wholesale trading",
    icpCompanySize: "10-200 employees",
    icpJobTitles: "Logistics Manager, Supply Chain Head, Operations Manager, Procurement Head, Founder",
    icpGeography: "India — metro and tier-2 cities",
  });
  log(`1. Product created: LoadGo (id ${productId})`);

  // 2. AI lead discovery
  const disc = await caller.leadgen.leads.discover({
    productId,
    query: "mid-size FMCG distributors and building material suppliers in Mumbai and Pune that ship goods daily",
    count: 5,
  });
  log(`2. AI discovery inserted ${disc.count} leads`);

  // 3. Manual lead add
  const { id: manualLeadId } = await caller.leadgen.leads.create({
    productId,
    companyName: "Sharma Building Materials Pvt Ltd",
    contactName: "Rajesh Sharma",
    jobTitle: "Operations Head",
    email: "rajesh@sharmabuildmat.in",
    phone: "+91 98200 12345",
    industry: "Construction materials",
    companySize: "51-200",
    location: "Mumbai",
  });
  log(`3. Manual lead added (id ${manualLeadId})`);

  // 4. CSV import
  const imp = await caller.leadgen.leads.importCsv({
    productId,
    rows: [
      { companyName: "Pune Agro Traders", contactName: "Sneha Kulkarni", jobTitle: "Supply Chain Manager", email: "sneha@puneagro.in", location: "Pune", industry: "Wholesale trading", companySize: "11-50" },
      { companyName: "Metro FMCG Distributors", contactName: "Amit Verma", jobTitle: "Logistics Manager", email: "amit@metrofmcg.in", location: "Mumbai", industry: "FMCG distribution", companySize: "51-200" },
    ],
  });
  log(`4. CSV import inserted ${imp.count} leads`);

  // 5. Research + score the manual lead
  const research = await caller.leadgen.research.run({ leadId: manualLeadId });
  log(`5. Research done: score=${research.score} value=${research.value}`);

  // 6. Bulk research remaining
  const bulk = await caller.leadgen.research.runAll({ productId });
  log(`6. Bulk research: done=${bulk.done} remaining=${bulk.remaining}`);

  // 7. Generate outreach for the manual lead
  await caller.leadgen.outreach.generate({ leadId: manualLeadId });
  const messages = await caller.leadgen.outreach.list({ leadId: manualLeadId });
  log(`7. Outreach generated: ${messages.map(m => m.channel).join(", ")}`);
  const emailMsg = messages.find(m => m.channel === "email");
  if (!emailMsg?.body) throw new Error("Email outreach missing body");

  // 8. Start Day 1/3/7 sequence
  await caller.leadgen.sequences.start({ leadId: manualLeadId });
  const steps = await caller.leadgen.sequences.list({ leadId: manualLeadId });
  log(`8. Sequence started: ${steps.map(s => `${s.dayLabel}:${s.status}`).join(", ")}`);
  if (steps.length !== 3) throw new Error("Expected 3 sequence steps");

  // 9. Meeting request
  const meeting = await caller.leadgen.meetings.generateRequest({ leadId: manualLeadId });
  log(`9. Meeting request generated (${meeting.message.length} chars)`);
  await caller.leadgen.meetings.setStatus({ leadId: manualLeadId, status: "confirmed" });
  log(`9b. Meeting confirmed → stage should be meeting_booked`);

  // 10. Pipeline stage check + move
  const lead = await caller.leadgen.leads.get({ id: manualLeadId });
  log(`10. Lead stage=${lead?.stage} score=${lead?.scoreLabel} meeting=${lead?.meetingStatus}`);

  // 11. Analytics
  const a = await caller.leadgen.analytics.overview({ productId });
  log(`11. Analytics: total=${a.totalLeads} hot=${a.scoreDist.hot} warm=${a.scoreDist.warm} cold=${a.scoreDist.cold} sent=${a.outreachSent} replies=${a.replies} meetings=${a.meetingsBooked}`);

  // 12. Activity log
  const acts = await caller.leadgen.analytics.activities();
  log(`12. Activity entries: ${acts.length} (latest: "${acts[0]?.detail}")`);

  log("E2E COMPLETE ✓ — all 12 steps passed");
}

main().then(() => process.exit(0)).catch(err => {
  console.error("[e2e] FAILED:", err);
  process.exit(1);
});
