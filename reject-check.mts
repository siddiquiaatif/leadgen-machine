import { harvestContacts } from "./server/contactHarvest";

/* The two values the old pipeline stored for boAt. If the current harvester
   still accepts either, the purge would simply be undone on re-extraction. */
const page = {
  url: "https://boat-lifestyle.com/contact",
  text: `Contact boAt support. Updated 1705399424 in the feed.
Reference 7-9083-510 for your order.
Real line: +91-22-6210-2400 for corporate matters.
Write to us at info@imaginemarketingindia.com for any queries about your order.`,
};

const out = harvestContacts([page], { ownDomain: "boat-lifestyle.com" });
console.log("phones harvested:", out.phones.map(p => p.value));
console.log("emails harvested:", out.emails.map(e => e.value));
const vals = out.phones.map(p => p.value.replace(/\D/g, ""));
console.log("\n1705399424 still accepted?", vals.some(v => v.includes("1705399424")) ? "YES — BUG" : "no — rejected");
console.log("7-9083-510 still accepted?", out.phones.some(p => p.value.includes("9083510")) ? "YES — BUG" : "no — rejected");
console.log("real corporate line kept?", vals.some(v => v.includes("2262102400")) ? "yes" : "NO — over-rejecting");
