# Self-Hosting LeadLine Without Manus

This document is the result of an audit of the actual codebase (approximately 36,700 lines of TypeScript across `server/`, `client/`, `shared/` and `drizzle/`), not a generic checklist. It lists every dependency on Manus-provided infrastructure, what each one would need to be replaced with, and an honest assessment of the effort and the risks.

## Summary

The application itself is a standard, portable Node.js stack: React 19 on the frontend, Express 4 with tRPC 11 on the backend, Drizzle ORM against MySQL. None of that is proprietary. Everything Manus-specific is confined to eight small modules totalling roughly **1,640 lines**, of which only around **1,000 lines** genuinely need replacing.

The honest headline is this: **replacing the hosting, database, auth, cron and notification pieces is routine work. Replacing the AI layer is the real project**, because the extraction quality depends on a web-search-grounded LLM, and that grounding is the hard part to reproduce.

## What actually depends on Manus

| Dependency | Where | Used for | Replacement difficulty |
|---|---|---|---|
| LLM proxy (`server/_core/llm.ts`) | `aiEngine.ts`, `verifiedExtraction.ts`, `contactEnrichment.ts` | All AI: research, verified extraction, contact enrichment, scoring | **Hard** — see below |
| Google Maps proxy (`server/_core/map.ts`) | `placesDiscovery.ts` | "AI Discover" — finding real businesses via Places | Easy (own Google key) |
| OAuth / session SDK (`server/_core/sdk.ts`, `oauth.ts`) | Login, `protectedProcedure` | User authentication | Moderate |
| Heartbeat cron (`server/_core/heartbeat.ts`) | Bulk jobs, imports, follow-ups | Background job draining | Easy |
| Owner notifications (`server/_core/notification.ts`) | `bulkQueue.ts`, `importQueue.ts`, `leadgenRouter.ts` | Job-completion pings | Easy |
| Managed MySQL (`DATABASE_URL`) | Everything | Data | Easy |
| Managed hosting + domain | — | Serving the app | Easy |
| S3 storage (`server/storage.ts`) | **Nothing currently** | — | Can be deleted |

Two useful findings from the audit. First, `server/storage.ts` and `_core/imageGeneration.ts` are **not called anywhere** in application code, so file storage and image generation are not actually dependencies despite being wired into the template. Second, all the company-registry lookups (UK Companies House, India data.gov.in, France, Norway, Finland, Czechia) already call the official government APIs **directly** with your own keys — those are entirely independent of Manus and need no changes at all.

## The AI layer: the one genuinely hard part

This deserves detail because it is where a naive migration goes wrong.

All four AI call sites request the model `gemini-3-flash-preview`, and — critically — four of them pass `tools: [{ type: "web_search" }]`. The extraction pipeline does not just ask a model what it remembers about a company; it asks a model that can **search the live web** and then verifies the results. That grounding is why the output includes real source attributions like "Technopark Official Directory" and "MCA filings".

A plain OpenAI or Anthropic API key **will not reproduce this**. Those APIs accept your prompt but have no built-in web search in the same shape, so the model will answer from training data — producing plausible-looking but stale or invented company details. Given this application's entire value proposition is *verified* data, silently losing grounding would be the worst possible outcome: the pipeline would keep succeeding while quietly getting less truthful.

Options, roughly in order of fidelity:

> **Gemini API direct** (`generativelanguage.googleapis.com`) with the Google Search grounding tool. This is the closest match — same model family, genuine web grounding. Requires rewriting `_core/llm.ts` to Gemini's request/response shape, including how grounding metadata is returned.

> **OpenAI or Anthropic plus a separate search API** (Brave, Tavily, Serper, Exa). You perform the search yourself, feed results into the prompt as context, and keep the existing "cite your source" prompt structure. More moving parts and more cost per lead, but provider-agnostic.

> **Self-hosted open model** (Llama, Qwen, Mistral via Ollama or vLLM). Cheapest per call and fully private, but you must build the search-and-feed layer yourself, and extraction quality on this kind of structured, factual task will likely drop noticeably. Realistically this needs prompt re-tuning and re-validation against your existing leads.

Whichever you pick, `_core/llm.ts` is the only file that changes — it exposes a single `invokeLLM()` function that the rest of the code calls. That is a genuinely clean seam. Budget time for **re-validating extraction quality**, not just for making the calls compile.

## The rest, briefly

**Authentication.** Manus OAuth currently mints sessions and provides `ctx.user`. The session cookie logic in `_core/cookies.ts` and `context.ts` is ordinary JWT work and can stay. You would replace `sdk.ts`'s OAuth exchange with a standard provider — Google OAuth directly, or Auth.js / Clerk / Lucia. The `user` table already has `openId` and `role` columns, so the schema needs no change; you just populate `openId` from the new provider. Note that existing users are keyed by their Manus `openId`, so plan a mapping if you want current logins preserved.

**Cron.** Three endpoints already exist and are plain HTTP POSTs: `/api/scheduled/followups`, `/api/scheduled/importResearch`, `/api/scheduled/bulkActions`. Any scheduler can call them — system `cron` with `curl`, GitHub Actions, or a `node-cron` process inside the app. Delete `heartbeat.ts` and its registration calls. Add a shared-secret header so the endpoints are not publicly triggerable, which the Manus version handled implicitly.

**Notifications.** `notifyOwner()` is called in three places and already degrades gracefully — it returns `false` rather than throwing when the service is unreachable. Swap the body for email via Resend (already integrated for outreach), Slack, or Telegram. Roughly a 20-line change.

**Database.** Standard MySQL 8 via `mysql2`. Any MySQL host works — self-managed, PlanetScale, RDS, or a Docker container. Point `DATABASE_URL` at it and run `pnpm db:push`. Export your existing 70 leads first with `mysqldump`.

**Hosting.** `pnpm build` already produces a portable bundle (Vite for the client, esbuild for the server, output in `dist/`), and `pnpm start` runs it. It is a single Node process, so a small VPS, Docker container, Fly.io, Render or Railway all work. Note the app expects to bind a port from the environment — do not hardcode it.

## Minimum viable setup

A realistic small-scale deployment:

| Component | Choice | Rough monthly cost |
|---|---|---|
| Server | 2 GB VPS (Hetzner, DigitalOcean) | 5–12 USD |
| Database | MySQL on the same VPS, or managed | 0–15 USD |
| LLM | Gemini API, pay per use | Usage-dependent |
| Google Places | Own API key | Usage-dependent, has free tier |
| Email | Resend (already used) | 0 on free tier |
| Domain | Any registrar | ~1 USD |

The two usage-based lines are the ones to watch. Verified extraction makes multiple grounded LLM calls per lead, so cost scales with how aggressively you extract — this is worth measuring on a small batch before running bulk jobs.

## Sequence I would suggest

Do this incrementally, verifying at each step, rather than as one big-bang migration.

1. Export the database and get it running against your own MySQL. Confirm the app boots and your 70 leads are intact.
2. Replace the LLM layer and **validate extraction quality against leads you already have good data for**. This is the step that determines whether the project is viable, so do it early rather than last.
3. Replace Google Maps with your own Places key and test "AI Discover".
4. Replace auth. Plan the `openId` mapping if preserving existing accounts matters.
5. Replace cron with external scheduling plus a shared-secret guard, and confirm bulk jobs still drain with the browser closed.
6. Replace `notifyOwner`. Delete the unused `storage.ts` and `imageGeneration.ts`.
7. Build, deploy, run the test suite (534 tests, all currently passing) against the new configuration.

## What I would flag before you commit

The test suite is a real asset here — 534 tests covering the queue logic, registry adapters and extraction paths — and it will catch most migration regressions in the plumbing. But note that the AI calls are **mocked** in those tests. A green suite after swapping LLM providers proves the code still works; it does **not** prove extraction quality held up. That needs manual comparison against known-good leads.

Also worth weighing: the current quota block is an account-level limit, not a permanent removal of access. Self-hosting is a sound long-term move for control, cost and data ownership, but if the immediate goal is just unblocking extraction, resolving the account limit through Manus support is a much shorter path than a migration.
