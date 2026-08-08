import { Link } from "wouter";
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { ProductSelector } from "@/components/leadline/SwissBits";
import {
  Badge,
  Bar,
  EmptyState,
  Metric,
  NO_VALUE,
  PageHeader,
  Panel,
  SectionLabel,
  Skeleton,
  TotalRow,
  foldTail,
} from "@/components/leadline/Terminal";
import { BarSeries, DonutChart, StageSpine } from "@/components/leadline/Charts";
import { Button } from "@/components/ui/button";
import {
  activityTitle,
  compactCount,
  contactRoutes,
  enrichmentFunnel,
  hotNotContacted,
  isNotableActivity,
  momentum,
  pad2,
  pctOf,
  sourceMix,
  staleLeads,
  topIndustries,
  topLocations,
  type DashboardLead,
} from "@/lib/dashboardMetrics";
import { PIPELINE_STAGES, SCORE_LABELS } from "../../../shared/leadgen";
import {
  AlertTriangle,
  ArrowUpRight,
  Inbox as InboxIcon,
  Landmark,
  Mail,
  Phone,
  Search,
  Upload,
} from "lucide-react";

export default function Home() {
  const { products, isLoading: productsLoading, activeProductId, activeProduct } = useProducts();
  const [now] = useState(() => Date.now());

  const enabled = !!activeProductId;
  const { data: stats, isLoading: statsLoading } = trpc.leadgen.analytics.overview.useQuery(
    { productId: activeProductId },
    // `overview` is a heavy multi-table aggregate. It has no refetchInterval, so
    // its repeat count in the network log came purely from remount/focus refetch.
    // Mutations that change these numbers call `overview.invalidate()`, so a
    // staleTime cannot make the dashboard show stale figures after an action.
    { enabled, staleTime: 30_000 },
  );
  const { data: leadRows, isLoading: leadsLoading } = trpc.leadgen.leads.list.useQuery(
    { productId: activeProductId },
    { enabled, staleTime: 15_000 },
  );
  const { data: activities } = trpc.leadgen.analytics.activities.useQuery(undefined, {
    staleTime: 30_000,
  });
  const { data: openReplies } = trpc.leadgen.inbox.openCount.useQuery(undefined, {
    refetchInterval: 60_000,
    staleTime: 60_000,
  });
  const { data: deliverability } = trpc.deliverability.stats.useQuery(undefined, {
    staleTime: 60_000,
  });
  const { data: provenance } = trpc.registry.provenance.useQuery(undefined, {
    staleTime: 60_000,
  });

  const leads = (leadRows ?? []) as unknown as DashboardLead[];

  const routes = useMemo(() => contactRoutes(leads), [leads]);
  const funnel = useMemo(() => enrichmentFunnel(leads), [leads]);
  const sources = useMemo(() => sourceMix(leads), [leads]);
  const industries = useMemo(() => topIndustries(leads), [leads]);
  const locations = useMemo(() => topLocations(leads), [leads]);
  const days = useMemo(() => momentum(leads, now), [leads, now]);
  const hotWaiting = useMemo(() => hotNotContacted(leads), [leads]);
  const stale = useMemo(() => staleLeads(leads, now), [leads, now]);

  /* Fold long tails so a distribution never lies by omission. */
  const industryFold = useMemo(
    () => foldTail(industries.map(i => ({ label: i.label, value: i.count })), 6),
    [industries],
  );
  const locationFold = useMemo(
    () => foldTail(locations.map(l => ({ label: l.label, value: l.count })), 6),
    [locations],
  );

  const loading = productsLoading || statsLoading || leadsLoading;

  const totalLeads = stats?.totalLeads ?? 0;
  const replies = stats?.replies ?? 0;
  const sent = stats?.outreachSent ?? 0;
  const meetings = stats?.meetingsBooked ?? 0;

  /* No product yet — nothing on this page can be scoped, so ask for one. */
  if (!productsLoading && products.length === 0) {
    return (
      <div className="container py-6">
        <EmptyState
          title="Set up your first product"
          description="Define a product and its ideal customer profile. Leadline uses this to discover, research, score and reach out to leads."
          action={
            <Link href="/products">
              <Button className="h-11 px-6 text-[11px] uppercase tracking-[0.18em]">
                Create product
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  const stageData = PIPELINE_STAGES.map(s => ({
    key: s.key,
    label: s.label,
    value: stats?.stageDist?.[s.key] ?? 0,
  }));

  const scoreData = (["hot", "warm", "cold", "unscored"] as const).map(k => ({
    key: k,
    label: k === "unscored" ? "Unscored" : SCORE_LABELS[k],
    value: stats?.scoreDist?.[k] ?? 0,
  }));

  return (
    <div className="container py-6 max-w-[1600px]">
      <PageHeader
        eyebrow="Module 01"
        title="Command Centre"
        subtitle={activeProduct?.name ?? "No product selected"}
        actions={
          <>
            <div className="w-full sm:w-auto">
              <ProductSelector />
            </div>
            <Link href="/leads" className="flex-1 sm:flex-none">
              <Button className="h-9 w-full sm:w-auto gap-2 text-[10px] uppercase tracking-[0.18em]">
                <Search className="h-3.5 w-3.5" />
                Discover leads
              </Button>
            </Link>
            <Link href="/imports" className="flex-1 sm:flex-none">
              <Button
                variant="outline"
                className="h-9 w-full sm:w-auto gap-2 text-[10px] uppercase tracking-[0.18em]"
              >
                <Upload className="h-3.5 w-3.5" />
                Import
              </Button>
            </Link>
          </>
        }
      />

      {/* ── Needs attention ───────────────────────────────────────────── */}
      {!loading && (hotWaiting > 0 || (openReplies?.count ?? 0) > 0 || (deliverability?.suppressed ?? 0) > 0 || stale > 0) ? (
        <Panel className="mb-6" style={{ borderLeftWidth: "3px", borderLeftColor: "var(--warn)" }}>
          <div className="flex items-center gap-2 px-4 pt-3">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--warn)" }} />
            <h2 className="text-[10px] font-bold uppercase tracking-[0.2em]">Needs attention</h2>
          </div>
          <div
            className="grid grid-cols-2 lg:grid-cols-4 mt-3"
            style={{ gap: "1px", background: "var(--border-t)" }}
          >
            {[
              { label: "Hot, not contacted", value: hotWaiting, href: "/leads", accent: hotWaiting > 0 },
              {
                label: "Open replies",
                value: openReplies?.count,
                href: "/inbox",
                accent: (openReplies?.count ?? 0) > 0,
              },
              {
                label: "Suppressed addresses",
                value: deliverability?.suppressed,
                href: "/analytics",
                accent: false,
              },
              { label: "Untouched 14d+", value: stale, href: "/leads", accent: false },
            ].map(item => (
              <Link
                key={item.label}
                href={item.href}
                className="block hoverable"
                style={{ background: "var(--surface-2)" }}
              >
                <div className="p-4 h-full">
                  <Metric
                    label={item.label}
                    value={item.value === undefined ? undefined : pad2(item.value)}
                    loading={item.value === undefined}
                    provenance="measured"
                    accent={item.accent}
                    size="md"
                  />
                </div>
              </Link>
            ))}
          </div>
        </Panel>
      ) : null}

      {/* ── KPI row ───────────────────────────────────────────────────── */}
      <div
        className="grid grid-cols-2 lg:grid-cols-4"
        style={{ gap: "1px", background: "var(--border-t)" }}
      >
        {loading
          ? [1, 2, 3, 4].map(i => (
              <div key={i} className="p-4" style={{ background: "var(--surface-2)" }}>
                <Skeleton className="h-16" />
              </div>
            ))
          : [
              {
                label: "Total leads",
                value: totalLeads,
                hint: "Rows in this product",
                href: "/leads",
              },
              {
                label: "Outreach sent",
                value: sent,
                hint: `${routes.emailRoute} reachable by email`,
              },
              {
                label: "Replies",
                value: replies,
                hint: sent > 0 ? `${pctOf(replies, sent)}% of sent` : "No sends yet",
                href: "/inbox",
              },
              {
                label: "Meetings booked",
                value: meetings,
                hint: replies > 0 ? `${pctOf(meetings, replies)}% of replies` : "No replies yet",
                accent: true,
              },
            ].map(k => {
              const body = (
                <div className="p-4 h-full" style={{ background: "var(--surface-2)" }}>
                  <Metric
                    label={k.label}
                    value={k.value}
                    provenance="measured"
                    hint={k.hint}
                    accent={k.accent}
                    size="lg"
                  />
                </div>
              );
              return k.href ? (
                <Link key={k.label} href={k.href} className="block hoverable">
                  {body}
                </Link>
              ) : (
                <div key={k.label}>{body}</div>
              );
            })}
      </div>

      {/* ── Main grid ─────────────────────────────────────────────────── */}
      <div className="grid gap-6 mt-6 grid-cols-1 lg:grid-cols-12">
        <section className="lg:col-span-7 xl:col-span-8">
          {/* Pipeline — stage-to-stage conversion is the story, so use the spine */}
          <SectionLabel
            count={totalLeads}
            actions={
              <Link href="/pipeline">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1 text-[9px] uppercase tracking-[0.18em]"
                >
                  Board <ArrowUpRight className="h-3 w-3" />
                </Button>
              </Link>
            }
          >
            Pipeline
          </SectionLabel>
          <Panel className="p-4">
            <StageSpine
              stages={stageData}
              provenance="measured"
              emptyNote="No leads in this product yet, so there are no stages to show."
            />
          </Panel>

          {/* Momentum */}
          <div className="mt-6">
            <SectionLabel>Leads added &mdash; last 7 days</SectionLabel>
            <Panel className="p-4">
              <BarSeries
                data={days.map(d => ({ label: d.label, value: d.count }))}
                height={140}
                provenance="measured"
                emptyNote="No leads were created in the last seven days."
              />
            </Panel>
          </div>

          {/* Sources + industries */}
          <div className="grid gap-6 mt-6 sm:grid-cols-2">
            <div>
              <SectionLabel count={sources.length}>Lead sources</SectionLabel>
              <Panel className="p-4">
                {sources.length === 0 ? (
                  <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                    No leads yet, so no sources have been recorded.
                  </p>
                ) : (
                  <>
                    <DonutChart
                      data={sources.map(s => ({ label: s.label, value: s.count }))}
                      provenance="measured"
                      centerLabel="Leads"
                    />
                    <TotalRow
                      value={totalLeads}
                      accounted={sources.reduce((n, s) => n + s.count, 0)}
                    />
                  </>
                )}
              </Panel>
            </div>
            <div>
              <SectionLabel count={industries.length}>Top industries</SectionLabel>
              <Panel className="p-4">
                {industries.length === 0 ? (
                  <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                    No industry has been captured on any lead yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {industryFold.rows.map(i => (
                      <Bar
                        key={i.label}
                        label={i.label}
                        value={i.value}
                        total={totalLeads}
                        provenance="measured"
                      />
                    ))}
                    {industryFold.other > 0 ? (
                      <Bar
                        label={`Other (${industryFold.otherCount})`}
                        value={industryFold.other}
                        total={totalLeads}
                        role="muted"
                        provenance="derived"
                      />
                    ) : null}
                    <TotalRow
                      value={totalLeads}
                      accounted={industries.reduce((n, i) => n + i.count, 0)}
                    />
                  </div>
                )}
              </Panel>
            </div>
          </div>
        </section>

        {/* Right rail */}
        <aside className="lg:col-span-5 xl:col-span-4 space-y-6">
          <div>
            <SectionLabel>Score split</SectionLabel>
            <Panel className="p-4">
              <div className="space-y-2.5">
                {scoreData.map(s => (
                  <Bar
                    key={s.key}
                    label={s.label}
                    value={s.value}
                    total={totalLeads}
                    role={s.key === "hot" ? "accent" : s.key === "unscored" ? "muted" : undefined}
                    provenance={s.key === "unscored" ? "unknown" : "measured"}
                    sub={s.key === "unscored" ? "Not researched yet" : undefined}
                  />
                ))}
                <TotalRow
                  value={totalLeads}
                  accounted={scoreData.reduce((n, s) => n + s.value, 0)}
                />
              </div>
            </Panel>
          </div>

          {/* Contactability */}
          <div>
            <SectionLabel>Can we reach them?</SectionLabel>
            <Panel className="p-4">
              <div className="space-y-2.5">
                <Bar
                  label="Email"
                  value={routes.emailRoute}
                  total={routes.total}
                  role="accent"
                  provenance="measured"
                />
                <Bar
                  label="Phone only"
                  value={routes.phoneOnly}
                  total={routes.total}
                  provenance="measured"
                />
                <Bar
                  label="No route"
                  value={routes.noRoute}
                  total={routes.total}
                  role="muted"
                  provenance="measured"
                  sub="No email and no phone found"
                />
                <TotalRow
                  value={routes.total}
                  accounted={routes.emailRoute + routes.phoneOnly + routes.noRoute}
                />
              </div>
              <div className="flex items-center gap-4 mt-3">
                <span
                  className="flex items-center gap-1.5 text-[10px] tabular-nums"
                  style={{ color: "var(--text-3)" }}
                >
                  <Mail className="h-3 w-3" /> {routes.emailRoute}
                </span>
                <span
                  className="flex items-center gap-1.5 text-[10px] tabular-nums"
                  style={{ color: "var(--text-3)" }}
                >
                  <Phone className="h-3 w-3" /> {routes.phoneOnly}
                </span>
              </div>
              {routes.noRoute > 0 ? (
                <Link href="/leads">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 mt-3 w-full text-[9px] uppercase tracking-[0.18em]"
                  >
                    Find contact info for {routes.noRoute}
                  </Button>
                </Link>
              ) : null}
            </Panel>
          </div>

          {/* Enrichment depth */}
          <div>
            <SectionLabel>Enrichment depth</SectionLabel>
            <Panel className="p-4">
              <div className="space-y-2.5">
                <Bar
                  label="Researched"
                  value={funnel.researched}
                  total={funnel.total}
                  provenance="measured"
                />
                <Bar
                  label="Contacts enriched"
                  value={funnel.enriched}
                  total={funnel.total}
                  provenance="measured"
                />
                <Bar
                  label="Verified extract"
                  value={funnel.verified}
                  total={funnel.total}
                  role="accent"
                  provenance="measured"
                  sub="Directors resolved, every contact tested"
                />
                <TotalRow label="Leads" value={funnel.total} />
              </div>
            </Panel>
          </div>

          {/* Register coverage */}
          <div>
            <SectionLabel
              actions={
                <Link href="/lookup">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1 text-[9px] uppercase tracking-[0.18em]"
                  >
                    Lookup <ArrowUpRight className="h-3 w-3" />
                  </Button>
                </Link>
              }
            >
              Official registers
            </SectionLabel>
            <Panel className="p-4">
              <div className="flex items-center gap-2 mb-3">
                <Landmark className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--text-3)" }} />
                <p
                  className="text-[10px] uppercase tracking-[0.18em]"
                  style={{ color: "var(--text-3)" }}
                >
                  Marketable entities under an open licence
                </p>
              </div>
              <Metric
                label="Entities"
                value={provenance ? compactCount(provenance.marketableEntityCount) : undefined}
                loading={!provenance}
                provenance="measured"
                size="lg"
                hint={
                  provenance
                    ? `of ${compactCount(provenance.totalEntityCount)} published \u00b7 ${provenance.marketable.length} of ${provenance.marketable.length + provenance.nonMarketable.length} jurisdictions`
                    : undefined
                }
              />
              <div className="flex flex-wrap gap-1.5 mt-3">
                {provenance === undefined ? (
                  <span className="text-[10px]" style={{ color: "var(--text-3)" }}>
                    {NO_VALUE}
                  </span>
                ) : (
                  provenance.marketable.map(j => (
                    <Badge key={j} role="ok">
                      {j}
                    </Badge>
                  ))
                )}
              </div>
            </Panel>
          </div>

          {/* Top locations */}
          <div>
            <SectionLabel count={locations.length}>Top locations</SectionLabel>
            <Panel className="p-4">
              {locations.length === 0 ? (
                <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                  No location has been captured on any lead yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {locationFold.rows.map(l => (
                    <Bar
                      key={l.label}
                      label={l.label}
                      value={l.value}
                      total={totalLeads}
                      provenance="measured"
                    />
                  ))}
                  {locationFold.other > 0 ? (
                    <Bar
                      label={`Other (${locationFold.otherCount})`}
                      value={locationFold.other}
                      total={totalLeads}
                      role="muted"
                      provenance="derived"
                    />
                  ) : null}
                  <TotalRow
                    value={totalLeads}
                    accounted={locations.reduce((n, l) => n + l.count, 0)}
                  />
                </div>
              )}
            </Panel>
          </div>
        </aside>
      </div>

      {/* ── Activity ──────────────────────────────────────────────────── */}
      <div className="mt-8">
        <SectionLabel
          count={(activities ?? []).length}
          actions={
            <Link href="/activity">
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1 text-[9px] uppercase tracking-[0.18em]"
              >
                All activity <ArrowUpRight className="h-3 w-3" />
              </Button>
            </Link>
          }
        >
          Recent activity
        </SectionLabel>
        <Panel>
          {activities === undefined ? (
            <div className="p-4 space-y-2">
              <Skeleton className="h-4" />
              <Skeleton className="h-4" />
            </div>
          ) : activities.length === 0 ? (
            <div className="p-4 flex items-center gap-2">
              <InboxIcon className="h-3.5 w-3.5" style={{ color: "var(--text-3)" }} />
              <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                Nothing has happened in this workspace yet.
              </p>
            </div>
          ) : (
            <div>
              {activities.slice(0, 8).map(a => (
                <div
                  key={a.id}
                  className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4"
                  style={{ borderTop: "1px solid var(--border-t)" }}
                >
                  <span
                    className="text-[10px] uppercase tracking-[0.18em] shrink-0 sm:w-44"
                    style={{
                      color: isNotableActivity(a.type) ? "var(--accent-t)" : "var(--text-3)",
                    }}
                  >
                    {activityTitle(a.type)}
                  </span>
                  <span
                    className="text-[12px] min-w-0 sm:flex-1 break-words"
                    style={{ color: "var(--text-2)" }}
                  >
                    {a.detail}
                  </span>
                  <span
                    className="text-[10px] tabular-nums shrink-0 sm:text-right sm:w-36"
                    style={{ color: "var(--text-3)" }}
                  >
                    {new Date(a.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
