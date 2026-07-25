/**
 * Live email delivery test — sends a real email via Resend to the account owner's
 * own address (the only recipient allowed with an unverified-domain test key).
 * Run: npx tsx scripts/test-live-email.ts
 */
import "dotenv/config";
import { isEmailConfigured, sendEmail } from "../server/emailSender";

async function main() {
  console.log("Email configured:", isEmailConfigured());
  if (!isEmailConfigured()) {
    console.log("RESEND_API_KEY / EMAIL_FROM missing — aborting");
    process.exit(1);
  }
  const to = "siddiquiaatif115@gmail.com"; // owner address (Resend test keys only deliver here)
  const result = await sendEmail({
    to,
    subject: "Leadline delivery test — outreach engine is live",
    text: "This is a live delivery test from your Leadline lead generation machine.\n\nIf you are reading this, real email sending via Resend is working. Outreach messages and Day 3/7 follow-ups for leads with email addresses will be delivered the same way.\n\nNote: until you verify a sending domain at resend.com/domains, Resend only delivers to your own address.",
  });
  console.log("Result:", JSON.stringify(result));
  process.exit(result.ok ? 0 : 1);
}

main();
