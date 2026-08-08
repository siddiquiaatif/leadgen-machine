# Stored-contact audit (pre-fix pipeline artefacts)

Ran every stored `leads.phone` value through the CURRENT harvester guards to see
which the fixed code would now refuse. 14 rows had a phone; 12 survive, 2 did not.

## Rejected — and the two cases are opposite in kind

| Lead | id | Stored phone | Verdict |
|---|---|---|---|
| boAt (Imagine Marketing Limited) | 870009 | `1705399424` | **Genuine artefact.** Decodes to 2024-01-16T10:03:44Z — a Unix epoch-second value, not a number. Correctly rejected. |
| Rasmussen Group | 720001 | `515.266.5173` | **False rejection — my bug.** Verified live on rasmussengroup.com/contact-us: the company publishes `515.266.5173` (phone) and `515.266.9857` (fax). The IPv4 guard was discarding legitimate US dot notation. |

Earlier note claimed boAt stored `7-9083-510`; the live DB value is `1705399424`.
Both are rejected by the current guards, so both fixes stand, but the DB value is
the epoch one.

## Fixes applied as a result
- Truncated-fragment rule: leading group of exactly one digit rejected (`7-9083-510`).
- New `PHONE_DOTTED_RE` (`\d{3}\.\d{3}\.\d{4}`) admits US dot notation. Safe against
  IPv4 by shape: an octet cannot be four digits, so no address can match. Dotted
  candidates still pass through `looksLikeTimestampOrDate`.

## Data action
Only lead 870009's phone needs clearing. Rasmussen's is real and must be kept —
had I purged on the reject list alone, I would have deleted good data.
