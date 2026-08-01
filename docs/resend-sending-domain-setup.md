# Verifying a Sending Domain in Resend

**Prepared for LeadLine — AI Lead Generation Machine**
Author: Manus AI · Date: 01 August 2026

---

## Why This Is the Last Blocker on Real Outreach

Every other part of the outreach pipeline in LeadLine is already live: the AI writes the message, `server/emailSender.ts` posts it to the Resend API, and the send is logged to the lead's activity timeline. What is missing is *permission to send on behalf of your own domain*.

Your project is currently configured with the shared Resend sandbox identity:

| Variable | Current value | Effect |
|---|---|---|
| `RESEND_API_KEY` | Set (send-only restricted key) | Authorized to send, cannot manage domains via API |
| `EMAIL_FROM` | `onboarding@resend.dev` | **Can only deliver to your own Resend account address** |

`onboarding@resend.dev` is Resend's shared testing sender. Resend deliberately restricts it so that unverified accounts cannot send to arbitrary strangers. This is exactly the restriction the app surfaces today when an outreach email is attempted against a real prospect:

> Email delivery blocked: your Resend account can currently only send to your own address. Verify a sending domain at resend.com/domains and set EMAIL_FROM to that domain to email leads.

When that happens the outreach is not lost — the app falls back to `delivery = "manual"`, stores the drafted message, and marks the lead as contacted so you can copy the text and send it yourself. But nothing reaches the prospect's inbox automatically. Verifying a domain removes the restriction permanently, and it is also what makes Gmail and Outlook trust your mail rather than filing it as spam [1].

---

## What You Need Before Starting

You need a domain you control and can edit DNS records for — for example the domain behind your company website. If you do not own one yet, buy one from a registrar such as Cloudflare or Namecheap first; a `.com` or `.in` costs roughly ₹800–1,200 per year [2].

You also need access to that domain's **DNS management** screen. This is wherever the domain's nameservers live, which is not always where you bought it. Common locations are the Cloudflare dashboard, GoDaddy's "DNS Management", Hostinger's "DNS Zone Editor", or your web host's cPanel under "Zone Editor".

---

## Step 1 — Add the Domain in Resend

Sign in at [resend.com](https://resend.com) with the same account that owns the API key already wired into this project, then open the [Domains page](https://resend.com/domains) and click **Add Domain**.

When Resend asks for the domain name, **enter a subdomain rather than your root domain**. If your company site is `acmetraders.co.in`, enter something like `outreach.acmetraders.co.in` or `mail.acmetraders.co.in`.

This one decision matters more than it looks. Sending reputation is tracked per sending domain. If cold outreach goes out from your root domain and a batch gets marked as spam, that damage lands on the same domain your invoices, password resets, and staff email use. Isolating outreach on a subdomain quarantines the risk, which is why Resend explicitly recommends it [3]. You can add more subdomains later; each is verified independently.

Then choose the **region** closest to your recipients. For India-focused outreach the Asia-Pacific region is the right pick. Leave the optional custom Return-Path field alone — the default `send.<your-domain>` is fine.

---

## Step 2 — Copy the DNS Records Into Your DNS Provider

After the domain is created, Resend shows a **Records** tab listing the DNS entries you must publish. You will typically get three, and each one does a specific job:

| Record | Type | Purpose |
|---|---|---|
| DKIM key (`resend._domainkey`) | `TXT` | Publishes the public key that cryptographically proves each message really came from you and was not altered in transit [1] |
| SPF sender policy (`send`) | `TXT` | Declares that Resend's servers are authorized to send mail for this domain [1] |
| Bounce feedback (`send`) | `MX` | Lets receiving servers return bounce and complaint reports to your domain [1] |

In your DNS provider, create each record exactly as shown. Three practical cautions, in the order people usually get caught by them:

**Copy and paste every value — never retype it.** The DKIM value is a long base64 public key. A single wrong character means verification silently fails and you will have no idea why. Resend states outright that the records must match exactly what it generated [3].

**Watch how your provider handles the host/name field.** Most providers append the domain automatically, so if Resend shows `resend._domainkey.outreach.acmetraders.co.in`, you usually enter only `resend._domainkey.outreach`. Some providers instead want the full name. If in doubt, add the record, save, and then check what the provider displays back to you — it should read as the full intended hostname, not a doubled-up one like `...outreach.acmetraders.co.in.acmetraders.co.in`.

**If you use Cloudflare, set these records to "DNS only" (grey cloud), not proxied.** Proxying breaks mail records.

If you already have an SPF record for this exact hostname, do not add a second one — a hostname may carry only one SPF record. Merge Resend's `include:` directive into the existing record instead.

---

## Step 3 — Verify and Wait

Back in Resend, click **Verify DNS Records**. The status will move through `not_started` → `pending` → `verified`.

Verification usually completes within about 15 minutes, though DNS propagation can occasionally take up to 72 hours [3]. If it is still pending after a while, check whether your records are publicly visible using Resend's [dns.email](https://dns.email/) lookup tool before changing anything — most "it isn't working" cases are simply propagation delay, not a mistake. If nothing is visible after 72 hours, fix the record and use **Restart verification** [3].

Two statuses are worth recognizing if you see them later: `temporary_failure` means a previously verified record stopped resolving and Resend is retrying for 72 hours, and `failed` means it gave up. Both almost always mean a DNS record was edited or deleted [1].

---

## Step 4 — Point LeadLine at the New Domain

Once Resend shows **verified**, tell me the address you want outreach to come from and I will update the `EMAIL_FROM` secret for both the dev and published environments. Use a real, human-looking sender on the verified subdomain, for example:

```
Aatif Siddiqui <aatif@outreach.acmetraders.co.in>
```

The display-name form is worth using. A bare address looks automated; a named sender materially improves both open rates and the odds a reply actually reaches you. The address itself does not need a real mailbox to *send*, but replies will bounce unless it does — so either use an address that receives mail, or set a `Reply-To` on a mailbox you monitor. Given that the entire point of this app is booking conversations, an address you can actually receive replies at is strongly preferable.

I will then send one live test to an address you nominate and confirm from the Resend logs that it was accepted and delivered.

---

## Step 5 — Add DMARC, Then Warm Up

With the domain verified you are already passing SPF and DKIM [4]. The remaining step is DMARC, which tells receiving servers what to do when a message *fails* those checks, and protects your domain from being spoofed by others.

Add a `TXT` record on the `_dmarc` host of your sending domain, starting deliberately permissive:

```
v=DMARC1; p=none; rua=mailto:dmarc@acmetraders.co.in
```

`p=none` means "report, but do not block". Run it for a few weeks, confirm from the aggregate reports that your legitimate mail is passing, and only then tighten to `p=quarantine` and eventually `p=reject` [4]. Jumping straight to `reject` before you have visibility is the classic way to silently block your own email.

> An email must pass either SPF or DKIM checks (but not necessarily both) to achieve DMARC compliance and be considered authenticated. A message fails DMARC if both SPF and DKIM fail on the message. [4]

Finally, resist the urge to send 500 emails on day one. A brand-new sending domain has no reputation, and a sudden volume spike is itself a spam signal. Ramp up over two to three weeks — roughly 10–20 emails a day in week one, doubling each week if bounces stay low and nobody marks you as spam. Keep bounces under about 2%: LeadLine's verified-extraction step already screens out invalid and undeliverable addresses before they are ever queued, which is precisely what protects this number.

---

## Quick Reference

| Stage | Where | What to do |
|---|---|---|
| 1 | resend.com/domains | Add Domain → enter a **subdomain** → pick nearest region |
| 2 | Your DNS provider | Publish the DKIM `TXT`, SPF `TXT` and bounce `MX` records, copy-pasted exactly, unproxied |
| 3 | resend.com/domains | Click Verify DNS Records; expect ~15 min, allow up to 72 h; check with dns.email |
| 4 | Tell me the address | I update `EMAIL_FROM` in dev + production and run a live test send |
| 5 | Your DNS provider | Add `_dmarc` `TXT` with `p=none`, then tighten later; warm up sending volume gradually |

---

## References

[1] [Managing Domains — Resend Documentation](https://resend.com/docs/dashboard/domains/introduction)
[2] [Add a Domain — Resend Documentation](https://resend.com/docs/add-a-domain)
[3] [Add a Domain: verification steps and DNS requirements — Resend Documentation](https://resend.com/docs/add-a-domain)
[4] [DMARC — Resend Documentation](https://resend.com/docs/dashboard/domains/dmarc)
