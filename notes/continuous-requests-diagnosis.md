# Continuous API calls — diagnosis (09 Aug 2026)

## User report
Screen recording `ScreenRecording2026-08-09at1.30.28AM.mov` submitted with
"Api's are continously getting called need to fix this awell".

## What the recording actually shows (measured, via manus-analyze-video)
- Page open: LeadLine **Lead Record for ZOMATO LIMITED** (lead detail page).
- DevTools **Network** tab open on the right.
- The repeating request is:
  **`badger.build/api/studio/batch?t=<timestamp>`** — firing multiple times per
  second, continuously. User clears the log at 00:01 and it immediately refills.
- UI is completely static: no spinners, no flicker, no re-render churn.

## Critical finding: `badger.build` is NOT this application
- `badger.build` is a **third-party domain**. This app's own API calls all go to
  `/api/trpc/*` on its own origin (`leadg.manus.space`).
- Nothing in this repo references `badger.build`. Confirmed by grep across the
  whole project (see below).
- Therefore the flood in the recording is coming from a **browser
  extension** or another tab injecting into the page — not from LeadLine, and
  not consuming any Gemini/Groq quota.

## What LeadLine's own polling looks like (from .manus-logs/networkRequests.log)
Last 400 log lines, grouped:
```
  67  /api/trpc/auth.me
  55  /api/trpc/leadgen.analytics.overview
  24  /api/trpc/leadgen.inbox.openCount
   1  /api/trpc/leadgen.settings.getAiDiagnostics
   1  /api/trpc/deliverability.stats
```
Interval check on `analytics.overview` timestamps: gaps of 3s, 12s, 15s, 16s,
36s, and multi-minute idle gaps — i.e. **interval polling plus refetch-on-focus**,
not a render loop. A render loop would show sub-100ms spacing.

**However**: 3-second gaps on `analytics.overview` (a heavy aggregate query) and
`auth.me` being the single most requested endpoint are both worth reducing. These
are DB queries, not LLM calls, so they cost no AI quota — but they are wasteful.

## Conclusion
1. The user's reported flood = third-party `badger.build`, outside this app.
2. There IS real (smaller) over-polling in LeadLine worth fixing: `auth.me`,
   `analytics.overview`, `inbox.openCount`.
3. No LLM/AI endpoint is being polled, so **no free-tier request budget is being
   burned** by any of this.

## Polling audit — the cause is NOT an interval (measured from client source)

Grepped every `refetchInterval` in `client/src`. The declared intervals are all
defensible, and critically **none of the three hot endpoints has one**:

| Query | Declared interval | Where |
|---|---|---|
| `inbox.openCount` | 60s | DashboardLayout.tsx:261, Home.tsx:63 |
| `analytics.overview` | **none** | AnalyticsPage.tsx:34, Home.tsx:54 |
| `auth.me` | **none** | _core/hooks/useAuth.ts:19 |
| bulk job progress | 3s active / 15s idle | BulkJobProgress.tsx:73 |
| import job progress | 4s while job open | BulkImportDialog.tsx:115 |

So the repeat counts above are **not interval polling** — they are refetch on
remount and on window focus. React Query's default `staleTime` is 0, so every
cache read is already stale: each route change remounts DashboardLayout/Home and
refires their queries, and every tab focus refires all mounted queries. The
recording shows repeated navigation and DevTools focus switching, which accounts
for the counts.

This corrects my earlier statement to the user that `analytics.overview` polls
"every 3 seconds". It does not poll at all. The 3s gap was two different mounts
3s apart, not a 3s timer.

Fix therefore is `staleTime` on the read-mostly aggregates (not lowering an
interval that does not exist), leaving the genuinely live job-progress polls
alone since those track a running job and must stay fresh.

## Resolution (implemented + verified)

### staleTime applied to read-mostly aggregates
- `Home.tsx`: `analytics.overview` 30s, `leads.list` 15s, `analytics.activities`
  30s, `inbox.openCount` 60s, `deliverability.stats` 60s
- `DashboardLayout.tsx`: `inbox.openCount` 60s

Job-progress polls deliberately untouched — they track live work and must stay
responsive. Mutations already call `.invalidate()`, so a staleTime window cannot
make the dashboard show stale figures after a user action; only idle
remount/focus refetches are suppressed.

### Quota key prompt — the "Add your API key" that would not clear
Old gate was `anyQuotaRefusalToday && rowFailed`: a **day-wide** counter, so one
refusal anywhere made every failed row advertise the prompt for the rest of the
day, and adding a key could not clear it. It was also annotating a *stored*
failure — Zomato failed under Groq/OpenRouter exhaustion before the Gemini rung
existed, so that text is history presented as a live instruction.

New gate (`shouldPromptForKey` in `QuotaKeyPrompt.tsx`) requires BOTH:
1. THIS lead's stored failure text matches a quota shape (`isQuotaFailure`)
2. The tenant has no key of their own (`ownKeyConfigured === false`)

`ownKeyConfigured` comes from `getOwnUserSettingValue`, a new db helper reading
ONLY the tenant's own row with no global/env fallback. This distinction is the
whole point: `getUserSetting` falls back to the global row, so using it here
would have returned the platform key and reported "you already have a key" for
every user, suppressing the prompt universally — the opposite failure.

5 regression tests in `server/quotaPromptKeyAware.test.ts`, including one
asserting the absence of the old day-wide behaviour.

### Not a defect: the masked key preview
`getGeminiKey` resolves tenant -> global -> platform env and masks whatever it
finds, by design — it answers "will AI calls work for me?" not "did I paste a
key?". The user's `****rkbg` is the platform key; their tenant row is blank.
Groq/OpenRouter panels behave identically. Left as-is, but this is precisely why
the user believed keys were saved while the table still demanded one.

### Follow-up: key ownership now labelled in Settings
Since the masked preview cannot itself be "fixed" without breaking its purpose,
all three key getters (`getGeminiKey`, `getGroqKey`, `getOpenRouterKey`) now
additionally return `ownKey: boolean`, computed via `getOwnUserSettingValue`.
Settings labels each masked key as the tenant's own or platform-supplied, and
hides Clear for a platform key (there is nothing of the user's to clear).

## Stale esbuild error on server/db.ts (recurring, NOT a real error)

The dev-server panel intermittently reports:
`server/db.ts:872:0: ERROR: Unexpected "}"`

Verified stale on 09 Aug 2026, four independent ways:
- Error timestamps predate or equal the last `db.ts` mtime; no error emitted after
  the final edit landed.
- `tsc --noEmit`: 0 errors.
- `npx esbuild server/db.ts --loader=ts`: parses, exit 0.
- `tsx -e "import('./server/db.ts')"`: imports successfully, 74 exports.

Cause: a multi-hunk patch leaves the file briefly partial on disk; the watcher
transforms it mid-write and the failed transform line persists in the panel even
though every later transform succeeds.

Action: ignore, or clear with `webdev_restart_server`. Do NOT "fix" db.ts braces
in response to it — the file is balanced and importable.
