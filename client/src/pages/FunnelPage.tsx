/**
 * FunnelPage.tsx — Extraction Pipeline Funnel
 *
 * Shows every lead as a living node moving through the 5 extraction stages:
 *   Imported → Researched → Contacts Found → Verified → Hot Lead
 *
 * When a bulk extraction job is running, the page polls every 3 s and nodes
 * animate forward in real time. When idle, it shows the last snapshot with a
 * "as of [time]" freshness label.
 *
 * Two projections:
 *   Flow   — horizontal spine, nodes orbit their hub
 *   Radial — concentric rings, nodes orbit their ring
 */
import * as React from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { ProductSelector } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { FunnelFlowCanvas } from "@/components/leadline/funnel/FunnelFlowCanvas";
import { FunnelRadialCanvas } from "@/components/leadline/funnel/FunnelRadialCanvas";
import {
  buildJourneys, funnelSummary, pushNow, saveNow, archivedJourneys, activeJourneys,
  HUB_LABELS,
  type FunnelJourney,
} from "@/lib/viz/funnelModel";
import { Activity, Archive, Flame, Loader2, Play, RefreshCw, Zap } from "lucide-react";
import { Sparkline } from "@/components/leadline/Charts";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatRelative(date: Date | null): string {
  if (!date) return "never";
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function HubChip({ hub, label, current, reached }: { hub: number; label: string; current: number; reached: number }) {
  const isHot = hub === 4;
  return (
    <div
      className="flex flex-col items-center px-3 py-2 rounded"
      style={{
        background: "var(--surface-2)",
        border: `1px solid ${isHot ? "var(--funnel-hot)" : "var(--border-t)"}`,
        minWidth: 72,
      }}
    >
      <span
        className="text-xl font-extrabold tabular-nums leading-none"
        style={{ color: isHot ? "var(--funnel-hot)" : "var(--accent-t)" }}
      >
        {current}
      </span>
      <span className="text-[9px] uppercase tracking-[0.14em] mt-0.5" style={{ color: "var(--text-3)" }}>
        {label}
      </span>
      {reached > current && (
        <span className="text-[9px] tabular-nums mt-0.5" style={{ color: "var(--text-3)" }}>
          {reached} total
        </span>
      )}
    </div>
  );
}

function AttentionRow({ journey, label }: { journey: FunnelJourney; label: string }) {
  return (
    <Link href={`/leads/${journey.id}`}>
      <div
        className="flex items-center gap-2 px-3 py-2 rounded cursor-pointer"
        style={{
          background: "var(--surface-2)",
          border: "1px solid var(--border-t)",
          transition: "border-color 150ms ease-out",
        }}
        onMouseEnter={e => (e.currentTarget.style.borderColor = "var(--accent-t)")}
        onMouseLeave={e => (e.currentTarget.style.borderColor = "var(--border-t)")}
      >
        <span
          className="w-2 h-2 rounded-full shrink-0"
          style={{
            background: journey.relationship === "hot"
              ? "var(--funnel-hot)"
              : journey.relationship === "warm"
                ? "var(--funnel-warm)"
                : "var(--funnel-cold)",
          }}
        />
        <span className="text-[11px] truncate flex-1" style={{ color: "var(--text)" }}>
          {journey.label}
        </span>
        <span className="text-[10px] shrink-0" style={{ color: "var(--text-3)" }}>
          {HUB_LABELS[journey.hub]}
        </span>
        <span
          className="text-[9px] uppercase tracking-[0.12em] shrink-0 px-1.5 py-0.5 rounded"
          style={{
            background: journey.stalled ? "color-mix(in srgb, var(--err) 15%, transparent)" : "color-mix(in srgb, var(--ok) 12%, transparent)",
            color: journey.stalled ? "var(--err)" : "var(--ok)",
          }}
        >
          {label}
        </span>
      </div>
    </Link>
  );
}

function JourneyRow({ journey }: { journey: FunnelJourney }) {
  const lastTouch = new Date(journey.lastTouchMs);
  return (
    <tr
      className="border-b"
      style={{ borderColor: "var(--border-t)", opacity: Math.max(0.4, 1 - journey.decayFactor * 0.6) }}
    >
      <td className="py-2 pr-3">
        <Link href={`/leads/${journey.id}`} className="hover:underline">
          <span className="text-[11px]" style={{ color: "var(--text)" }}>{journey.label}</span>
        </Link>
      </td>
      <td className="py-2 pr-3">
        <span
          className="text-[9px] uppercase tracking-[0.12em] px-1.5 py-0.5 rounded"
          style={{
            background: "var(--surface-3)",
            color: journey.hub === 4 ? "var(--funnel-hot)" : "var(--text-2)",
          }}
        >
          {HUB_LABELS[journey.hub]}
        </span>
      </td>
      <td className="py-2 pr-3">
        <span
          className="text-[10px]"
          style={{
            color: journey.relationship === "hot"
              ? "var(--funnel-hot)"
              : journey.relationship === "warm"
                ? "var(--funnel-warm)"
                : "var(--text-3)",
          }}
        >
          {journey.relationship}
        </span>
      </td>
      <td className="py-2 pr-3">
        <span className="text-[10px] tabular-nums" style={{ color: "var(--text-2)" }}>
          {journey.likelihood}
        </span>
      </td>
      <td className="py-2 pr-3">
        {/* Touch trail glyphs */}
        <span className="flex gap-0.5">
          {journey.touches.map((t, i) => (
            <span
              key={i}
              className="w-1.5 h-1.5 rounded-full"
              style={{
                background: t.stage === "hot"
                  ? "var(--funnel-hot)"
                  : t.stage === "verified"
                    ? "var(--ok)"
                    : t.stage === "contacts_found"
                      ? "var(--funnel-warm)"
                      : "var(--text-3)",
              }}
              title={t.stage}
            />
          ))}
        </span>
      </td>
      <td className="py-2">
        <span className="text-[10px] tabular-nums" style={{ color: "var(--text-3)" }}>
          {formatRelative(lastTouch)}
        </span>
      </td>
    </tr>
  );
}

// ─── Main page ───────────────────────────────────────────────────────────────

export default function FunnelPage() {
  const { activeProductId: productId } = useProducts();

  const [projection, setProjection] = React.useState<"flow" | "radial">("flow");
  const [hubFilter, setHubFilter] = React.useState<number | null>(null);
  const [selectedJourney, setSelectedJourney] = React.useState<FunnelJourney | null>(null);

  // ── Data fetching ──────────────────────────────────────────────────────────
  const { data: leadIdsData } = trpc.leadgen.funnel.listLeadIds.useQuery(
    { productId },
    { staleTime: 30_000 },
  );
  const { data: sparklineData } = trpc.leadgen.funnel.sparkline.useQuery(
    { productId },
    { staleTime: 60_000 },
  );

  const utils = trpc.useUtils();
  const createBulkJob = trpc.leadgen.bulkActions.create.useMutation({
    onSuccess: () => {
      // Immediately start polling for the new job
      refetch();
      utils.leadgen.funnel.journeys.invalidate();
    },
  });

  const handleRunBulkExtract = React.useCallback(() => {
    const ids = leadIdsData?.ids;
    if (!ids || ids.length === 0 || !productId) return;
    createBulkJob.mutate({ kind: "extract", productId, leadIds: ids.slice(0, 500) });
  }, [leadIdsData?.ids, productId, createBulkJob]);

  const sparklineValues = React.useMemo(
    () => sparklineData?.points.map((p: { count: number }) => p.count) ?? [],
    [sparklineData],
  );

  // ── Data fetching ──────────────────────────────────────────────────────────
  const { data, isLoading, refetch } = trpc.leadgen.funnel.journeys.useQuery(
    { productId },
    {
      // Poll faster when a job is active
      refetchInterval: q => {
        const d = q.state.data;
        return d?.activeJob ? 3000 : 15000;
      },
    },
  );

  // Also drain the active job while the tab is open
  const drain = trpc.leadgen.bulkActions.drain.useMutation();
  React.useEffect(() => {
    if (!data?.activeJob || drain.isPending) return;
    const t = setTimeout(() => {
      if (data.activeJob) drain.mutate({ jobId: data.activeJob.id });
    }, 600);
    return () => clearTimeout(t);
  }, [data?.activeJob?.id, data?.activeJob?.processed, drain.isPending]);

  // ── Journey model ──────────────────────────────────────────────────────────
  const nowMs = React.useMemo(() => Date.now(), [data]);
  const allJourneys = React.useMemo(
    () => buildJourneys(data?.journeyLeads ?? [], nowMs),
    [data?.journeyLeads, nowMs],
  );
  const prevJourneys = React.useRef<FunnelJourney[]>([]);
  React.useEffect(() => {
    prevJourneys.current = allJourneys;
  }, [allJourneys]);

  const active = React.useMemo(() => activeJourneys(allJourneys), [allJourneys]);
  const archived = React.useMemo(() => archivedJourneys(allJourneys), [allJourneys]);
  const summary = React.useMemo(() => funnelSummary(active), [active]);
  const push = React.useMemo(() => pushNow(active), [active]);
  const save = React.useMemo(() => saveNow(active), [active]);

  const displayed = React.useMemo(
    () => hubFilter != null ? active.filter(j => j.hub === hubFilter) : active,
    [active, hubFilter],
  );

  const isLive = Boolean(data?.activeJob && ["queued", "running"].includes(data.activeJob.status));
  const lastRunAt = data?.lastRunAt ? new Date(data.lastRunAt) : null;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="p-4 space-y-4 max-w-[1200px] mx-auto">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <div>
          <div className="flex items-center gap-2 mb-0.5">
            <h1 className="text-[13px] font-extrabold uppercase tracking-[0.18em]" style={{ color: "var(--accent-t)" }}>
              Extraction Funnel
            </h1>
            {isLive ? (
              <span
                className="flex items-center gap-1 text-[9px] uppercase tracking-[0.14em] px-2 py-0.5 rounded"
                style={{ background: "color-mix(in srgb, var(--ok) 15%, transparent)", color: "var(--ok)" }}
              >
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                Live · {data?.activeJob?.processed}/{data?.activeJob?.total}
              </span>
            ) : (
              <span className="text-[9px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
                as of {formatRelative(lastRunAt)}
              </span>
            )}
          </div>
          <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
            {summary.total} leads · {summary.converted} hot ·{" "}
            {summary.total > 0 ? Math.round(summary.conversionRate * 100) : 0}% conversion
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ProductSelector />
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-[10px] uppercase tracking-[0.14em]"
            onClick={() => refetch()}
          >
            <RefreshCw className="h-3 w-3 mr-1" /> Refresh
          </Button>
          {sparklineValues.length > 1 && (
            <div className="flex items-center gap-2 ml-1">
              <span className="text-[9px] uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>7d hot</span>
              <Sparkline values={sparklineValues} width={60} height={18} label="7-day hot leads" />
            </div>
          )}
          <Button
            size="sm"
            className="h-7 text-[10px] uppercase tracking-[0.14em] gap-1"
            style={{
              background: isLive ? "color-mix(in srgb, var(--ok) 20%, transparent)" : "var(--accent-t)",
              color: isLive ? "var(--ok)" : "var(--bg)",
              border: isLive ? "1px solid var(--ok)" : "none",
            }}
            disabled={isLive || createBulkJob.isPending || !leadIdsData?.ids?.length}
            onClick={handleRunBulkExtract}
          >
            {isLive || createBulkJob.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            {isLive
              ? `Running · ${data?.activeJob?.processed ?? 0}/${data?.activeJob?.total ?? 0}`
              : createBulkJob.isPending
                ? "Queuing…"
                : `Run Extract · ${leadIdsData?.ids?.length ?? 0} leads`}
          </Button>
        </div>
      </div>

      {/* ── Hub chips ── */}
      <div className="flex flex-wrap gap-2">
        <button
          className="text-[9px] uppercase tracking-[0.14em] px-2 py-1 rounded"
          style={{
            background: hubFilter == null ? "var(--surface-3)" : "transparent",
            border: "1px solid var(--border-t)",
            color: "var(--text-2)",
          }}
          onClick={() => setHubFilter(null)}
        >
          All
        </button>
        {summary.hubs.map(h => (
          <button
            key={h.hub}
            className="text-[9px] uppercase tracking-[0.14em] px-2 py-1 rounded"
            style={{
              background: hubFilter === h.hub ? "var(--surface-3)" : "transparent",
              border: `1px solid ${hubFilter === h.hub ? "var(--accent-t)" : "var(--border-t)"}`,
              color: h.hub === 4 ? "var(--funnel-hot)" : "var(--text-2)",
            }}
            onClick={() => setHubFilter(hubFilter === h.hub ? null : h.hub)}
          >
            {h.label} <span className="tabular-nums ml-1">{h.current}</span>
          </button>
        ))}
      </div>

      {/* ── Hub summary row ── */}
      <div className="flex flex-wrap gap-2">
        {summary.hubs.map(h => (
          <HubChip key={h.hub} hub={h.hub} label={h.label} current={h.current} reached={h.reached} />
        ))}
      </div>

      {/* ── Canvas tabs ── */}
      <div
        className="rounded overflow-hidden"
        style={{ border: "1px solid var(--border-t)", background: "var(--surface-2)" }}
      >
        <div className="flex items-center gap-2 px-3 py-2 border-b" style={{ borderColor: "var(--border-t)" }}>
          <button
            className="text-[9px] uppercase tracking-[0.14em] px-2 py-1 rounded"
            style={{
              background: projection === "flow" ? "var(--surface-3)" : "transparent",
              border: "1px solid var(--border-t)",
              color: "var(--text-2)",
            }}
            onClick={() => setProjection("flow")}
          >
            Flow
          </button>
          <button
            className="text-[9px] uppercase tracking-[0.14em] px-2 py-1 rounded"
            style={{
              background: projection === "radial" ? "var(--surface-3)" : "transparent",
              border: "1px solid var(--border-t)",
              color: "var(--text-2)",
            }}
            onClick={() => setProjection("radial")}
          >
            Radial
          </button>
          <span className="ml-auto text-[9px] uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>
            {displayed.length} nodes
          </span>
          {/* Arc legend */}
          {/* Per-projection legend (spec §11) */}
          {projection === "flow" ? (
            /* Flow: hue = current extraction stage */
            <div className="flex items-center gap-2 ml-2 flex-wrap">
              {(["var(--funnel-s0)","var(--funnel-s1)","var(--funnel-s2)","var(--funnel-s3)","var(--funnel-s4)"] as const).map((color, i) => (
                <span key={i} className="flex items-center gap-1">
                  <svg width={9} height={9} viewBox="0 0 9 9">
                    <circle cx={4.5} cy={4.5} r={3.5} fill={color} opacity={0.85} />
                  </svg>
                  <span className="text-[9px]" style={{ color: "var(--text-3)" }}>
                    {["Imported","Researched","Contacts","Verified","Hot"][i]}
                  </span>
                </span>
              ))}
            </div>
          ) : (
            /* Radial: hue = acquisition source (where they came from) */
            <div className="flex items-center gap-2 ml-2 flex-wrap">
              {(["var(--funnel-s0)","var(--funnel-s1)","var(--funnel-s2)","var(--funnel-s3)","var(--funnel-s4)","var(--funnel-s5)"] as const).map((color, i) => (
                <span key={i} className="flex items-center gap-1">
                  <svg width={9} height={9} viewBox="0 0 9 9">
                    <circle cx={4.5} cy={4.5} r={3.5} fill={color} opacity={0.85} />
                  </svg>
                  <span className="text-[9px]" style={{ color: "var(--text-3)" }}>
                    {["Google","AI","CSV","Manual","Directory","Other"][i]}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="p-3">
          {isLoading ? (
            <div className="flex items-center justify-center h-48">
              <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--text-3)" }} />
            </div>
          ) : displayed.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 gap-2">
              <Activity className="h-8 w-8" style={{ color: "var(--text-3)" }} />
              <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                No leads in this stage yet. Run bulk extraction to see nodes appear.
              </p>
            </div>
          ) : projection === "flow" ? (
            <FunnelFlowCanvas
              journeys={displayed}
              prevJourneys={prevJourneys.current}
              isLive={isLive}
              onNodeClick={setSelectedJourney}
            />
          ) : (
            <FunnelRadialCanvas
              journeys={displayed}
              isLive={isLive}
              onNodeClick={setSelectedJourney}
            />
          )}
        </div>
      </div>

      {/* ── Attention rails ── */}
      {(push.length > 0 || save.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {push.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <Zap className="h-3 w-3" style={{ color: "var(--funnel-hot)" }} />
                <span className="text-[9px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                  Push Now
                </span>
              </div>
              <div className="space-y-1">
                {push.map(j => <AttentionRow key={j.id} journey={j} label="High score" />)}
              </div>
            </div>
          )}
          {save.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-2">
                <Flame className="h-3 w-3" style={{ color: "var(--funnel-warm)" }} />
                <span className="text-[9px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                  Save Now
                </span>
              </div>
              <div className="space-y-1">
                {save.map(j => <AttentionRow key={j.id} journey={j} label="Stalled" />)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Journey table + Archive tabs ── */}
      <Tabs defaultValue="active">
        <TabsList className="h-7">
          <TabsTrigger value="active" className="text-[10px] uppercase tracking-[0.12em] h-6">
            Active <span className="ml-1 tabular-nums">{active.length}</span>
          </TabsTrigger>
          <TabsTrigger value="archive" className="text-[10px] uppercase tracking-[0.12em] h-6">
            <Archive className="h-3 w-3 mr-1" />
            Archive <span className="ml-1 tabular-nums">{archived.length}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="active" className="mt-3">
          {displayed.length === 0 ? (
            <p className="text-[11px] py-4 text-center" style={{ color: "var(--text-3)" }}>
              No leads match the current filter.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b" style={{ borderColor: "var(--border-t)" }}>
                    {["Company", "Stage", "Relationship", "Score", "Touches", "Last Activity"].map(h => (
                      <th
                        key={h}
                        className="pb-2 pr-3 text-[9px] uppercase tracking-[0.14em]"
                        style={{ color: "var(--text-3)" }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {displayed.map(j => <JourneyRow key={j.id} journey={j} />)}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="archive" className="mt-3">
          {archived.length === 0 ? (
            <p className="text-[11px] py-4 text-center" style={{ color: "var(--text-3)" }}>
              No archived leads — leads quiet for 90+ days appear here.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b" style={{ borderColor: "var(--border-t)" }}>
                    {["Company", "Stage", "Relationship", "Score", "Touches", "Last Activity"].map(h => (
                      <th
                        key={h}
                        className="pb-2 pr-3 text-[9px] uppercase tracking-[0.14em]"
                        style={{ color: "var(--text-3)" }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {archived.map(j => <JourneyRow key={j.id} journey={j} />)}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ── Node detail panel ── */}
      {selectedJourney && (
        <div
          className="fixed bottom-4 right-4 w-72 rounded p-4 shadow-lg z-50"
          style={{
            background: "var(--surface-2)",
            border: "1px solid var(--border-strong)",
          }}
        >
          <div className="flex items-start justify-between mb-2">
            <span className="text-[11px] font-bold" style={{ color: "var(--accent-t)" }}>
              {selectedJourney.label}
            </span>
            <button
              className="text-[10px]"
              style={{ color: "var(--text-3)" }}
              onClick={() => setSelectedJourney(null)}
            >
              ✕
            </button>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between">
              <span className="text-[9px] uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>Stage</span>
              <span className="text-[10px]" style={{ color: "var(--text-2)" }}>{HUB_LABELS[selectedJourney.hub]}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[9px] uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>Score</span>
              <span className="text-[10px]" style={{ color: "var(--text-2)" }}>{selectedJourney.likelihood}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[9px] uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>Relationship</span>
              <span
                className="text-[10px]"
                style={{
                  color: selectedJourney.relationship === "hot"
                    ? "var(--funnel-hot)"
                    : selectedJourney.relationship === "warm"
                      ? "var(--funnel-warm)"
                      : "var(--text-3)",
                }}
              >
                {selectedJourney.relationship}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[9px] uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>Last touch</span>
              <span className="text-[10px]" style={{ color: "var(--text-2)" }}>
                {formatRelative(new Date(selectedJourney.lastTouchMs))}
              </span>
            </div>
            {selectedJourney.stalled && (
              <p className="text-[10px] mt-1" style={{ color: "var(--err)" }}>
                Stalled — no activity for 7+ days
              </p>
            )}
          </div>
          <Link href={`/leads/${selectedJourney.id}`}>
            <Button size="sm" className="w-full mt-3 h-7 text-[10px] uppercase tracking-[0.12em]">
              Open Lead
            </Button>
          </Link>
        </div>
      )}
    </div>
  );
}
