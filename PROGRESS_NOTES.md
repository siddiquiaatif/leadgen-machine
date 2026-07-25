# Progress Notes (Phase 11 — bulk actions, reply inbox, template manager)

## BACKEND DONE
- Schema: `replies` + `emailTemplates` tables created & migration applied via SQL.
- `server/templateEngine.ts`: DEFAULT_TEMPLATES (initial_email/followup_day3/followup_day7), TEMPLATE_VARIABLES ({{contactName}},{{companyName}},{{productName}},{{valueProp}},{{senderName}},{{painPoint}}), renderTemplate, getTemplateForUser, listTemplatesForUser, saveTemplateForUser, resetTemplateForUser, varsFromLead.
- `server/aiEngine.ts`: generateReplySuggestion(product, lead, replyBody, channel) → { sentiment, suggestedResponse }.
- `server/inboxTemplatesRouter.ts`: inboxRouter (list/capture/regenerate/setStatus/openCount), templatesRouter (list/save/reset/preview), bulkRouter (moveStage/remove).
- `server/leadgenRouter.ts`: wired `inbox`, `templates`, `bulk` sub-routers; added `research.runBulk` (max 15) and `sequences.startBulk` (max 10, skips existing) via new shared helper `startSequenceForLead` (refactored out of sequences.start).
- TS compiles clean. Old vite PipelinePage error in logs is STALE (file exists).

## REMAINING (frontend + tests)
1. LeadsPage: row checkboxes + select-all + bulk toolbar (Research, Start Sequence, Export selected, Move stage, Delete).
2. New InboxPage (/inbox): reply list w/ sentiment badge, capture dialog (pick lead, channel, paste body), AI suggestion with copy button, mark handled, regenerate. Nav item with openCount badge.
3. New TemplatesPage (/templates): 3 editors w/ variable chips, live preview (templates.preview), save/reset. Nav item.
4. Wire templates into email sending: markSent + cron followups should use getTemplateForUser when customized (fallback: existing AI-generated body). templateKey mapping: step 1=initial_email, Day 3=followup_day3, Day 7=followup_day7.
5. Vitest: server/inboxTemplates.test.ts (capture+suggestion mocked AI, template save/render/reset, bulk moveStage/remove, runBulk, startBulk skip-existing). Pattern: createCaller(ctx as never), vi.hoisted mocks; must mock emailSender.
6. Update todo.md, run pnpm test, screenshots (/leads, /inbox, /templates), checkpoint, deliver.

## Key facts
- RESEND key send-only restricted; EMAIL_FROM=onboarding@resend.dev unless custom domain; delivery only to owner address until domain verified.
- activities.type is varchar(100) free-form.
- Routes registered in client/src/App.tsx; nav in client/src/components/DashboardLayout.tsx.
