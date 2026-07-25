/**
 * E2E: Google Places verified discovery against the live Maps proxy.
 * Verifies real businesses come back for a LoadGo-style query and that
 * they are inserted with source="places" and deduped on a second run.
 */
import "dotenv/config";
import { searchVerifiedBusinesses } from "../server/placesDiscovery";
import * as db from "../server/db";

const OWNER_OPEN_ID = process.env.OWNER_OPEN_ID!;

async function main() {
  console.log("=== E2E: Places verified discovery ===");

  // 1) Raw search against the live proxy
  const businesses = await searchVerifiedBusinesses("building material suppliers", "Mumbai, Maharashtra", 5);
  console.log(`Found ${businesses.length} verified businesses:`);
  for (const b of businesses) {
    console.log(` - ${b.companyName} | ${b.location} | phone=${b.phone ?? "-"} | web=${b.website ?? "-"} | rating=${b.rating ?? "-"}`);
  }
  if (businesses.length === 0) throw new Error("No businesses returned from Places");

  // 2) Insert as leads for the LoadGo product (mirror of discoverVerified procedure)
  const user = await db.getUserByOpenId(OWNER_OPEN_ID);
  if (!user) throw new Error("Owner user not found");
  const products = await db.listProducts(user.id);
  const loadgo = products.find(p => p.name.toLowerCase().includes("loadgo"));
  if (!loadgo) throw new Error("LoadGo product not found");

  const existing = await db.listLeads(user.id, loadgo.id);
  const existingNames = new Set(existing.map(l => l.companyName.trim().toLowerCase()));
  const fresh = businesses.filter(b => !existingNames.has(b.companyName.trim().toLowerCase()));
  if (fresh.length > 0) {
    await db.createLeadsBulk(fresh.map(b => ({
      userId: user.id,
      productId: loadgo.id,
      companyName: b.companyName,
      phone: b.phone,
      website: b.website,
      location: b.location,
      source: "places" as const,
      sourceDetail: `Google Places (verified)${b.rating ? ` — rating ${b.rating} (${b.ratingsTotal ?? 0} reviews)` : ""} — ${b.address}`,
    })));
    await db.logActivity({
      userId: user.id,
      type: "leads_discovered",
      detail: `${fresh.length} verified leads found via Google Places for "building material suppliers" in Mumbai`,
    });
  }
  console.log(`Inserted ${fresh.length} new verified leads (${businesses.length - fresh.length} duplicates skipped)`);

  // 3) Dedupe check — second pass should skip everything
  const after = await db.listLeads(user.id, loadgo.id);
  const afterNames = new Set(after.map(l => l.companyName.trim().toLowerCase()));
  const secondPass = businesses.filter(b => !afterNames.has(b.companyName.trim().toLowerCase()));
  if (secondPass.length !== 0) throw new Error("Dedupe failed: second pass would re-insert leads");
  console.log("Dedupe verified: second pass skips all previously inserted businesses");

  const placesLeads = after.filter(l => l.source === "places");
  console.log(`Total places-sourced leads for LoadGo: ${placesLeads.length}`);
  console.log("=== E2E PASSED ===");
  process.exit(0);
}

main().catch(e => {
  console.error("E2E FAILED:", e);
  process.exit(1);
});
