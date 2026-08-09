/**
 * The Brain — one screen that shows what the machine actually is, and where it
 * is broken.
 *
 * Composition order is fixed and deliberate: the gate ladder comes first,
 * because "how many leads were refused, and why" is the single most useful
 * question this product can answer. The graph follows, then the evidence core,
 * grades, queue spine, and stall lanes. Absences get their own panel at the
 * bottom rather than being hidden.
 *
 * Every number on this page is either quoted from `leadgen.brain.*` or derived
 * by a pure function in `lib/viz/`. Nothing here invents a value, and no zero is
 * printed where the server said `null`.
 */
import * as React from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { ProductSelector } from "@/components/leadline/SwissBits";
import {
  PageHeader,
  Panel,
  Metric,
  SectionLabel,
  EmptyState,
  Badge,
  Dot,
  Skeleton,
  NO_VALUE,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";
import { GateLadder } from "@/components/leadline/brain/GateLadder";
import { PipelineGraph } from "@/components/leadline/brain/PipelineGraph";
import { EvidenceCore } from "@/components/leadline/brain/EvidenceCore";
import { GradeDonut } from "@/components/leadline/brain/GradeDonut";
import { QueueSpine } from "@/components/leadline/brain/QueueSpine";
import { StallLanes } from "@/components/leadline/brain/StallLanes";
import { gateLadder } from "@/lib/viz/gateLadder";
import { brainGraph } from "@/lib/viz/brainGraph";
import { evidenceCore } from "@/lib/viz/evidenceCore";
import { gradeDonut } from "@/lib/viz/gradeDonut";
import { queueSpine } from "@/lib/viz/queueSpine";
import { stallLanes } from "@/lib/viz/stallLanes";
import {
  buildGraphInputs,
  buildSubsystems,
  buildGradeSlices,
  subtitleParts,
  missingMetrics,
  type BrainGraphLead,
} from "@/lib/viz/brainInputs";
import { STAGE_LABELS } from "../../../shared/leadgen";
import { buildKnowledgeGraph, distinctToolCount } from "@/lib/viz/knowledgeGraph";
import { LENS_GROUPS, computeLitSet, type ArmedLens } from "@/lib/viz/graphLens";
import { RevenueGraph } from "@/components/leadline/brain/RevenueGraph";
import { NeuralGraph } from "@/components/leadline/brain/NeuralGraph";

// Build the static machine graph once at module level (no DB, no network)
const MACHINE_GRAPH = buildKnowledgeGraph();

/**
 * Source labels are quoted from `SourceTag` so one key never reads two ways
 * across the app.
 */
const SOURCE_LABELS: Record<string, string> = {
  places: "Verified",
  web_search: "AI Discovery",
  csv_import: "CSV",
  manual: "Manual",
};

/** Schedule states that mean "this is not running". */
const BROKEN_SCHEDULE_STATES = ["stale", "disabled", "missing"];

function ScheduleRow({
  name,
  state,
  detail,
}: {
  name: string;
  state: string;
  detail: string;
}) {
  const dot: "ok" | "warn" | "err" | "off" =
    state === "live" ? "ok" : state === "stale" ? "warn" : state === "missing" ? "err" : "off";
  return (
    <div className="flex items-start gap-3 py-2" style={{ borderTop: "1px solid var(--border)" }}>
      <Dot state={dot} className="mt-1.5" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-xs font-bold" style={{ color: "var(--text)" }}>
            {name}
          </span>
          <span className="text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
            {state}
          </span>
        </div>
        <p className="text-[11px] mt-0.5 leading-snug" style={{ color: "var(--text-3)" }}>
          {detail}
        </p>
      </div>
    </div>
  );
}

export default function BrainPage() {
  const { products, isLoading: productsLoading, activeProductId, activeProduct } = useProducts();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  // Stable "now" so gravity and freshness do not shift on every re-render.
  const [now] = React.useState(() => Date.now());

  // Machine Map state
  const [activeTab, setActiveTab] = React.useState<"pipeline" | "machine">("pipeline");
  const [projection, setProjection] = React.useState<"radial" | "neural">("radial");
  const [armedLenses, setArmedLenses] = React.useState<ArmedLens[]>([]);
  const [machineSelectedId, setMachineSelectedId] = React.useState<string | null>(null);
  const [machineHoveredId, setMachineHoveredId] = React.useState<string | null>(null);

  const litSet = React.useMemo(
    () => computeLitSet(armedLenses, MACHINE_GRAPH.nodes, MACHINE_GRAPH.edges),
    [armedLenses],
  );

  const machineSelectedNode = React.useMemo(
    () => MACHINE_GRAPH.nodes.find(n => n.id === machineSelectedId) ?? null,
    [machineSelectedId],
  );

  function toggleLens(groupId: string, optionId: string) {
    setArmedLenses(prev => {
      const existing = prev.find(l => l.groupId === groupId);
      if (existing?.optionId === optionId || optionId === "all") {
        return prev.filter(l => l.groupId !== groupId);
      }
      const next = prev.filter(l => l.groupId !== groupId);
      return [...next, { groupId, optionId }];
    });
  }

  const notConfiguredCount = MACHINE_GRAPH.nodes.filter(n => n.status === "not_configured").length;
  const toolCount = distinctToolCount(MACHINE_GRAPH.nodes);
  const workerCount = new Set(MACHINE_GRAPH.nodes.filter(n => n.kind === "employee" || n.kind === "person").map(n => n.id.split("@")[0])).size;

  const graphQuery = trpc.leadgen.brain.graph.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );
  const countsQuery = trpc.leadgen.brain.counts.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );
  // Account-wide, not product-scoped: an address's grade does not belong to a product.
  const gradeLabelsQuery = trpc.deliverability.gradeLabels.useQuery();
  const aiQuery = trpc.leadgen.settings.getAiConfig.useQuery();

  const counts = countsQuery.data;
  const graph = graphQuery.data;
  const gradeLabels = gradeLabelsQuery.data ?? {};

  /* ---------------- Geometry, memoised on the payloads ---------------- */

  const ladder = React.useMemo(
    () => gateLadder(counts?.rungs ?? []),
    [counts?.rungs],
  );

  const graphGeometry = React.useMemo(() => {
    if (!graph) return brainGraph([], []);
    const { nodes, edges } = buildGraphInputs({
      leads: graph.nodes as unknown as BrainGraphLead[],
      productLabel: activeProduct?.name ?? "Active product",
      stageLabels: STAGE_LABELS,
      sourceLabels: SOURCE_LABELS,
      grades: counts?.grades ?? null,
      gradeLabels,
    });
    return brainGraph(nodes, edges);
  }, [graph, activeProduct?.name, counts?.grades, gradeLabels]);

  const core = React.useMemo(() => {
    if (!counts) return evidenceCore([], 0, null);
    const subsystems = buildSubsystems({
      ai: aiQuery.data
        ? { provider: aiQuery.data.provider, baseUrl: aiQuery.data.baseUrl, model: aiQuery.data.model }
        : undefined,
      cron: counts.cron,
      registry: counts.registry,
      hubs: counts.hubs,
      smtpEgress: counts.smtpEgress,
      deliverability: counts.deliverability,
      sent: counts.outreach.sent,
    });
    // The gauge measures proof-by-send against everything graded — the honest
    // denominator, which is null when nothing has ever been graded.
    const allGraded = counts.grades
      ? Object.values(counts.grades).reduce((s: number, n: any) => s + Number(n), 0)
      : null;
    const realSend = counts.grades?.confirmed_deliverable ?? 0;
    return evidenceCore(subsystems, realSend, allGraded);
  }, [counts, aiQuery.data]);

  const donut = React.useMemo(
    () => gradeDonut(buildGradeSlices(counts?.grades ?? null, gradeLabels)),
    [counts?.grades, gradeLabels],
  );

  const spine = React.useMemo(() => queueSpine(counts?.hubs ?? []), [counts?.hubs]);

  const lanes = React.useMemo(
    () => stallLanes(graph?.lanes ?? [], now),
    [graph?.lanes, now],
  );

  /* ---------------- Header facts ---------------- */

  const schedulesBroken = counts?.cron.schedules
    ? counts.cron.schedules.filter((s: any) => BROKEN_SCHEDULE_STATES.includes(s.state)).length
    : null;

  const subtitle = React.useMemo(() => {
    if (!counts) return [];
    return subtitleParts({
      totalLeads: counts.totals.total,
      // `tally` maps a null score_label to the literal key "null".
      unscored: counts.totals.score["null"] ?? 0,
      confirmedDeliverable: counts.grades ? (counts.grades.confirmed_deliverable ?? 0) : null,
      cronDegraded: counts.cron.degraded,
      schedulesBroken,
    });
  }, [counts, schedulesBroken]);

  const gaps = React.useMemo(() => {
    if (!counts) return [];
    return missingMetrics({
      // Nothing in the write path persists a probe outcome, so this is false by
      // construction rather than by measurement.
      probeRan: false,
      deliverabilityRows: counts.deliverability ? counts.deliverability.rowCount : null,
      sent: counts.outreach.sent,
      cronSchedules: counts.cron.schedules,
      registry: counts.registry,
    });
  }, [counts]);

  const selectedNode = React.useMemo(
    () => graphGeometry.nodes.find(n => n.id === selectedId) ?? null,
    [graphGeometry.nodes, selectedId],
  );

  /** Focus a lead from a stall lane by selecting its node in the graph. */
  const focusLead = React.useCallback((leadId: number) => {
    setSelectedId(`lead:${leadId}`);
  }, []);

  const focusedLeadId = selectedNode?.leadId ?? null;

  // Only claim "no product" once the list has actually resolved — during the
  // first paint `products` is an empty array because it has not loaded, which is
  // a different fact and must not be reported as an empty account.
  if (!productsLoading && products.length === 0) {
    return (
      <div className="container py-6 sm:py-8">
        <PageHeader
          eyebrow="Diagnostics"
          title="The Brain"
          subtitle="Gates · graph · evidence · queues · stalls"
        />
        <EmptyState
          glyph="◫"
          title="Create a product first"
          description="The brain is drawn per product — with none defined there is no pipeline to inspect. This is an empty account, not a zero result."
          action={
            <Link href="/products">
              <Button className="h-9 text-[10px] uppercase tracking-[0.18em]">Go to products</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const loading = productsLoading || countsQuery.isLoading || graphQuery.isLoading;

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Diagnostics"
        title="The Brain"
        subtitle={
          subtitle.length > 0
            ? subtitle.map(p => p.text).join(" · ")
            : "Gates · graph · evidence · queues · stalls"
        }
        actions={<ProductSelector />}
      />

      {/* Bad news first, with tone carried visually as well as in words. */}
      {subtitle.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 mb-6">
          {subtitle.map(part => (
            <Badge
              key={part.text}
              role={part.tone === "err" ? "err" : part.tone === "warn" ? "warn" : "muted"}
            >
              {part.text}
            </Badge>
          ))}
        </div>
      ) : null}

      {/* Tab toggle */}
      <div className="flex items-center gap-1 mb-6 p-1 w-fit" style={{ background: "var(--surface-1)", border: "1px solid var(--border)" }}>
        {(["pipeline", "machine"] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className="px-4 py-1.5 text-[11px] uppercase tracking-[0.12em] font-medium transition-colors"
            style={{
              background: activeTab === tab ? "var(--accent)" : "transparent",
              color: activeTab === tab ? "var(--bg)" : "var(--text-2)",
              cursor: "pointer",
              border: "none",
            }}
          >
            {tab === "pipeline" ? "Pipeline" : "Machine Map"}
          </button>
        ))}
      </div>

      {/* ── Machine Map tab ─────────────────────────────────────────────── */}
      {activeTab === "machine" && (
        <div className="space-y-4">
          {/* Health strip */}
          <div className="kg-health-strip">
            <span className="kg-health-item">
              {MACHINE_GRAPH.nodes.length} nodes · {MACHINE_GRAPH.edges.length} edges
            </span>
            <span className="kg-health-item ok">
              ● {toolCount} tools
            </span>
            <span className="kg-health-item ok">
              ● {workerCount} workers
            </span>
            {notConfiguredCount > 0 && (
              <span className="kg-health-item warn">
                ⚠ {notConfiguredCount} not configured
              </span>
            )}
          </div>

          {/* Lens rail */}
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {LENS_GROUPS.map(group => (
              <div key={group.id} className="flex items-center gap-1.5">
                <span className="text-[9px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
                  {group.label}
                </span>
                {group.options.map(opt => {
                  const armed = armedLenses.find(l => l.groupId === group.id);
                  const isActive = armed?.optionId === opt.id;
                  return (
                    <button
                      key={opt.id}
                      className={`kg-lens-pill${isActive ? " active" : ""}`}
                      onClick={() => toggleLens(group.id, opt.id)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Projection toggle + graph */}
          <Panel className="p-0 overflow-hidden relative" style={{ minHeight: 520 }}>
            {/* Drifting lattice background */}
            <div className="absolute inset-0 kg-grid pointer-events-none" />

            {/* Projection toggle */}
            <div className="absolute top-3 left-3 z-10 flex items-center gap-1 p-0.5" style={{ background: "var(--surface-1)", border: "1px solid var(--border)" }}>
              {(["radial", "neural"] as const).map(p => (
                <button
                  key={p}
                  onClick={() => setProjection(p)}
                  className="px-3 py-1 text-[9px] uppercase tracking-[0.12em] transition-colors"
                  style={{
                    background: projection === p ? "var(--accent)" : "transparent",
                    color: projection === p ? "var(--bg)" : "var(--text-2)",
                    cursor: "pointer",
                    border: "none",
                  }}
                >
                  {p}
                </button>
              ))}
            </div>

            {/* Detail card */}
            {machineSelectedNode && (
              <div className="kg-detail-card kg-panel">
                <div className="kg-detail-title">{machineSelectedNode.title ?? machineSelectedNode.label}</div>
                <p style={{ fontSize: 11, color: "var(--text-2)", marginTop: 4 }}>
                  {machineSelectedNode.detail ?? "—"}
                </p>
                {machineSelectedNode.status && (
                  <div className="kg-detail-meta">
                    Status: <span style={{
                      color: machineSelectedNode.status === "ok" ? "var(--ok)"
                        : machineSelectedNode.status === "warn" ? "var(--warn)"
                        : machineSelectedNode.status === "err" ? "var(--err)"
                        : "var(--text-3)"
                    }}>{machineSelectedNode.status.replace("_", " ")}</span>
                  </div>
                )}
                {machineSelectedNode.teamId && (
                  <div className="kg-detail-meta">Pillar: {machineSelectedNode.teamId}</div>
                )}
              </div>
            )}

            {/* Graph */}
            <div style={{ width: "100%", height: 520 }}>
              {projection === "radial" ? (
                <RevenueGraph
                  nodes={MACHINE_GRAPH.nodes}
                  edges={MACHINE_GRAPH.edges}
                  selectedId={machineSelectedId}
                  hoveredId={machineHoveredId}
                  litSet={litSet}
                  onSelect={setMachineSelectedId}
                  onHover={setMachineHoveredId}
                />
              ) : (
                <NeuralGraph
                  nodes={MACHINE_GRAPH.nodes}
                  edges={MACHINE_GRAPH.edges}
                  selectedId={machineSelectedId}
                  hoveredId={machineHoveredId}
                  litSet={litSet}
                  onSelect={setMachineSelectedId}
                  onHover={setMachineHoveredId}
                />
              )}
            </div>
          </Panel>

          {/* Legend */}
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 px-1">
            {([
              { label: "Operator", color: "var(--text)", shape: "○" },
              { label: "Pillar", color: "var(--accent)", shape: "○" },
              { label: "Playbook", color: "var(--text-2)", shape: "○" },
              { label: "AI Agent", color: "var(--accent)", shape: "●" },
              { label: "Human", color: "var(--warn)", shape: "●" },
              { label: "Tool", color: "var(--kg-tool, var(--brain-2))", shape: "◆" },
            ] as const).map(item => (
              <div key={item.label} className="flex items-center gap-1.5">
                <span style={{ color: item.color, fontSize: 10 }}>{item.shape}</span>
                <span className="text-[10px] uppercase tracking-[0.1em]" style={{ color: "var(--text-3)" }}>
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Pipeline tab ─────────────────────────────────────────────────── */}
      {activeTab === "pipeline" && loading ? (
        <div className="space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : activeTab === "pipeline" ? (
        <div className="space-y-8">
          {/* 1 — Gate ladder. The refusal story, first. */}
          <Panel className="p-4 sm:p-5">
            <GateLadder geometry={ladder} />
          </Panel>

          {/* 2 — The graph, with the page-owned detail panel beside it. */}
          <div className="grid gap-4 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px]">
            <Panel className="p-4 sm:p-5">
              <PipelineGraph geometry={graphGeometry} selectedId={selectedId} onSelect={setSelectedId} />
              {graph?.capped ? (
                <p className="text-[11px] mt-3" style={{ color: "var(--text-3)" }}>
                  Showing {graph.shown.toLocaleString()} of {graph.total.toLocaleString()} leads — the graph
                  is a sample capped at {graph.cap.toLocaleString()} nodes, not the whole pipeline.
                </p>
              ) : null}
            </Panel>
            <Panel className="p-4">
              <SectionLabel>Selection</SectionLabel>
              {selectedNode === null ? (
                <p className="text-xs leading-relaxed" style={{ color: "var(--text-3)" }}>
                  Nothing selected. Click a node to read its facts — no extra query is made, so what you see
                  here is exactly what the graph was drawn from.
                </p>
              ) : (
                <div className="space-y-3">
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                      {selectedNode.kind}
                    </p>
                    <p className="text-sm font-bold break-words" style={{ color: "var(--text)" }}>
                      {selectedNode.label}
                    </p>
                  </div>
                  <dl className="space-y-1.5">
                    {Object.entries(selectedNode.meta ?? {}).map(([key, value]) => (
                      <div key={key} className="flex items-baseline justify-between gap-3">
                        <dt className="text-[11px]" style={{ color: "var(--text-3)" }}>
                          {key}
                        </dt>
                        <dd
                          className="text-[11px] font-bold text-right break-words"
                          style={{ color: "var(--text-2)" }}
                        >
                          {value === null || value === undefined
                            ? NO_VALUE
                            : typeof value === "boolean"
                              ? value
                                ? "yes"
                                : "no"
                              : key === "updatedAt" && typeof value === "number"
                                ? new Date(value).toLocaleString()
                                : String(value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {selectedNode.scoreValue === null || selectedNode.scoreValue === undefined ? (
                    selectedNode.kind === "lead" ? (
                      <p className="text-[11px]" style={{ color: "var(--warn-t)" }}>
                        Unscored — this lead has no score, which is not the same as a cold score.
                      </p>
                    ) : null
                  ) : (
                    <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                      Score {selectedNode.scoreValue} ({selectedNode.scoreLabel ?? NO_VALUE})
                    </p>
                  )}
                  {selectedNode.leadId !== undefined ? (
                    <Link href={`/leads/${selectedNode.leadId}`}>
                      <Button className="h-8 w-full text-[10px] uppercase tracking-[0.18em]">
                        Open lead
                      </Button>
                    </Link>
                  ) : null}
                </div>
              )}
            </Panel>
          </div>

          {/* 3 — Evidence core, full width. Each ring row carries a sentence
              naming the literal fix for that subsystem, and those sentences are
              unreadable squeezed into a half-width column. */}
          <Panel className="p-4 sm:p-5">
            <EvidenceCore geometry={core} />
          </Panel>

          {/* 4 — Grade distribution, beneath the core whose gauge it explains. */}
          <Panel className="p-4 sm:p-5">
            <GradeDonut geometry={donut} />
            {counts?.gradesReason ? (
              <p className="text-[11px] mt-3" style={{ color: "var(--text-3)" }}>
                {counts.gradesReason}
              </p>
            ) : null}
          </Panel>

          {/* 4 — Queue spine, captioned by the live cron statement. */}
          <Panel className="p-4 sm:p-5">
            <QueueSpine
              geometry={spine}
              cronStatement={counts?.cron.statement ?? "Schedule state has not been read."}
              cronHealthy={counts ? !counts.cron.degraded : false}
            />
          </Panel>

          {/* 5 — Schedule health, named one row at a time. */}
          <Panel className="p-4 sm:p-5">
            <SectionLabel count={counts?.cron.schedules ? counts.cron.schedules.length : undefined}>
              Schedules
            </SectionLabel>
            {counts?.cron.schedules === null || counts?.cron.schedules === undefined ? (
              <p className="text-xs" style={{ color: "var(--err-t)" }}>
                {counts?.cron.unavailableReason ??
                  "Schedule state could not be read, so no claim is made about what is running."}
              </p>
            ) : counts.cron.schedules.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--err-t)" }}>
                No schedule is registered. Nothing on this account runs on a timer.
              </p>
            ) : (
              <div>
                {counts.cron.schedules.map((s: any) => (
                  <ScheduleRow key={s.name} name={s.name} state={s.state} detail={s.detail} />
                ))}
              </div>
            )}
          </Panel>

          {/* 6 — Stall lanes, cross-wired to the graph selection. */}
          <Panel className="p-4 sm:p-5">
            <StallLanes geometry={lanes} onFocusLead={focusLead} focusedLeadId={focusedLeadId} />
          </Panel>

          {/* 7 — Outreach counters, measured. */}
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Panel className="p-4">
              <Metric label="Sent" value={counts?.outreach.sent ?? null} hint="Messages dispatched" />
            </Panel>
            <Panel className="p-4">
              <Metric label="Drafts" value={counts?.outreach.drafts ?? null} hint="Written, never sent" />
            </Panel>
            <Panel className="p-4">
              <Metric label="Replied" value={counts?.outreach.replied ?? null} hint="Replies captured" />
            </Panel>
            <Panel className="p-4">
              <Metric
                label="Open replies"
                value={counts?.outreach.openReplies ?? null}
                hint="Awaiting your response"
              />
            </Panel>
          </div>

          {/* 8 — Absences, given their own panel rather than hidden. */}
          <Panel className="p-4 sm:p-5">
            <SectionLabel count={gaps.length}>Metrics this screen cannot show</SectionLabel>
            {gaps.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--text-3)" }}>
                Every metric on this screen has a measured source right now.
              </p>
            ) : (
              <div className="space-y-3">
                {gaps.map(gap => (
                  <div
                    key={`${gap.label}-${gap.source}`}
                    className="pt-3"
                    style={{ borderTop: "1px solid var(--border)" }}
                  >
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-xs font-bold" style={{ color: "var(--text)" }}>
                        {gap.label}
                      </span>
                      <span
                        className="text-[10px] uppercase tracking-[0.16em]"
                        style={{ color: "var(--text-3)" }}
                      >
                        {gap.source}
                      </span>
                    </div>
                    <p className="text-[11px] mt-1 leading-snug" style={{ color: "var(--text-3)" }}>
                      {gap.reason}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      ) : null}
    </div>
  );
}
