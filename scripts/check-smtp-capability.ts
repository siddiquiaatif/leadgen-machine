import "dotenv/config";
import { probeMailbox, primaryMxHost } from "../server/smtpProbe";

/**
 * Is real SMTP mailbox verification actually possible from this environment?
 *
 * Outbound port 25 is blocked by most cloud providers. If it is blocked here,
 * the app must keep reporting "domain_only" instead of pretending to verify
 * mailboxes — this script tells us which world we are in, with evidence.
 */
const TARGETS = [
  // Well-known domains with non-Microsoft MX, where a RCPT probe is meaningful.
  "postmaster@gmail.com",
  "hostmaster@cloudflare.com",
  "definitely-not-a-real-user-xyz@gmail.com",
];

async function main() {
  console.log("=== SMTP probe capability check ===\n");

  for (const email of TARGETS) {
    const domain = email.split("@")[1]!;
    const mx = await primaryMxHost(domain);
    const started = Date.now();
    const probe = await probeMailbox(email, 8000);
    const ms = Date.now() - started;
    console.log(`${email}`);
    console.log(`  primary MX : ${mx ?? "(none)"}`);
    console.log(`  result     : ${probe.result}  (${ms}ms)`);
    console.log(`  detail     : ${probe.detail}\n`);
  }

  console.log(
    "Interpretation:\n" +
    "  * 'unsupported' with a timeout/refused detail  -> outbound port 25 is blocked here.\n" +
    "    The app correctly degrades to confidence 'domain_only'.\n" +
    "  * 'mailbox_exists' / 'mailbox_rejected'        -> real mailbox verification works.\n" +
    "  * 'inconclusive'                               -> provider accepts all recipients.\n",
  );
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
