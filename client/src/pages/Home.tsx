import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { PageHeader, StatBlock, EmptyState, ProductSelector, ScoreBadge } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PIPELINE_STAGES, SCORE_LABELS } from "../../../shared/leadgen";

export default function Home() {
  const { products, isLoading: productsLoading, activeProductId } = useProducts();
  const { data: stats, isLoading: statsLoading } = trpc.leadgen.analytics.overview.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );
  const { data: leads } = trpc.leadgen.leads.list.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );
  const { data: recentActivity } = trpc.leadgen.analytics.activities.useQuery();

  const hotLeads = (leads ?? []).filter(l => l.scoreLabel === "hot").slice(0, 5);

  if (!productsLoading && products.length === 0) {
    return (
      <div className="container py-6">
        <PageHeader title="Dashboard" subtitle="Leadline — AI Lead Generation Machine" />
        <EmptyState
          title="Set up your first product"
          description="Define a product and its ideal customer profile. Leadline uses this to discover, research, score, and reach out to leads."
          action={
            <Link href="/products">
              <Button className="font-mono-label text-xs">Create product</Button>
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="container py-6">
      <PageHeader
        title="Dashboard"
        subtitle="Pipeline overview and latest signals"
        actions={<ProductSelector />}
      />

      {statsLoading ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-24" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatBlock label="Total Leads" value={stats?.totalLeads ?? 0} />
          <StatBlock label="Outreach Sent" value={stats?.outreachSent ?? 0} />
          <StatBlock label="Replies" value={stats?.replies ?? 0} />
          <StatBlock label="Meetings Booked" value={stats?.meetingsBooked ?? 0} accent />
        </div>
      )}

      <div className="grid md:grid-cols-5 gap-6 mt-8">
        {/* Pipeline distribution */}
        <div className="md:col-span-3">
          <div className="flex items-center gap-2 mb-4">
            <span className="swiss-square" />
            <h2 className="swiss-heading text-lg">Pipeline</h2>
          </div>
          <div className="border border-border divide-y divide-border">
            {PIPELINE_STAGES.map(s => {
              const count = stats?.stageDist?.[s.key] ?? 0;
              const total = stats?.totalLeads || 1;
              const pct = Math.round((count / total) * 100);
              return (
                <div key={s.key} className="flex items-center gap-4 p-3">
                  <span className="font-mono-label text-[10px] w-32 shrink-0">{s.label}</span>
                  <div className="flex-1 h-4 bg-secondary relative">
                    <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="swiss-heading text-lg w-8 text-right">{count}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-3">
            <Link href="/pipeline">
              <Button variant="outline" size="sm" className="font-mono-label text-[10px]">Open pipeline board</Button>
            </Link>
          </div>
        </div>

        {/* Hot leads + score summary */}
        <div className="md:col-span-2">
          <div className="flex items-center gap-2 mb-4">
            <span className="swiss-square" />
            <h2 className="swiss-heading text-lg">Score Split</h2>
          </div>
          <div className="grid grid-cols-3 gap-3 mb-6">
            {(["hot", "warm", "cold"] as const).map(k => (
              <div key={k} className="border border-border p-3 text-center">
                <p className="font-mono-label text-[9px] text-muted-foreground mb-1">{SCORE_LABELS[k]}</p>
                <p className={`swiss-heading text-2xl ${k === "hot" ? "text-primary" : ""}`}>
                  {stats?.scoreDist?.[k] ?? 0}
                </p>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 mb-3">
            <span className="swiss-square" />
            <h2 className="swiss-heading text-lg">Hot Leads</h2>
          </div>
          {hotLeads.length === 0 ? (
            <p className="text-sm text-muted-foreground border border-border p-4">
              No hot leads yet. Run AI research on your leads to surface them.
            </p>
          ) : (
            <div className="border border-border divide-y divide-border">
              {hotLeads.map(l => (
                <Link key={l.id} href={`/leads/${l.id}`}>
                  <div className="flex items-center justify-between p-3 hover:bg-secondary transition-colors cursor-pointer">
                    <span className="text-sm font-medium truncate">{l.companyName}</span>
                    <ScoreBadge score={l.scoreLabel} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent activity strip */}
      <div className="mt-10">
        <div className="flex items-center gap-2 mb-4">
          <span className="swiss-square" />
          <h2 className="swiss-heading text-lg">Recent Activity</h2>
        </div>
        <div className="border border-border divide-y divide-border">
          {(recentActivity ?? []).slice(0, 6).map(a => (
            <div key={a.id} className="flex items-center gap-3 p-3">
              <span className="font-mono-label text-[9px] text-muted-foreground w-36 shrink-0">
                {new Date(a.createdAt).toLocaleString()}
              </span>
              <span className="text-sm truncate">{a.detail}</span>
            </div>
          ))}
          {(recentActivity ?? []).length === 0 && (
            <p className="text-sm text-muted-foreground p-4">No activity yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
