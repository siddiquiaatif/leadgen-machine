# Zomato Limited — why extraction returned no contacts, and what was fixed

Reported 08 Aug 2026: extraction produced two people (both from Wikipedia), no phones
("No phone passed validation"), no emails ("No address found"), website `zomato.com`.

## Root cause: the corporate site moved to another host

Zomato Limited renamed to **Eternal Limited** and moved every corporate page to
`eternal.com`. The consumer brand still answers on `zomato.com`, so nothing looks broken:

| Probe | Result |
|---|---|
| `www.zomato.com/investor-relations` | **301 -> `www.eternal.com/investor-relations`** |
| `www.zomato.com/contact` | 200, 901 bytes, consumer support form, no email/phone/CIN |
| `www.eternal.com/investor-relations` | 200, carries corporate contacts |

Path guessing and sitemap discovery are both scoped to the origin we were given, so the
pipeline never visited the host holding the data. Wikipedia was the only source with
anything to say, which is precisely what the UI showed.

Ground truth available on the relocated host: `shareholders@eternal.com`, corporate
phone lines, and `CIN L93030DL2010PLC198141`.

## Fix: detect permanent cross-host corporate moves

New `server/corporateHostRedirect.ts` probes corporate paths and follows only a
**permanent (301/308) redirect to a different registrable domain**, then treats that
origin as an additional first-party host whose pages are ranked ABOVE the original.

Deliberately narrow, because "follow cross-domain redirects" is otherwise a good way to
import a CDN or consent wall into the grounding set:
- Apex (`/`) redirects are ignored — usually locale or CDN routing.
- 302 is rejected: it is not a claim about permanent location, and it is exactly what
  locale routing emits (`zomato.com/contact-us` -> `/pt/contact-us`).
- Known CDN/social/SaaS destinations are blocklisted.

### Two measurement surprises worth recording

1. **HEAD returns nothing at all** on `www.zomato.com` (curl exits code 000), while GET
   on the same URL returns the 301. The probe uses GET; a redirect has no body anyway.
2. **A self-identifying bot UA is silently dropped** by the same edge tier. With
   `LeadLine/1.0` the request never completes; with an ordinary browser UA the 301 comes
   back immediately. This is why the first live probe reported `move: none`.

Verified live after the fix: the candidate list for Zomato now begins with eleven
`eternal.com` URLs, with `zomato.com` retained behind them. Nykaa correctly reports
`move: none`, confirming the check does not fire on companies that have not moved.

## Still open from this run

- Nykaa's candidate list shows three product-catalogue URLs ranked 3rd-5th
  (`/wellness/...`, `/natural/top-search/jojoba-oil/...`), which waste fetch slots.
- Probe latency is high (~95s for Zomato, ~32s for Nykaa) because dead paths are waited
  out serially per wave; worth bounding.

