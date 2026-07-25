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
};

export default function ActivityPage() {
  const { data: activities, isLoading } = trpc.leadgen.analytics.activities.useQuery();

  return (
    <div className="container py-6">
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
            <div key={a.id} className="flex items-center gap-4 p-3">
              <span className="font-mono-label text-[9px] text-muted-foreground w-36 shrink-0">
                {new Date(a.createdAt).toLocaleString()}
              </span>
              <span className="font-mono-label text-[9px] px-1.5 py-0.5 border border-border shrink-0 w-20 text-center truncate">
                {TYPE_LABELS[a.type] ?? a.type.replace(/_/g, " ").slice(0, 12)}
              </span>
              {a.leadId ? (
                <Link href={`/leads/${a.leadId}`} className="text-sm truncate hover:text-primary transition-colors">
                  {a.detail}
                </Link>
              ) : (
                <span className="text-sm truncate">{a.detail}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
