# Self-Hosting LeadLine

**Author:** Manus AI
**Date:** 03 August 2026
**Applies to:** `leadgen-machine` at checkpoint `3f7869ef`

---

## What this document is

This is a self-hosting guide written against the actual code in this repository rather than against
the generic template it started from. Every command below was run in the project directory, and every
platform dependency named here was found by reading the source, not inferred from the stack. Where a
feature will break outside Manus, this document says so plainly and gives the size of the work needed
to replace it, because the honest answer to "can I self-host this?" is *yes, but four subsystems need
substitutes, and one of them is not a small job.*

---

## The short version

The application is an ordinary Node process. `pnpm build` produces a single bundled server at
`dist/index.js` plus static assets at `dist/public`, and `pnpm start` runs it. That part is genuinely
portable and was verified during the writing of this guide:

```
dist/public/index.html                  368.31 kB │ gzip: 105.79 kB
dist/public/assets/index-PGx6_5xm.css   135.71 kB │ gzip:  21.32 kB
dist/public/assets/index-DXuq1Ivg.js  1,517.07 kB │ gzip: 390.54 kB
dist/index.js                             389.3 kB
```

What is *not* portable is the set of managed services the template wires in for free. The server reads
them through `server/_core/env.ts`, which exposes exactly six values, two of which point at Manus
infrastructure:

```ts
export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
};
```

`forgeApiUrl` and `oAuthServerUrl` are the two that matter. Eleven files reach through them.

---

## What breaks when you leave the platform

I traced every consumer of the two Manus-bound settings. The table separates what genuinely breaks
from what merely looks like it might, because several template subsystems are present in the codebase
but never called by this application.

| Subsystem | Used by LeadLine? | Effect off-platform | Replacement effort |
|---|---|---|---|
| **Manus OAuth login** | Yes — the only auth path | Nobody can sign in at all | Substantial; see below |
| **Google Places proxy** | Yes — verified lead discovery | Verified discovery stops working | Small: your own Places key |
| **Owner notifications** | Yes — 10 call sites | Alerts silently stop | Small: reuse Resend |
| **Heartbeat cron** | Yes — 3 scheduled routes | Follow-ups, import and bulk queues never fire | Small: system cron |
| **Manus built-in LLM** | Yes — one of four providers | That provider drops out; the other three still work | None required |
| **S3 storage helpers** | No callers | Nothing breaks | None |
| **Image generation** | No callers | Nothing breaks | None |
| **Voice transcription** | No callers | Nothing breaks | None |
| **Data API** | No callers | Nothing breaks | None |
| **Map component** | Not imported by any page | Nothing breaks | None |

That last block is worth noting before you start: four of the template's integrations are dead weight
in this project, so you can ignore `server/_core/imageGeneration.ts`, `voiceTranscription.ts`,
`dataApi.ts`, `server/storage.ts` and `client/src/components/Map.tsx` entirely.

### Authentication is the real cost

This is the one that decides whether self-hosting is worth it for you. There is no username-and-password
path in the codebase — the only way a user becomes a user is by completing Manus OAuth. The flow spans
four files: `client/src/const.ts` builds the portal URL and mints a CSRF nonce, `server/_core/oauth.ts`
handles the callback, `server/_core/sdk.ts` exchanges the code and signs the session cookie, and
`server/_core/context.ts` turns that cookie into `ctx.user` for every tRPC call.

The exchange calls Manus-specific RPC endpoints:

```
/webdev.v1.WebDevAuthPublicService/ExchangeToken
/webdev.v1.WebDevAuthPublicService/GetUserInfo
/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt
```

Those will not answer for a self-hosted deployment. Replacing them means swapping in a different
identity provider — Auth0, Clerk, GitHub OAuth, or your own email-and-password implementation — and
rewriting `sdk.ts` so `authenticateRequest` still returns a `User` row with a stable `openId`. The
good news is that the seam is clean: `createContext` only cares that `authenticateRequest` resolves to
a user, so everything downstream of it is untouched. The rest of the app never learns which provider
authenticated the request. Budget a focused half-day, and note that existing users are keyed by
`openId`, so you will want to migrate that column rather than let people re-register into empty accounts.

### Scheduled work needs an external trigger

Three cron endpoints are registered in `server/_core/index.ts`:

```ts
app.post("/api/scheduled/followups", handleScheduledFollowups);
app.post("/api/scheduled/importResearch", handleScheduledImportResearch);
app.post("/api/scheduled/bulkActions", handleScheduledBulkActions);
```

These are plain HTTP POST handlers, which is convenient — Manus Heartbeat was only ever calling them
on a timer. Any scheduler can do the same. The catch is that `authenticateRequest` currently
authenticates cron callers through a Manus-signed JWT carrying a `task_uid`, so a bare `curl` will be
rejected. You will need a shared-secret header check on these three routes as part of the auth rewrite.
Once that is in place, a host crontab is sufficient:

```cron
*/15 * * * * curl -fsS -X POST -H "X-Cron-Secret: $CRON_SECRET" http://localhost:3000/api/scheduled/followups
*/5  * * * * curl -fsS -X POST -H "X-Cron-Secret: $CRON_SECRET" http://localhost:3000/api/scheduled/importResearch
*/5  * * * * curl -fsS -X POST -H "X-Cron-Secret: $CRON_SECRET" http://localhost:3000/api/scheduled/bulkActions
```

### Verified discovery needs your own Places key

`server/placesDiscovery.ts` opens with an accurate comment: it "uses the built-in Maps proxy (no API key
needed)". Off-platform there is no proxy, so you need a Google Cloud project with Places API enabled and
billing attached, then a rewrite of `makeRequest` in `server/_core/map.ts` to call Google directly with
your key. Only Text Search and Place Details are used, so the surface is narrow. Be aware that Places is
billed per call and verified discovery issues up to ten searches per multi-term query.

### Notifications can reuse email you already have

`notifyOwner` is called from ten places — hot-lead alerts, reply capture, meeting confirmations, and
job-completion notices from the import and bulk queues. It posts to Forge. Since the project already
sends real email through Resend in `server/emailSender.ts`, the cheapest substitute is to reimplement
`notifyOwner` as a Resend send to the owner address. Roughly twenty lines.

---

## What carries over unchanged

The AI pipeline is mostly provider-agnostic already, which is the happiest finding of this audit. Four
providers are configured in `server/aiProviders.ts`, and only one is Manus:

| Provider | Base URL | Self-hostable |
|---|---|---|
| Groq | `https://api.groq.com/openai/v1` | Yes — your own key |
| OpenRouter | `https://openrouter.ai/api/v1` | Yes — your own key |
| Cerebras | `https://api.cerebras.ai/v1` | Yes — your own key |
| Manus built-in | `BUILT_IN_FORGE_API_URL` | No |

The router already treats providers as a failover chain and skips any without a usable key, so dropping
Manus degrades gracefully rather than crashing. One consequence is worth planning for: the Manus entry
is the only provider offering the `web_search` tool this pipeline was written against. Since the recent
token-budget fix made provider-side search opt-in and nothing currently opts in, this costs you nothing
today — but it does mean the escalation rung is unavailable if you later want it.

Also fully portable: the MySQL schema (17 tables, 12 migrations under `drizzle/`), Resend email
delivery, the Resend inbound webhook at `/api/webhooks/resend`, Companies House and data.gov.in registry
lookups, and the entire React frontend.

---

## Deployment

### Requirements

Node 22, pnpm 10.4.1 (the repo pins `packageManager`), and a MySQL 8 or TiDB instance. The Drizzle
config declares `dialect: "mysql"`, so PostgreSQL is not a drop-in substitute.

### Steps

```bash
git clone <your-repo> leadgen-machine && cd leadgen-machine
pnpm install

cp .env.example .env      # create this from the table below
pnpm db:push              # drizzle-kit generate && drizzle-kit migrate

pnpm build
pnpm start                # serves dist/ on PORT, default 3000
```

Put a TLS-terminating reverse proxy in front of it. This is not optional: `startLogin` writes its CSRF
cookie with the `Secure` and `SameSite=None` attributes, and the session cookie follows the same policy,
so the login round-trip cannot complete over plain HTTP.

A note on ports. `server/_core/index.ts` probes for a free port and will quietly move to `3001` and
beyond if `PORT` is taken. That behaviour is helpful in a sandbox and unhelpful behind a proxy expecting
a fixed port, so make sure the port you configure is actually free at boot.

### Environment variables

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | Yes | MySQL/TiDB connection string |
| `JWT_SECRET` | Yes | Session cookie signing; generate a fresh one, do not reuse |
| `PORT` | No | Defaults to 3000 |
| `NODE_ENV` | Yes | Must be `production` for `serveStatic` |
| `GROQ_API_KEY` | Recommended | Primary free-tier chain |
| `OPENROUTER_API_KEY` | Recommended | Fallback chain |
| `CEREBRAS_API_KEY` | Optional | Requires a paid card |
| `TAVILY_API_KEY` | Yes | Web retrieval for grounding |
| `RESEND_API_KEY`, `EMAIL_FROM` | Yes for email | Outreach sending |
| `RESEND_WEBHOOK_SECRET` | Yes for replies | Verifies the inbound webhook |
| `COMPANIES_HOUSE_API_KEY` | Optional | UK registry lookups |
| `DATA_GOV_IN_API_KEY` | Optional | India registry lookups |
| `GOOGLE_PLACES_API_KEY` | New | You must add this; see the discovery section |
| `CRON_SECRET` | New | You must add this; guards the three scheduled routes |
| `VITE_APP_ID`, `OAUTH_SERVER_URL`, `VITE_OAUTH_PORTAL_URL`, `OWNER_OPEN_ID` | Replaced | Manus OAuth; drop once auth is swapped |
| `BUILT_IN_FORGE_*`, `VITE_FRONTEND_FORGE_*` | Dropped | Manus-only; the Manus provider disappears without them |

Generate new secret values rather than copying the ones currently in the sandbox. Several of those are
placeholder tokens that are rewritten in transit by the platform, so they will not authenticate from
your own infrastructure even if they look valid.

---

## Recommendation

If the goal is escaping the Groq free-tier daily cap, self-hosting is the wrong lever. That cap is
imposed by Groq against your API key, not by the hosting platform, so it follows you. Adding your own
paid Groq key — or letting the router lean on OpenRouter — fixes it without moving anything.

Self-hosting earns its cost when you need data residency, VPC-private networking, a fixed egress IP, or
independence from the platform's lifecycle. Under those conditions the work is real but bounded: about a
day in total, of which authentication is the majority and the other three substitutions are an afternoon
between them.

A middle path is worth considering. Manus supports custom domains and Reserved always-on hosting, which
covers most of what people actually want when they ask about self-hosting, while leaving OAuth, cron,
the Places proxy and notifications working as they are.
