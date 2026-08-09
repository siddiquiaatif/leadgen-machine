import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { PageHeader, EmptyState, StatBlock, ProductSelector } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PIPELINE_STAGES, SCORE_LABELS } from "../../../shared/leadgen";

export default function AnalyticsPage() {
  const { products, activeProductId } = useProducts();
  const { data: stats, isLoading } = trpc.leadgen.analytics.overview.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );
  // Deliverability is account-wide — an address bounces regardless of which
  // product the outreach belonged to — so this query is not product-scoped.
  const { data: deliver } = trpc.deliverability.stats.useQuery();

  if (products.length === 0) {
    return (
      <div className="container py-6">
        <PageHeader title="Analytics" subtitle="Conversion funnel and performance" />
        <EmptyState
          title="Create a product first"
          description="Analytics are computed per product. Set up your product to get started."
          action={<Link href="/products"><Button className="font-mono-label text-xs">Go to products</Button></Link>}
        />
      </div>
    );
  }

  const total = stats?.totalLeads ?? 0;
  const funnel = [
    { label: "Leads Found", value: total },
    { label: "Outreach Sent", value: stats?.outreachSent ?? 0 },
    { label: "Replies", value: stats?.replies ?? 0 },
    { label: "Meetings Booked", value: stats?.meetingsBooked ?? 0 },
  ];
  const maxFunnel = Math.max(...funnel.map(f => f.value), 1);
  const replyRate = (stats?.outreachSent ?? 0) > 0
    ? Math.round(((stats?.replies ?? 0) / (stats?.outreachSent ?? 1)) * 100)
    : 0;
  const meetingRate = total > 0 ? Math.round(((stats?.meetingsBooked ?? 0) / total) * 100) : 0;

  return (
    <div className="container py-6">
      <PageHeader
        title="Analytics"
        subtitle="Funnel, scores, and stage distribution"
        actions={<ProductSelector />}
      />

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
            <StatBlock label="Total Leads" value={total} />
            <StatBlock label="Reply Rate" value={`${replyRate}%`} />
            <StatBlock label="Meeting Rate" value={`${meetingRate}%`} accent />
            <StatBlock label="Meetings Booked" value={stats?.meetingsBooked ?? 0} />
          </div>

          <div className="grid md:grid-cols-2 gap-6">
            {/* Funnel */}
            <div>
              <div className="flex items-center gap-2 mb-4">
                <span className="swiss-square" />
                <h2 className="swiss-heading text-lg">Conversion Funnel</h2>
              </div>
              <div className="border border-border p-4 space-y-4">
                {funnel.map((f, i) => (
                  <div key={f.label}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-mono-label text-[10px]">{f.label}</span>
                      <span className="swiss-heading text-lg">{f.value}</span>
                    </div>
                    <div className="h-6 bg-secondary">
                      <div
                        className={i === funnel.length - 1 ? "h-full bg-primary" : "h-full bg-foreground"}
                        style={{ width: `${Math.round((f.value / maxFunnel) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Score + stage distribution */}
            <div className="space-y-6">
              <div>
                <div className="flex items-center gap-2 mb-4">
                  <span className="swiss-square" />
                  <h2 className="swiss-heading text-lg">Score Distribution</h2>
                </div>
                <div className="grid grid-cols-4 gap-3">
                  {(["hot", "warm", "cold", "unscored"] as const).map(k => (
                    <div key={k} className="border border-border p-3 text-center">
                      <p className="font-mono-label text-[9px] text-muted-foreground mb-1">
                        {k === "unscored" ? "Unscored" : SCORE_LABELS[k]}
                      </p>
                      <p className={`swiss-heading text-2xl ${k === "hot" ? "text-primary" : ""}`}>
                        {stats?.scoreDist?.[k] ?? 0}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center gap-2 mb-4">
                  <span className="swiss-square" />
                  <h2 className="swiss-heading text-lg">Stage Distribution</h2>
                </div>
                <div className="border border-border divide-y divide-border">
                  {PIPELINE_STAGES.map(s => {
                    const count = stats?.stageDist?.[s.key] ?? 0;
                    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                    return (
                      <div key={s.key} className="flex items-center gap-3 p-2.5">
                        <span className="font-mono-label text-[9px] w-28 shrink-0">{s.label}</span>
                        <div className="flex-1 h-3 bg-secondary">
                          <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="swiss-heading text-sm w-6 text-right">{count}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8">
            <div className="flex items-center gap-2 mb-2">
              <span className="swiss-square" />
              <h2 className="swiss-heading text-lg">Email Deliverability</h2>
            </div>
            <p className="text-xs text-muted-foreground mb-4 leading-relaxed max-w-2xl">
              Only a real send can prove a mailbox exists. Mailbox-level SMTP probing is blocked
              on this host, so an address starts as "domain checked only" and is upgraded to proven
              once a delivery or bounce comes back from your actual outreach.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <StatBlock label="Proven Deliverable" value={deliver?.confirmedDeliverable ?? 0} accent />
              <StatBlock label="Proven Invalid" value={deliver?.confirmedInvalid ?? 0} />
              <StatBlock label="Suppressed" value={deliver?.suppressed ?? 0} />
              <StatBlock label="Domain Checked Only" value={deliver?.assessedOnly ?? 0} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
