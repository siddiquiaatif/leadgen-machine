# Progress Notes (Phase 9 — 4 new features)

## Status as of now
All four features CODE-COMPLETE, tests written (server/newFeatures.test.ts), NOT yet run.

1. **Verified enrichment (Feature 14)** — DONE
   - aiEngine.ts researchAndScoreLead now returns `inferredJobTitle` (added to JSON schema + prompt rule 7)
   - runResearchAndScore saves `jobTitle: lead.jobTitle || r.inferredJobTitle || undefined`
   - discoverVerified auto-runs research on each freshly inserted places lead, returns `enriched` count
2. **Real email via Resend (Feature 15)** — DONE
   - server/emailSender.ts: isEmailConfigured(), sendEmail({to,subject,text}), splitSubject(). Uses RESEND_API_KEY + EMAIL_FROM (secrets already provided by user, key validated earlier - send-only restricted key)
   - markSent: email channel + lead.email + configured → sendEmail; failure throws BAD_REQUEST "Email delivery failed"; returns {ok, delivery: "resend"|"manual"}
   - scheduledFollowups.ts cron: sends real email per due step when configured, logs "(delivered by email to X)"
3. **CSV export (Feature 16)** — DONE
   - leads.exportCsv query returns {csv, count}; 19 columns incl. research notes; CRLF; proper quoting
   - LeadsPage Export button → blob download `leads-export-YYYY-MM-DD.csv`
4. **Filters/sorting (Feature 17)** — DONE
   - LeadsPage: extractRating() parses "rating X.Y" from sourceDetail
   - New toolbar: source filter (places/web_search/csv_import/manual), rating filter (3/3.5/4/4.5+), sort (newest/score/rating/company)
   - New Rating column with star icon (hidden below lg)

## Remaining steps
- [ ] Run `pnpm test` — fix any failures (newFeatures.test.ts mocks db/aiEngine/placesDiscovery/emailSender)
- [ ] Screenshot /leads to verify toolbar + rating column
- [ ] Update todo.md marks for features 14-17
- [ ] Checkpoint + deliver result message

## Key facts
- Old vite error about PipelinePage in logs is STALE (file exists, tsc clean)
- activities.type is varchar(100), free-form — "leads_exported" fine
- Test pattern: createCaller(ctx as never), vi.hoisted mocks
- RESEND key is send-only restricted (validate-resend.ts treats 401 restricted_api_key as valid)
- EMAIL_FROM uses onboarding@resend.dev unless user set custom domain
