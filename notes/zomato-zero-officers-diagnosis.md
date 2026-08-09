# Why the Zomato extract returned zero named management

Reported from the leads table: the Zomato row expanded to two phones and two
`eternal.com` mailboxes, but MANAGEMENT read "No named person found" — despite the
GLEIF -> CIN -> MCA/Tofler chain being wired and working on other leads.

## Stored state (measured, not inferred)

| Field | Value |
| --- | --- |
| `verifiedExtractStatus` | `done` |
| `degraded` | NULL |
| `error` | NULL |
| `registry` | **NULL** |
| `people` | **0** |
| `verifiedExtractAt` | 2026-08-09 07:12 |
| stored `website` | `https://zomato.com` |

So nothing failed loudly. The run succeeded and the registry chain quietly found
nothing, which is the worst shape of bug to see from the UI: it is
indistinguishable from "this company has no filed officers".

## The data is fully available

`fetchToflerByCin("L93030DL2010PLC198141")` returns **9 filed officers**:

| Name | Designation | DIN |
| --- | --- | --- |
| Deepinder Goyal | Managing Director | 02613583 |
| Deepinder Goyal | CEO | — |
| Akshant Goyal | CFO | — |
| Sanjeev Bikhchandani | Nominee Director | 00065640 |
| Kaushik Dutta | Director | 03328890 |
| Sutapa Banerjee | Director | 02844650 |
| Namita Gupta | Director | 07337772 |
| Aparna Popat Ved | Director | 08661466 |
| Sandhya Sethia | Company Secretary | — |

Plus PAN `AADCD4946L`, incorporation 2010, `secretarial@zomato.com`, paid-up capital
₹965.0 Cr, authorised ₹1,448.6 Cr, last AGM Aug 2025, type Public.

So neither the Tofler adapter nor the officer merge is at fault.

## Defect 1 — GLEIF returns subsidiaries, not the parent

```
resolveViaGleif("Zomato Limited", IN)  -> ambiguous (4 candidates)
    ZOMATO ENTERTAINMENT PRIVATE LIMITED  335800SCQ55XRO43GR86
    ZOMATO PAYMENTS PRIVATE LIMITED       335800R1YR281KJK7I09
    ZOMATO HYPERPURE PRIVATE LIMITED      335800SVD3M137XKYA20
    ZOMATO FOODS PRIVATE LIMITED          335800ENSVJFTY9N9U10

resolveViaGleif("Eternal Limited", IN)  -> resolved
    LEI 335800T4VOF9ETHF8W59, CIN L93030DL2010PLC198141
```

The parent renamed to Eternal Limited, so **no LEI record carries "Zomato" as its
legal name** — only its subsidiaries do. The adapter's refusal to pick among four
candidates is correct behaviour, not the bug: choosing one would attach a
subsidiary's CIN to the parent. But `ambiguous` ended the chain, and the
suffix-stripped retry cannot help because the suffix was never the problem.

The harvested-CIN fallback did not rescue it either: the pages fetched from
`zomato.com/investor-relations` yielded phones and emails but no CIN.

## Defect 2 — the rename was undetectable through the www hop

`corporateHostRedirect` exists precisely to catch this move, and it returned null.
The stored website has no `www`, and the cross-host hop is the SECOND redirect:

```
zomato.com/investor-relations      -> 301 -> www.zomato.com/investor-relations   (same domain)
www.zomato.com/investor-relations  -> 301 -> www.eternal.com/investor-relations  (the move)
```

Judged one hop at a time, the first is correctly "not a host move", so the prober
stopped there. Also measured, for the record — not every path helps:

| Path | First hop |
| --- | --- |
| `/investor-relations` | 301 -> www.eternal.com (the useful one) |
| `/about` | 301 -> www.zomato.com/who-we-are, eventually eternal.com |
| `/investors` | 302 -> /pl/investors (locale, 404) |
| `/contact` | 200, consumer support shell |

## Fixes

1. **Multi-hop probing** (`corporateHostRedirect.ts`): permanent SAME-DOMAIN hops are
   now followed (max 3) instead of being treated as a verdict, since www/https/slash
   canonicalisation is a step on the way to the answer. Cross-host hops are never
   followed further — the first cross-host destination is the claim, and continuing
   past it would let that host redirect us anywhere. Verified: `zomato.com` ->
   `eternal.com`, `nykaa.com` -> null (no false positive).
2. **Renaming-aware resolution** (`registry/nameFromDomain.ts`, new): the corporate
   domain yields candidate legal names, tried against GLEIF only when the name search
   did not resolve AND the domain disagrees with the stored name. GLEIF still
   adjudicates each candidate, so `ambiguous` still refuses to guess. Verified:
   "Eternal", "Eternal Limited" and "Eternal Ltd" all resolve to CIN
   L93030DL2010PLC198141.

Nothing picks a winner out of the earlier ambiguous set. That set contained four
subsidiaries; selecting one would have fabricated an identity and attached the wrong
CIN, which is the exact failure `ambiguous` exists to prevent.

