# Officer page layouts — measured ground truth

Probed live via Jina Reader, 2026-08-08. These four samples define what the
deterministic officer harvester must handle.

## 1. Nykaa — bare name/title alternation (no markdown structure)

`nykaa.com/board-of-directors`, 2,921 bytes. Plain lines, no headings, no links:

```
Board Of Directors
Falguni Nayar
Executive Chairperson,
Managing Director
and Chief Executive Officer
Sanjay Nayar
Non-Executive Director
Adwaita Nayar
Executive Director
```

Two hard facts:
- **Name and title are separate lines**, alternating. No delimiter, no markup.
- **A single person's title can span three lines** (Falguni Nayar). A naive
  "next line is the title" rule truncates to "Executive Chairperson," and
  loses "Managing Director and Chief Executive Officer".

## 2. Infosys — markdown headings, title BELOW the name

`infosys.com/about/management-profiles.html`, ~29KB:

```
## Executive Member of the Board
![Image 22: Salil Parekh](...)
#### Salil Parekh
Chief Executive Officer & Managing Director
[Read Bio](...)
```

Facts:
- Name is an `####` heading; title is the plain line after it.
- An **image alt text repeats the name** (`Image 22: Salil Parekh`) — a
  name-first matcher will double-count unless image lines are skipped.
- `## Lead Independent Director` is a **section heading**, and D. Sundaram
  beneath it has NO title line of his own — the title lives in the section
  header. So section context matters, but conflating section headings with
  per-person titles would assign "Independent Directors" (plural) as a title.
- `CEO Designate` — a real title, but the person is NOT yet CEO. Any claim of
  currency has to preserve the exact wording rather than normalise to "CEO".

## 3. Zoho — no such page

`zoho.com/leadership.html` → `Title: Zoho - Page Not Found`. Confirms the
soft-404 guard is load-bearing, not defensive.

## 4. Freshworks — Jina returns a tracker pixel

`freshworks.com/company/leadership/` → 166 bytes,
`Title: https://match.adsrvr.org/track/cmf/google`, body "A 1x1 image, likely
be a tacker probe". Jina followed an ad-tracker redirect instead of the page.

This is a **third failure mode** distinct from soft-404 and from short blocked
pages: HTTP 200, plausible-looking title, real body, wrong document entirely.
The 400-char floor happens to catch this one (166 bytes), but only by luck.

## Design consequences

1. Cannot rely on markdown structure — must work on bare alternating lines.
2. Must accumulate multi-line titles until the next name-like line.
3. Must skip image lines, link lines, and nav lines.
4. Title detection must use a closed vocabulary; name detection must be
   structural (capitalised word sequence) since names are unbounded.
5. Recall-only: emit candidates for the LLM to confirm, never assert.
