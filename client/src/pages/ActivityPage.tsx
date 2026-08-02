import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { PageHeader, EmptyState } from "@/components/leadline/SwissBits";
import { Skeleton } from "@/components/ui/skeleton";

const TYPE_LABELS: Record<string, string> = {
  product_created: "Product",
  product_updated: "Product",
  leads_discovered: "Discovery",
  leads_imported: "Import",
  lead_created: "Added",
  research: "Research",
  hot_lead_alert: "Hot Lead",
  outreach: "Outreach",
  sequence: "Sequence",
  followup_auto_sent: "Follow-Up",
  meeting: "Meeting",
  meeting_confirmed: "Meeting",
  meeting_declined: "Meeting",
  reply: "Reply",
  lead_discovered: "Discovery",
  lead_imported: "Import",
  lead_added: "Added",
  research_done: "Research",
  outreach_generated: "Outreach",
  outreach_sent: "Sent",
  reply_received: "Reply",
  sequence_started: "Sequence",
  follow_up_sent: "Follow-Up",
  meeting_requested: "Meeting",
  meeting_update: "Meeting",
  stage_change: "Stage",
  bulk_job_queued: "Bulk Job",
  bulk_job_done: "Bulk Done",
  bulk_job_cancelled: "Bulk Stopped",
};

export default function ActivityPage() {
  const { data: activities, isLoading } = trpc.leadgen.analytics.activities.useQuery();

  return (
    <div className="container py-5 sm:py-6">
      <PageHeader title="Activity" subtitle="Chronological log of everything the machine did" />
      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5, 6].map(i => <Skeleton key={i} className="h-12" />)}
        </div>
      ) : (activities ?? []).length === 0 ? (
        <EmptyState
          title="No activity yet"
          description="Discover leads, run research, or send outreach — every action shows up here."
        />
      ) : (
        <div className="border border-border divide-y divide-border">
          {(activities ?? []).map(a => (
            // Mobile stacks (meta line above full-width detail) so long detail
            // text is never clipped; from sm up it returns to a single row.
            <div key={a.id} className="p-3 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex items-center gap-2 sm:contents">
                <span className="font-mono-label text-[9px] px-1.5 py-0.5 border border-border shrink-0 text-center truncate sm:order-2 sm:w-20">
                  {TYPE_LABELS[a.type] ?? a.type.replace(/_/g, " ").slice(0, 12)}
                </span>
                <span className="font-mono-label text-[9px] text-muted-foreground shrink-0 sm:order-1 sm:w-36">
                  {new Date(a.createdAt).toLocaleString()}
                </span>
              </div>
              {a.leadId ? (
                <Link
                  href={`/leads/${a.leadId}`}
                  className="text-sm min-w-0 break-words hover:text-primary transition-colors sm:order-3 sm:flex-1 sm:truncate"
                >
                  {a.detail}
                </Link>
              ) : (
                <span className="text-sm min-w-0 break-words sm:order-3 sm:flex-1 sm:truncate">
                  {a.detail}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
