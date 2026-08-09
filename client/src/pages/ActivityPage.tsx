import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  PageHeader,
  EmptyState,
  Panel,
  Badge,
  Skeleton,
  SectionLabel,
  type BadgeRole,
} from "@/components/leadline/Terminal";

/**
 * Every log type maps to a short label, a glyph and a role. The glyph does the
 * scanning work in a long list — colour alone would be unreadable at this
 * density, and several types share a role deliberately.
 */
const TYPE_META: Record<string, { label: string; glyph: string; role: BadgeRole }> = {
  product_created: { label: "Product", glyph: "◫", role: "muted" },
  product_updated: { label: "Product", glyph: "◫", role: "muted" },
  leads_discovered: { label: "Discovery", glyph: "◇", role: "accent" },
  lead_discovered: { label: "Discovery", glyph: "◇", role: "accent" },
  leads_imported: { label: "Import", glyph: "↑", role: "muted" },
  lead_imported: { label: "Import", glyph: "↑", role: "muted" },
  lead_created: { label: "Added", glyph: "+", role: "muted" },
  lead_added: { label: "Added", glyph: "+", role: "muted" },
  research: { label: "Research", glyph: "◐", role: "muted" },
  research_done: { label: "Research", glyph: "✓", role: "ok" },
  hot_lead_alert: { label: "Hot lead", glyph: "▲", role: "err" },
  outreach: { label: "Outreach", glyph: "✎", role: "muted" },
  outreach_generated: { label: "Drafted", glyph: "✎", role: "muted" },
  outreach_sent: { label: "Sent", glyph: "→", role: "ok" },
  sequence: { label: "Sequence", glyph: "≡", role: "muted" },
  sequence_started: { label: "Sequence", glyph: "≡", role: "accent" },
  followup_auto_sent: { label: "Follow-up", glyph: "↻", role: "ok" },
  follow_up_sent: { label: "Follow-up", glyph: "↻", role: "ok" },
  reply: { label: "Reply", glyph: "↩", role: "accent" },
  reply_received: { label: "Reply", glyph: "↩", role: "accent" },
  meeting: { label: "Meeting", glyph: "★", role: "accent" },
  meeting_requested: { label: "Meeting", glyph: "★", role: "warn" },
  meeting_confirmed: { label: "Meeting", glyph: "★", role: "ok" },
  meeting_declined: { label: "Declined", glyph: "✕", role: "err" },
  meeting_update: { label: "Meeting", glyph: "★", role: "muted" },
  stage_change: { label: "Stage", glyph: "▮", role: "muted" },
  bulk_job_queued: { label: "Bulk job", glyph: "◷", role: "muted" },
  bulk_job_done: { label: "Bulk done", glyph: "✓", role: "ok" },
  bulk_job_cancelled: { label: "Bulk stopped", glyph: "✕", role: "warn" },
};

function dayKey(ts: Date | string | number) {
  return new Date(ts).toLocaleDateString(undefined, {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function ActivityPage() {
  const { data: activities, isLoading } = trpc.leadgen.analytics.activities.useQuery();
  const rows = activities ?? [];

  // Group by calendar day (in the reader's own timezone) so the log reads as a
  // journal rather than an undifferentiated wall of timestamps.
  const groups: { day: string; items: typeof rows }[] = [];
  for (const a of rows) {
    const key = dayKey(a.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.day === key) last.items.push(a);
    else groups.push({ day: key, items: [a] });
  }

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Audit"
        title="Activity"
        subtitle="Chronological log · newest first · your local time"
        actions={
          rows.length > 0 ? (
            <Badge role="muted" ghost title="The log shows the most recent entries, not the full history">
              {rows.length} recent entries
            </Badge>
          ) : null
        }
      />

      {isLoading ? (
        <div>
          <SectionLabel>Loading log</SectionLabel>
          <div className="space-y-2">
            {[1, 2, 3, 4, 5, 6].map(i => <Skeleton key={i} className="h-12 w-full" />)}
          </div>
        </div>
      ) : rows.length === 0 ? (
        <EmptyState
          glyph="◷"
          title="No activity yet"
          description="Discover leads, run research, or send outreach and every action lands here with a timestamp. Nothing has happened on this account yet — this is not a filtered-out view."
        />
      ) : (
        <div className="space-y-6">
          {groups.map(group => (
            <section key={group.day}>
              <SectionLabel count={group.items.length}>{group.day}</SectionLabel>
              <Panel>
                {group.items.map((a, i) => {
                  const meta = TYPE_META[a.type] ?? {
                    label: a.type.replace(/_/g, " "),
                    glyph: "·",
                    role: "muted" as BadgeRole,
                  };
                  return (
                    // Mobile stacks (meta line above full-width detail) so long
                    // detail text is never clipped; from sm up it is one row.
                    <div
                      key={a.id}
                      className="p-3 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4 row-t"
                      style={{ borderTop: i === 0 ? undefined : "1px solid var(--border-t)" }}
                    >
                      <div className="flex items-center gap-2 sm:contents">
                        <span className="shrink-0 sm:order-2 sm:w-[7.5rem]">
                          <Badge role={meta.role} glyph={meta.glyph}>{meta.label}</Badge>
                        </span>
                        <span
                          className="text-[10px] tabular-nums shrink-0 sm:order-1 sm:w-20"
                          style={{ color: "var(--text-3)" }}
                          title={new Date(a.createdAt).toLocaleString()}
                        >
                          {new Date(a.createdAt).toLocaleTimeString(undefined, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      {a.leadId ? (
                        <Link
                          href={`/leads/${a.leadId}`}
                          className="text-sm min-w-0 break-words link-t sm:order-3 sm:flex-1 sm:truncate"
                          title={a.detail ?? undefined}
                        >
                          {a.detail}
                        </Link>
                      ) : (
                        <span
                          className="text-sm min-w-0 break-words sm:order-3 sm:flex-1 sm:truncate"
                          style={{ color: "var(--text-2)" }}
                          title={a.detail ?? undefined}
                        >
                          {a.detail}
                        </span>
                      )}
                    </div>
                  );
                })}
              </Panel>
            </section>
          ))}
          <p className="text-[10px] leading-relaxed" style={{ color: "var(--text-3)" }}>
            Timestamps are rendered in your device's timezone. Entries linked to a lead are
            clickable; entries without a link are account-level events.
          </p>
        </div>
      )}
    </div>
  );
}
