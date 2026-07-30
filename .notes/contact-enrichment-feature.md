# Feature 25: Find Contact Info deep enrichment — implementation state

## Done (backend)
- drizzle/schema.ts: leads table gained `contactEnrichment: text` (JSON) + `enrichmentStatus: mysqlEnum none|enriching|done|failed` (default none). DB ALTER already applied via webdev_execute_sql.
- server/contactEnrichment.ts (NEW): exports isValidEmail, isValidPhone, isValidName, sanitizeEnrichment(raw, foundOnWeb), enrichLeadContacts(lead).
  - EnrichedContact = { emails: {value,source}[], phones: {value,source}[], management: {name,title,source}[], summary, foundOnWeb, enrichedAt }
  - 2 web-grounded passes via invokeLLM model "gemini-3-flash-preview" with tools: [{type:"web_search"}], then structured JSON extraction, then sanitize (rejects masked: /[x*•#]{2,}/i, hidden words, bad email format, phone digits <8 or >15, repeated digits, placeholders).
- server/leadgenRouter.ts: added import { enrichLeadContacts }, helper runContactEnrichment(userId, leadId) (fills ONLY empty email/phone/contactName/jobTitle; stores JSON in contactEnrichment; logs activity type "contact_enriched"), and new router `enrichment: { run (leadId), runBulk (leadIds max 8) }` under leadgen namespace → trpc.leadgen.enrichment.run / runBulk.

## TODO (frontend)
- LeadDetailPage.tsx: add "Find Contact Info" button (in Contact details card header) → trpc.leadgen.enrichment.run.useMutation; show enrichmentStatus; render parsed lead.contactEnrichment JSON: emails/phones lists with sources, management people list, summary. Contact details card is at lines ~225-255; invalidateAll() exists.
- LeadsPage.tsx: bulk actions bar — add "Find Contacts" bulk action → trpc.leadgen.enrichment.runBulk (max 8 leads; slice or warn). Existing bulk bar has Research/Sequence/Export/Move/Delete.
- Tests: server/contactEnrichment.test.ts — validators (masked "+91 9172-XXXXXX" rejected etc.), sanitizeEnrichment dedupe, enrichment.run no-overwrite behavior (mock db + contactEnrichment module).
- todo.md Feature 25 items to mark [x] when done. 77 tests currently pass.

## Notes
- activities.type is varchar(100) — "contact_enriched" fine.
- LeadDetailPage contact card: dl list, keys Email/Phone/LinkedIn/Website/Industry/Size/Location.
- Bulk enrichment capped at 8 per request (LLM latency vs 180s request timeout).
