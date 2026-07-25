/** Validate the RESEND_API_KEY by hitting a lightweight authenticated endpoint. */
import "dotenv/config";

async function main() {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  console.log("EMAIL_FROM =", from || "(missing)");
  if (!key) throw new Error("RESEND_API_KEY missing");
  const res = await fetch("https://api.resend.com/domains", {
    headers: { Authorization: `Bearer ${key}` },
  });
  console.log("GET /domains status:", res.status);
  const body = await res.text();
  console.log("Body:", body.slice(0, 300));
  // A send-only key returns 401 with name=restricted_api_key — that means the key IS valid, just scoped to sending.
  if (res.status === 401) {
    if (body.includes("restricted_api_key")) {
      console.log("Key is a send-only restricted key — valid for our use (sending emails).");
    } else {
      throw new Error("API key invalid");
    }
  }
  console.log("Resend key VALID");
}

main().catch(e => { console.error("VALIDATION FAILED:", e.message); process.exit(1); });
