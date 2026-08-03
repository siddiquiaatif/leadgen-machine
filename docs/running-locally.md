# Running LeadLine locally from a GitHub clone

**Author:** Manus AI
**Date:** 03 August 2026

This covers getting the app running on your own machine after `git clone`. It is deliberately separate
from `docs/self-hosting.md`: that document is about *deploying* off-platform and replacing the managed
services. This one is about getting a working dev server in front of you, which is a much shorter job.

Read the "Login will not work locally" section before you start, because it determines how far you can
actually get.

---

## Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node | 22.x | The template is built and tested against 22.13 |
| pnpm | 10.4.1 | Pinned in `package.json` via `packageManager` |
| MySQL or TiDB | 8.x | `drizzle.config.ts` declares `dialect: "mysql"` — Postgres will not work |

Install pnpm through Corepack so the pinned version is used rather than whatever is global:

```bash
corepack enable && corepack prepare pnpm@10.4.1 --activate
```

---

## Step 1 — Install dependencies

```bash
cd leadgen-machine
pnpm install
```

Two things that trip people up here, both verified against this repo:

The project applies a patch to `wouter` (`patches/wouter@3.7.1.patch`). That file **is** tracked in git,
so the patch applies cleanly from a fresh clone — but only if you use pnpm. `npm install` or
`yarn install` will ignore `pnpm.patchedDependencies` and you will get subtle routing bugs.

The build also depends on `vite-plugin-manus-runtime`. Despite the name, it is a public npm package
(currently `0.0.59`) and installs normally without any Manus registry access. No `.npmrc` is needed.

---

## Step 2 — Create `.env`

`.env` is gitignored, so your clone does not have one — this is the main missing piece. Create it at the
project root. The minimum to boot:

```bash
NODE_ENV=development
PORT=3000
DATABASE_URL="mysql://root:password@localhost:3306/leadline"
JWT_SECRET="generate-your-own-long-random-string"
```

Then add whichever capabilities you want to exercise:

```bash
# AI pipeline — Groq alone is enough to start
GROQ_API_KEY=
OPENROUTER_API_KEY=
TAVILY_API_KEY=

# Email (optional locally)
RESEND_API_KEY=
EMAIL_FROM=

# Registry lookups (optional)
COMPANIES_HOUSE_API_KEY=
DATA_GOV_IN_API_KEY=
```

Use your own key values. Several keys as they exist on the platform are placeholders that get rewritten
in transit, so copying them out will not authenticate from your machine.

The server tolerates a missing database at boot — `getDb()` creates the connection lazily and warns
instead of crashing — so a wrong `DATABASE_URL` gives you a running server whose pages fail on query
rather than an obvious startup error. Worth knowing when diagnosing a blank dashboard.

---

## Step 3 — Create the schema

```bash
mysql -u root -p -e "CREATE DATABASE leadline CHARACTER SET utf8mb4;"
pnpm db:push
```

All 12 migrations under `drizzle/` are tracked in git, so this builds the full 17-table schema. Your
database starts empty — leads, products and enrichment data live on the hosted instance and do not come
across with the clone.

---

## Step 4 — Start the dev server

```bash
pnpm dev
```

This runs `tsx watch server/_core/index.ts`, which mounts Vite in middleware mode, so one process serves
both API and frontend at `http://localhost:3000`. Vite's config already allowlists `localhost` and
`127.0.0.1`, so no config change is needed.

If port 3000 is busy the server silently probes upward to 3001 and beyond — check the startup line for
the port it actually chose.

Useful commands while working:

| Command | Purpose |
|---|---|
| `pnpm dev` | Dev server with HMR |
| `pnpm test` | Vitest suite (677 tests) |
| `pnpm check` | Typecheck app and tests |
| `pnpm build && pnpm start` | Production build locally |

`pnpm test` is the best first check that your clone is sound: it needs no database and no API keys, so a
green run confirms the install and patch worked.

---

## Login will not work locally — and what to do about it

Authentication is the one thing you cannot make work by filling in `.env`. Two independent reasons:

The OAuth callback requires HTTPS. `startLogin` in `client/src/const.ts` writes its CSRF nonce cookie
with `Secure; SameSite=None`, and the session cookie uses the same policy. Browsers refuse to store
`Secure` cookies on `http://localhost`, so the nonce is missing when the callback checks it and the
server rejects the login with `invalid oauth state`.

The Manus OAuth app also will not redirect to your machine. `redirectUri` is derived from
`window.location.origin`, so it resolves to `http://localhost:3000/api/oauth/callback`, which is not a
registered redirect for the hosted app.

You have three options, in increasing order of effort.

**Work on the UI without signing in.** Everything that does not need `ctx.user` renders fine. Good
enough for styling and layout work.

**Tunnel with HTTPS.** Run `ngrok http 3000` (or Cloudflare Tunnel) and open the app through the HTTPS
URL. This satisfies the `Secure` cookie requirement. The redirect-URI registration problem remains, so
this alone is usually not sufficient.

**Use the built-in local dev sign-in (recommended).** This is now part of the project — no hand-patching
after each pull. Add one line to `.env`, seed the user, restart:

```bash
echo 'LOCAL_DEV_OPEN_ID="local-dev-user"' >> .env
pnpm seed:dev-user
pnpm dev
```

Reload the page and you are signed in as an admin. On the first authenticated request the server prints a
one-off warning naming the user, so a bypassed session is never silent.

Optional overrides: `LOCAL_DEV_NAME` and `LOCAL_DEV_EMAIL` change the seeded row's display values.
`pnpm seed:dev-user` is idempotent — it upserts on `openId`, so re-running it is safe.

### Why this cannot leak into production

`server/_core/localDevAuth.ts` checks three conditions on every request, and all three must hold:

| Gate | Requirement | Why it matters |
|---|---|---|
| 1 | `NODE_ENV === "development"` | Deployed builds run `NODE_ENV=production` via `pnpm start` |
| 2 | `LOCAL_DEV_OPEN_ID` set and non-empty | Never present in deployed environments |
| 3 | `OAUTH_SERVER_URL` empty | Keeps it inert wherever real OAuth works |

Gate 3 is the subtle one: the Manus sandbox preview also runs with `NODE_ENV=development`, so gates 1 and
2 alone would not be enough there. Requiring OAuth to be *unconfigured* means the bypass only activates
where login is genuinely impossible.

Two further properties: the bypass never overrides a real session (it runs only when
`authenticateRequest` returned no user), and it cannot invent a user — it returns a row the database
supplied, or `null`. Setting `LOCAL_DEV_OPEN_ID` to an unseeded value logs a hint and leaves you signed
out rather than fabricating a session.

`server/localDevAuth.test.ts` pins each gate separately (9 specs). They were mutation-checked: deleting
the `NODE_ENV` and `OAUTH_SERVER_URL` gates turns 3 of them red.

---

## What stays broken locally, regardless

| Feature | Why | Workaround |
|---|---|---|
| Verified lead discovery | Uses the Manus Maps proxy, absent locally | Own Google Places key + rewrite `_core/map.ts` |
| Owner notifications | Posts to Forge | None needed; failures are non-fatal |
| Manus built-in AI provider | Needs Forge credentials | Groq, OpenRouter and Cerebras still work |
| Scheduled follow-ups / queues | Heartbeat is not running | `curl -X POST` the `/api/scheduled/*` routes manually |

None of these stop the app from running. Lead management, AI research and scoring through Groq or
OpenRouter, templates, the pipeline board, analytics and CSV import all work locally once the database is
up and you can authenticate.

See `docs/self-hosting.md` for permanent replacements for the four items above.
