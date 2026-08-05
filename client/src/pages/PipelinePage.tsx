import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { ScoreBadge, ProductSelector } from "@/components/leadline/SwissBits";
import {
  PageHeader,
  EmptyState,
  Panel,
  Badge,
  Skeleton,
  SectionLabel,
  TotalRow,
  NO_VALUE,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";
import { PIPELINE_STAGES, type StageKey } from "../../../shared/leadgen";
import type { Lead } from "../../../drizzle/schema";

/** Column glyphs so the six stages read as an ordered progression, not a palette. */
const STAGE_GLYPH: Record<string, string> = {
  new: "◇",
  researching: "◐",
  contacted: "→",
  replied: "↩",
  meeting: "★",
  closed: "■",
};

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
      <div className="container py-6 sm:py-8">
        <PageHeader eyebrow="Workflow" title="Pipeline" subtitle="Stage board · drag to move" />
        <SectionLabel>Loading board</SectionLabel>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-64 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="container py-6 sm:py-8">
        <PageHeader eyebrow="Workflow" title="Pipeline" subtitle="Stage board · drag to move" />
        <EmptyState
          glyph="◫"
          title="Create a product first"
          description="The board shows leads belonging to one product. With no product defined there is nothing to place on it — an empty account, not an empty pipeline."
          action={
            <Link href="/products">
              <Button className="h-9 text-[10px] uppercase tracking-[0.18em]">Go to products</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const all = leads ?? [];
  const placed = PIPELINE_STAGES.reduce(
    (sum, s) => sum + all.filter(l => l.stage === s.key).length,
    0,
  );

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Workflow"
        title="Pipeline"
        subtitle="Stage board · drag a card between columns to change its stage"
        actions={<ProductSelector />}
      />
      {isLoading ? (
        <>
          <SectionLabel>Loading board</SectionLabel>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {PIPELINE_STAGES.map(s => <Skeleton key={s.key} className="h-64 w-full" />)}
          </div>
        </>
      ) : (
        <>
          <SectionLabel
            count={all.length}
            actions={
              stageMutation.isPending ? (
                <Badge role="warn" glyph="◐" title="A stage change is still being written to the server">
                  Saving move
                </Badge>
              ) : null
            }
          >
            Stages · left to right
          </SectionLabel>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 min-w-0">
            {PIPELINE_STAGES.map(stage => {
              const items = all.filter(l => l.stage === stage.key);
              const isOver = overStage === stage.key;
              return (
                <div
                  key={stage.key}
                  className="flex flex-col min-h-[300px] transition-colors duration-150"
                  style={{
                    border: `1px solid ${isOver ? "var(--accent-t)" : "var(--border-t)"}`,
                    background: isOver ? "var(--surface-2)" : "var(--surface)",
                    transitionTimingFunction: "var(--ease)",
                  }}
                  onDragOver={e => { e.preventDefault(); setOverStage(stage.key); }}
                  onDragLeave={() => setOverStage(s => (s === stage.key ? null : s))}
                  onDrop={e => {
                    e.preventDefault();
                    setOverStage(null);
                    if (dragged) moveTo(dragged, stage.key);
                    setDragged(null);
                  }}
                >
                  <div
                    className="p-2.5 flex items-center justify-between gap-2"
                    style={{
                      borderBottom: "1px solid var(--border-t)",
                      background: "var(--surface-2)",
                    }}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span aria-hidden className="text-[10px]" style={{ color: "var(--text-3)" }}>
                        {STAGE_GLYPH[stage.key] ?? "·"}
                      </span>
                      <span
                        className="text-[9px] font-bold uppercase tracking-[0.14em] truncate"
                        style={{ color: "var(--text-3)" }}
                      >
                        {stage.label}
                      </span>
                    </span>
                    <span
                      className="text-sm font-extrabold tabular-nums leading-none"
                      style={{ color: items.length === 0 ? "var(--text-3)" : "var(--text)" }}
                    >
                      {items.length}
                    </span>
                  </div>

                  <div className="flex-1 p-2 space-y-2">
                    {items.map(l => {
                      const isDragging = dragged?.id === l.id;
                      return (
                        <div
                          key={l.id}
                          draggable
                          onDragStart={() => setDragged(l)}
                          onDragEnd={() => { setDragged(null); setOverStage(null); }}
                          className="p-2.5 cursor-grab active:cursor-grabbing transition-colors duration-150"
                          style={{
                            border: `1px solid ${isDragging ? "var(--accent-t)" : "var(--border-t)"}`,
                            background: "var(--surface-2)",
                            opacity: isDragging ? 0.6 : 1,
                            transitionTimingFunction: "var(--ease)",
                          }}
                          title="Drag to another column to change this lead's stage"
                        >
                          <Link href={`/leads/${l.id}`}>
                            <p className="text-xs font-bold leading-tight mb-2 link-t">
                              {l.companyName}
                            </p>
                          </Link>
                          <div className="flex items-center justify-between gap-1.5">
                            <ScoreBadge score={l.scoreLabel} />
                            <span
                              className="text-[9px] truncate max-w-[84px]"
                              style={{ color: l.contactName ? "var(--text-3)" : "var(--text-3)" }}
                              title={l.contactName ?? "No named contact on this lead yet"}
                            >
                              {l.contactName ?? NO_VALUE}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                    {items.length === 0 ? (
                      <div
                        className="mt-6 mx-1 p-3 text-center"
                        style={{ border: "1px dashed var(--border-strong)" }}
                      >
                        <p className="text-[9px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                          No leads here
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4">
            <TotalRow label="Leads on this board" value={all.length} accounted={placed} />
            <p className="text-[10px] mt-2 leading-relaxed" style={{ color: "var(--text-3)" }}>
              A column with no cards means no lead currently sits at that stage — it is not a lost
              or failed count. Moves are applied optimistically and rolled back if the server
              rejects them.
            </p>
          </div>
        </>
      )}
    </div>
  );
}
