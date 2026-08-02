# Responsive audit — 2026-08-02

Viewport tested: 375x812 (mobile) and 1280x720 (desktop), full-page captures.

## Verified good at 375px

| Page | Result |
| --- | --- |
| `/` Dashboard | New app bar with hamburger renders; all panels stack to one column; KPI tiles 2-up; 7-day chart fits |
| `/inbox` | Header, tabs, empty state fine |
| `/analytics` | All cards stack 2-up, funnel bars fit |
| `/products` | Card stacks, field pairs 2-up |
| `/lookup` | Form fields full width, fine |
| `/imports` | Stat grid 2-up, fine |
| `/templates` | Textareas and variable chips wrap fine |

## Problems found at 375px

1. **`/activity`** — the log table keeps a desktop 3-column row: detail text is
   clipped to `Res...` / `Co...`. Needs a stacked card layout on mobile.
2. **`/inbox` sentiment tab strip** — the sentiment filter row overflows the
   viewport horizontally (OBJECTION tab is cut off). Needs horizontal scroll or wrap.
3. **`/leads`** — filter buttons (`ANY SCORE`, `ANY SOURCE`, `ANY STAGE`,
   `NEWEST FIRST`) render as a cramped 2x2 grid; workable but tight. Search input
   and list rows are OK.
4. **`/pipeline`** — stages stack vertically which is correct, but each stage's
   long company names truncate hard and empty stages leave large blank blocks.
   Acceptable, low priority.

## Notes

- Mobile app bar: hamburger (44px touch target) + red square + active page name
  + inbox badge button that only appears when there are open replies and the
  user is not already on `/inbox`.
- Drawer closes on nav item tap via `setOpenMobile(false)`.
- Sidebar nav rows are `h-11` on mobile, `h-10` on desktop for touch comfort.

## Second pass — fixes applied and re-verified at 375px

| Fix | File | Result |
| --- | --- | --- |
| Activity rows stack (meta line above full detail) below `sm` | `pages/ActivityPage.tsx` | Detail text now fully readable, no truncation |
| Inbox sentiment strip scrolls horizontally instead of overflowing | `pages/InboxPage.tsx` | Strip stays inside the viewport, scrolls sideways |
| Leads toolbar becomes 2x2 full-width grid with `h-10` targets | `pages/LeadsPage.tsx` | Search full width on its own row, four selects 2-up |
| `PageHeader` actions stretch to fill row on mobile | `components/leadline/SwissBits.tsx` | Buttons no longer slivers; title drops to `text-2xl` |

Remaining low-priority item: `/pipeline` empty stages leave tall blank blocks
on mobile. Cosmetic only, left as-is.
