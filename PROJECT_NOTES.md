# AI Lead Generation Machine — Build Reference (internal notes)

## User's full spec (from chat, 2026-07-25)
General-purpose AI-powered B2B lead generation & outreach automation platform, end-to-end from lead discovery to closing. Test later with LoadGo as first product. Reference images: 8-part "Fable 5" carousel showing Find → Research → Score → Outreach → Follow-up → Book Meeting → Pipeline flow.

### 12 Features
1. Product & ICP Setup: product name, description, ICP (industry, company size, job titles, geography).
2. Lead Discovery: search/import from public web sources (business directories, company websites) + CSV upload. Lead stores company name, contact info, source.
3. AI Lead Research: enrich each lead with company background, pain points, ICP relevance via LLM.
4. AI Lead Scoring: Hot/Warm/Cold + numeric score + reasoning summary per lead.
5. Personalized Outreach: AI-generated tailored email, LinkedIn, SMS per lead using research data + product value prop.
6. Sequences & Follow-Up: multi-step with Day 1, Day 3, Day 7 delays; per-step sent/pending/replied status.
7. Meeting Booking: generate meeting request message; status Requested/Confirmed/Completed.
8. Pipeline Kanban: stages exactly New, Researched, Outreach Sent, Follow-Up, Meeting Booked, Closed.
9/10. Analytics dashboard: total leads, score distribution, outreach sent, replies, meetings booked.
11. Automated email alerts to OWNER on: lead replies, meeting confirmed, Hot lead discovered. (Use notifyOwner helper.)
12. Background cron auto-triggers follow-ups on scheduled days, no manual intervention. (Use Heartbeat, handler at /api/scheduled/*, registered in server/_core/index.ts before Vite fallthrough; owner-level cron created via `manus-heartbeat create` CLI after deploy; handler idempotent; auth via sdk.authenticateRequest → user.isCron.)

### Exact label constraints
- Pipeline: New, Researched, Outreach Sent, Follow-Up, Meeting Booked, Closed
- Scores: Hot, Warm, Cold
- Meeting: Requested, Confirmed, Completed
- Sequence: Day 1, Day 3, Day 7
- Channels: email, LinkedIn, SMS

### Style direction
International Typographic Style (Swiss): pristine white canvas, bold RED square accents, crisp BLACK sans-serif type, strict asymmetric grid, fine black divider lines, generous negative space. User knowledge: border-radius 0 everywhere; responsive/adaptive; PWA preferred; unique app name (avoid copyright).

### Key implementation facts
- LLM: `invokeLLM` from server/_core/llm.ts, supports response_format json_schema (strict, additionalProperties:false).
- Alerts: `notifyOwner({title, content})` from server/_core/notification.ts.
- Heartbeat SDK already in server/_core/heartbeat.ts; sdk.ts already has cron support (CRON_OPEN_ID_PREFIX present).
- Cron: 6-field with seconds, UTC. e.g. `0 0 9 * * *` daily 9:00 UTC. Site must be deployed before creating cron.
- Schema created: products, leads, outreach_messages, sequence_steps, activities, app_settings (see drizzle/schema.ts).
- Day offsets: Day 1 = 0d, Day 3 = +2d, Day 7 = +6d after sequence start.
- App name chosen: "Leadline" (unique branding, Swiss-style wordmark with red square).
- Dev URL: https://3000-i5xk101a0kcvndn7vcyt7-c2e64d8c.sg1.manus.computer
