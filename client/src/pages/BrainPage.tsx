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
      ? Object.values(counts.grades).reduce((s, n) => s + n, 0)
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
    ? counts.cron.schedules.filter(s => BROKEN_SCHEDULE_STATES.includes(s.state)).length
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

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : (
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
                {counts.cron.schedules.map(s => (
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
      )}
    </div>
  );
}
