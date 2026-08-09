import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { PageHeader, EmptyState, ScoreBadge, ProductSelector } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PIPELINE_STAGES, type StageKey } from "../../../shared/leadgen";
import type { Lead } from "../../../drizzle/schema";

export default function PipelinePage() {
  const utils = trpc.useUtils();
  const { products, activeProductId, isLoading: productsLoading } = useProducts();
  const { data: leads, isLoading } = trpc.leadgen.leads.list.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );
  const [dragged, setDragged] = useState<Lead | null>(null);
  const [overStage, setOverStage] = useState<StageKey | null>(null);

  const stageMutation = trpc.leadgen.leads.setStage.useMutation({
    onMutate: async ({ id, stage }) => {
      await utils.leadgen.leads.list.cancel();
      const prev = utils.leadgen.leads.list.getData({ productId: activeProductId });
      utils.leadgen.leads.list.setData({ productId: activeProductId }, old =>
        (old ?? []).map(l => (l.id === id ? { ...l, stage } : l)),
      );
      return { prev };
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.prev) utils.leadgen.leads.list.setData({ productId: activeProductId }, ctx.prev);
      toast.error(e.message);
    },
    onSettled: () => {
      utils.leadgen.leads.list.invalidate();
      utils.leadgen.analytics.overview.invalidate();
    },
  });

  const moveTo = (lead: Lead, stage: StageKey) => {
    if (lead.stage !== stage) stageMutation.mutate({ id: lead.id, stage });
  };

  if (productsLoading) {
    return (
      <div className="container py-6">
        <PageHeader title="Pipeline" subtitle="Kanban board of your lead stages" />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-64" />
          ))}
        </div>
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="container py-6">
        <PageHeader title="Pipeline" subtitle="Kanban board of your lead stages" />
        <EmptyState
          title="Create a product first"
          description="The pipeline shows leads for a product. Set up your product to get started."
          action={<Link href="/products"><Button className="font-mono-label text-xs">Go to products</Button></Link>}
        />
      </div>
    );
  }

  return (
    <div className="container py-6">
      <PageHeader
        title="Pipeline"
        subtitle="Drag cards between stages"
        actions={<ProductSelector />}
      />
      {isLoading ? (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          {PIPELINE_STAGES.map(s => <Skeleton key={s.key} className="h-64" />)}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {PIPELINE_STAGES.map(stage => {
            const items = (leads ?? []).filter(l => l.stage === stage.key);
            const isOver = overStage === stage.key;
            return (
              <div
                key={stage.key}
                className={`border flex flex-col min-h-[300px] transition-colors ${isOver ? "border-primary bg-primary/5" : "border-border"}`}
                onDragOver={e => { e.preventDefault(); setOverStage(stage.key); }}
                onDragLeave={() => setOverStage(s => (s === stage.key ? null : s))}
                onDrop={e => {
                  e.preventDefault();
                  setOverStage(null);
                  if (dragged) moveTo(dragged, stage.key);
                  setDragged(null);
                }}
              >
                <div className="border-b border-border p-2.5 flex items-center justify-between bg-secondary/50">
                  <span className="font-mono-label text-[9px]">{stage.label}</span>
                  <span className="swiss-heading text-sm">{items.length}</span>
                </div>
                <div className="flex-1 p-2 space-y-2">
                  {items.map(l => (
                    <div
                      key={l.id}
                      draggable
                      onDragStart={() => setDragged(l)}
                      onDragEnd={() => { setDragged(null); setOverStage(null); }}
                      className="border border-border bg-background p-2.5 cursor-grab active:cursor-grabbing hover:border-primary transition-colors"
                    >
                      <Link href={`/leads/${l.id}`}>
                        <p className="text-xs font-medium leading-tight mb-1.5 hover:text-primary transition-colors">
                          {l.companyName}
                        </p>
                      </Link>
                      <div className="flex items-center justify-between">
                        <ScoreBadge score={l.scoreLabel} />
                        {l.contactName && (
                          <span className="font-mono-label text-[8px] text-muted-foreground truncate max-w-[80px]">
                            {l.contactName}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  {items.length === 0 && (
                    <p className="font-mono-label text-[8px] text-muted-foreground text-center pt-8">Empty</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
