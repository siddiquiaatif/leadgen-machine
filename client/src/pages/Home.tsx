import { Link } from "wouter";
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { EmptyState, ProductSelector } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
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

/* ── Small presentational primitives (local to the dashboard) ───────────── */

function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3">
      <div className="flex items-center gap-2 min-w-0">
        <span className="swiss-square" />
        <h2 className="swiss-heading text-sm sm:text-base truncate">{children}</h2>
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  );
}

function Panel({
  children,
  className = "",
  accent,
}: {
  children: React.ReactNode;
  className?: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`brutalist-border bd-card ${accent ? "red-accent-border" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

function KpiTile({
  label,
  value,
  sub,
  accent,
  href,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
  href?: string;
}) {
  const body = (
    <div
      className={`brutalist-border bd-card p-3 sm:p-4 h-full flex flex-col justify-between transition-colors ${
        href ? "hover:bd-surface-low" : ""
      } ${accent ? "red-accent-border" : ""}`}
    >
      <p className="font-mono-label text-[9px] sm:text-[10px] bd-muted leading-tight">{label}</p>
      <p
        className={`swiss-heading text-2xl sm:text-3xl lg:text-4xl mt-2 tabular-nums ${
          accent ? "text-primary" : ""
        }`}
      >
        {value}
      </p>
      {sub ? (
        <p className="font-mono-label text-[9px] bd-muted mt-1 truncate">{sub}</p>
      ) : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block h-full">
      {body}
    </Link>
  ) : (
    body
  );
}

function MeterRow({
  label,
  count,
  pct,
  emphasis,
}: {
  label: string;
  count: number;
  pct: number;
  emphasis?: boolean;
}) {
  return (
    <div className="px-3 py-2.5 sm:px-4">
      <div className="flex items-baseline justify-between gap-3 mb-1.5">
        <span className="font-mono-label text-[10px] truncate" title={label}>
          {label}
        </span>
        <span className="swiss-heading text-sm tabular-nums shrink-0">{count}</span>
      </div>
      <div className="h-2 bd-surface-high w-full">
        <div
          className={`h-full ${emphasis ? "bg-primary" : "bg-foreground"}`}
          style={{ width: `${Math.min(100, pct)}%`, transition: "width 240ms cubic-bezier(0.23,1,0.32,1)" }}
        />
      </div>
    </div>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function Home() {
  const { products, isLoading: productsLoading, activeProductId, activeProduct } = useProducts();
  const [now] = useState(() => Date.now());

  const enabled = !!activeProductId;
  const { data: stats, isLoading: statsLoading } = trpc.leadgen.analytics.overview.useQuery(
    { productId: activeProductId },
    { enabled },
  );
  const { data: leadRows, isLoading: leadsLoading } = trpc.leadgen.leads.list.useQuery(
    { productId: activeProductId },
    { enabled },
  );
  const { data: activities } = trpc.leadgen.analytics.activities.useQuery();
  const { data: openReplies } = trpc.leadgen.inbox.openCount.useQuery(undefined, {
    refetchInterval: 60_000,
  });
  const { data: deliverability } = trpc.deliverability.stats.useQuery();
  const { data: provenance } = trpc.registry.provenance.useQuery();

  const leads = (leadRows ?? []) as unknown as DashboardLead[];

  const routes = useMemo(() => contactRoutes(leads), [leads]);
  const funnel = useMemo(() => enrichmentFunnel(leads), [leads]);
  const sources = useMemo(() => sourceMix(leads), [leads]);
  const industries = useMemo(() => topIndustries(leads), [leads]);
  const locations = useMemo(() => topLocations(leads), [leads]);
  const days = useMemo(() => momentum(leads, now), [leads, now]);
  const hotWaiting = useMemo(() => hotNotContacted(leads), [leads]);
  const stale = useMemo(() => staleLeads(leads, now), [leads, now]);

  const totalLeads = stats?.totalLeads ?? 0;
  const replies = stats?.replies ?? 0;
  const sent = stats?.outreachSent ?? 0;
  const meetings = stats?.meetingsBooked ?? 0;
  const replyRate = pctOf(replies, sent);
  const meetingRate = pctOf(meetings, replies);
  const suppressed = deliverability?.suppressed ?? 0;

  /* No product yet — nothing on this page can be scoped, so ask for one. */
  if (!productsLoading && products.length === 0) {
    return (
      <div className="container py-5 sm:py-6">
        <EmptyState
          title="Set up your first product"
          description="Define a product and its ideal customer profile. Leadline uses this to discover, research, score and reach out to leads."
          action={
            <Link href="/products">
              <Button className="font-mono-label text-xs h-11 px-6">Create product</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const loading = productsLoading || statsLoading || leadsLoading;

  return (
    <div className="container py-5 sm:py-6 max-w-[1600px]">
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="mb-5 sm:mb-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <span className="swiss-square" />
              <h1 className="swiss-heading text-2xl sm:text-3xl lg:text-4xl">Command Centre</h1>
            </div>
            <p className="font-mono-label text-[10px] bd-muted mt-2 ml-[1.4rem] truncate">
              {activeProduct?.name ?? "No product selected"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-auto">
              <ProductSelector />
            </div>
            <Link href="/leads" className="flex-1 sm:flex-none">
              <Button className="font-mono-label text-[10px] h-9 w-full sm:w-auto gap-2">
                <Search className="h-3.5 w-3.5" />
                Discover leads
              </Button>
            </Link>
            <Link href="/imports" className="flex-1 sm:flex-none">
              <Button
                variant="outline"
                className="font-mono-label text-[10px] h-9 w-full sm:w-auto gap-2 bd-card"
              >
                <Upload className="h-3.5 w-3.5" />
                Import
              </Button>
            </Link>
          </div>
        </div>
        <div className="swiss-rule mt-4 sm:mt-5" />
      </div>

      {/* ── Needs attention ───────────────────────────────────────────── */}
      {!loading && (hotWaiting > 0 || (openReplies?.count ?? 0) > 0 || suppressed > 0 || stale > 0) ? (
        <Panel accent className="mb-5 sm:mb-6">
          <div className="flex items-center gap-2 px-3 sm:px-4 pt-3">
            <AlertTriangle className="h-3.5 w-3.5 text-primary shrink-0" />
            <h2 className="font-mono-label text-[10px]">Needs attention</h2>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bd-line-bg mt-3">
            {[
              {
                label: "Hot, not contacted",
                value: hotWaiting,
                href: "/leads",
                accent: hotWaiting > 0,
              },
              {
                label: "Open replies",
                value: openReplies?.count ?? 0,
                href: "/inbox",
                accent: (openReplies?.count ?? 0) > 0,
              },
              { label: "Suppressed addresses", value: suppressed, href: "/analytics", accent: false },
              { label: "Untouched 14d+", value: stale, href: "/leads", accent: false },
            ].map(item => (
              <Link key={item.label} href={item.href} className="bd-card block">
                <div className="p-3 sm:p-4 h-full hover:bd-surface-low transition-colors">
                  <p className="font-mono-label text-[9px] bd-muted leading-tight">{item.label}</p>
                  <p
                    className={`swiss-heading text-2xl sm:text-3xl mt-1.5 tabular-nums ${
                      item.accent ? "text-primary" : ""
                    }`}
                  >
                    {pad2(item.value)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </Panel>
      ) : null}

      {/* ── KPI row ───────────────────────────────────────────────────── */}
      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map(i => (
            <Skeleton key={i} className="h-24 sm:h-28" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTile label="Total leads" value={String(totalLeads)} href="/leads" />
          <KpiTile
            label="Outreach sent"
            value={String(sent)}
            sub={`${routes.emailRoute} emailable`}
          />
          <KpiTile
            label="Replies"
            value={String(replies)}
            sub={sent > 0 ? `${replyRate}% of sent` : "No sends yet"}
            href="/inbox"
          />
          <KpiTile
            label="Meetings booked"
            value={String(meetings)}
            sub={replies > 0 ? `${meetingRate}% of replies` : "No replies yet"}
            accent
          />
        </div>
      )}

      {/* ── Main grid ─────────────────────────────────────────────────── */}
      <div className="grid gap-5 sm:gap-6 mt-5 sm:mt-6 lg:grid-cols-12">
        {/* Pipeline */}
        <section className="lg:col-span-7 xl:col-span-8">
          <SectionTitle
            right={
              <Link href="/pipeline">
                <Button variant="outline" size="sm" className="font-mono-label text-[9px] h-8 bd-card gap-1">
                  Board <ArrowUpRight className="h-3 w-3" />
                </Button>
              </Link>
            }
          >
            Pipeline
          </SectionTitle>
          <Panel>
            <div className="divide-y" style={{ borderColor: "var(--bd-line)" }}>
              {PIPELINE_STAGES.map(s => {
                const count = stats?.stageDist?.[s.key] ?? 0;
                return (
                  <MeterRow
                    key={s.key}
                    label={s.label}
                    count={count}
                    pct={pctOf(count, totalLeads)}
                    emphasis={s.key === "meeting_booked" || s.key === "closed"}
                  />
                );
              })}
            </div>
          </Panel>

          {/* Momentum */}
          <div className="mt-5 sm:mt-6">
            <SectionTitle>Leads added — last 7 days</SectionTitle>
            <Panel className="p-3 sm:p-4">
              <div className="flex items-end justify-between gap-1.5 sm:gap-3 h-28 sm:h-36">
                {days.map(d => (
                  <div key={d.date} className="flex-1 flex flex-col items-center justify-end h-full gap-1.5 min-w-0">
                    <span className="font-mono-label text-[9px] tabular-nums bd-muted">{d.count}</span>
                    <div
                      className={`w-full ${d.isToday ? "bg-primary" : "bg-foreground"}`}
                      style={{
                        height: `${d.heightPct}%`,
                        transition: "height 260ms cubic-bezier(0.23,1,0.32,1)",
                      }}
                      title={`${d.count} on ${d.date}`}
                    />
                    <span className="font-mono-label text-[8px] sm:text-[9px] bd-muted truncate w-full text-center">
                      {d.label}
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          {/* Where leads come from + who they are */}
          <div className="grid gap-5 sm:gap-6 mt-5 sm:mt-6 sm:grid-cols-2">
            <div>
              <SectionTitle>Lead sources</SectionTitle>
              <Panel>
                {sources.length === 0 ? (
                  <p className="font-mono-label text-[10px] bd-muted p-4">No leads yet.</p>
                ) : (
                  <div className="divide-y" style={{ borderColor: "var(--bd-line)" }}>
                    {sources.map(s => (
                      <MeterRow
                        key={s.key}
                        label={s.label}
                        count={s.count}
                        pct={s.pct}
                        emphasis={s.key === "places"}
                      />
                    ))}
                  </div>
                )}
              </Panel>
            </div>
            <div>
              <SectionTitle>Top industries</SectionTitle>
              <Panel>
                {industries.length === 0 ? (
                  <p className="font-mono-label text-[10px] bd-muted p-4">
                    No industry data captured yet.
                  </p>
                ) : (
                  <div className="divide-y" style={{ borderColor: "var(--bd-line)" }}>
                    {industries.map(i => (
                      <MeterRow key={i.label} label={i.label} count={i.count} pct={i.pct} />
                    ))}
                  </div>
                )}
              </Panel>
            </div>
          </div>
        </section>

        {/* Right rail */}
        <aside className="lg:col-span-5 xl:col-span-4 space-y-5 sm:space-y-6">
          {/* Score split */}
          <div>
            <SectionTitle>Score split</SectionTitle>
            <div className="grid grid-cols-4 gap-px bd-line-bg brutalist-border">
              {(["hot", "warm", "cold"] as const).map(k => (
                <div key={k} className="bd-card p-2.5 sm:p-3 text-center">
                  <p className="font-mono-label text-[9px] bd-muted mb-1">{SCORE_LABELS[k]}</p>
                  <p
                    className={`swiss-heading text-xl sm:text-2xl tabular-nums ${
                      k === "hot" ? "text-primary" : ""
                    }`}
                  >
                    {stats?.scoreDist?.[k] ?? 0}
                  </p>
                </div>
              ))}
              <div className="bd-card p-2.5 sm:p-3 text-center">
                <p className="font-mono-label text-[9px] bd-muted mb-1">Unscored</p>
                <p className="swiss-heading text-xl sm:text-2xl tabular-nums">
                  {stats?.scoreDist?.unscored ?? 0}
                </p>
              </div>
            </div>
          </div>

          {/* Contactability */}
          <div>
            <SectionTitle>Can we reach them?</SectionTitle>
            <Panel className="p-3 sm:p-4">
              <div className="flex h-3 w-full bd-surface-high overflow-hidden">
                <div
                  className="bg-primary h-full"
                  style={{ width: `${pctOf(routes.emailRoute, routes.total)}%` }}
                />
                <div
                  className="bg-foreground h-full"
                  style={{ width: `${pctOf(routes.phoneOnly, routes.total)}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-2 mt-3">
                <div>
                  <p className="font-mono-label text-[9px] bd-muted flex items-center gap-1">
                    <Mail className="h-3 w-3" /> Email
                  </p>
                  <p className="swiss-heading text-lg sm:text-xl text-primary tabular-nums">
                    {routes.emailRoute}
                  </p>
                </div>
                <div>
                  <p className="font-mono-label text-[9px] bd-muted flex items-center gap-1">
                    <Phone className="h-3 w-3" /> Phone only
                  </p>
                  <p className="swiss-heading text-lg sm:text-xl tabular-nums">{routes.phoneOnly}</p>
                </div>
                <div>
                  <p className="font-mono-label text-[9px] bd-muted">No route</p>
                  <p className="swiss-heading text-lg sm:text-xl tabular-nums">{routes.noRoute}</p>
                </div>
              </div>
              {routes.noRoute > 0 ? (
                <Link href="/leads">
                  <Button
                    variant="outline"
                    size="sm"
                    className="font-mono-label text-[9px] h-8 mt-3 w-full bd-card"
                  >
                    Find contact info for {routes.noRoute}
                  </Button>
                </Link>
              ) : null}
            </Panel>
          </div>

          {/* Enrichment depth */}
          <div>
            <SectionTitle>Enrichment depth</SectionTitle>
            <Panel>
              <div className="divide-y" style={{ borderColor: "var(--bd-line)" }}>
                <MeterRow
                  label="Researched"
                  count={funnel.researched}
                  pct={pctOf(funnel.researched, funnel.total)}
                />
                <MeterRow
                  label="Contacts enriched"
                  count={funnel.enriched}
                  pct={pctOf(funnel.enriched, funnel.total)}
                />
                <MeterRow
                  label="Verified extract"
                  count={funnel.verified}
                  pct={pctOf(funnel.verified, funnel.total)}
                  emphasis
                />
              </div>
            </Panel>
          </div>

          {/* Register coverage */}
          <div>
            <SectionTitle
              right={
                <Link href="/lookup">
                  <Button variant="outline" size="sm" className="font-mono-label text-[9px] h-8 bd-card gap-1">
                    Lookup <ArrowUpRight className="h-3 w-3" />
                  </Button>
                </Link>
              }
            >
              Official registers
            </SectionTitle>
            <Panel className="p-3 sm:p-4">
              <div className="flex items-center gap-2 mb-2">
                <Landmark className="h-3.5 w-3.5 bd-muted shrink-0" />
                <p className="font-mono-label text-[9px] bd-muted">
                  Marketable entities under an open licence
                </p>
              </div>
              <p className="swiss-heading text-3xl sm:text-4xl text-primary tabular-nums">
                {compactCount(provenance?.marketableEntityCount ?? 0)}
              </p>
              <p className="font-mono-label text-[9px] bd-muted mt-1">
                of {compactCount(provenance?.totalEntityCount ?? 0)} published ·{" "}
                {provenance?.marketable.length ?? 0} of{" "}
                {(provenance?.marketable.length ?? 0) + (provenance?.nonMarketable.length ?? 0)}{" "}
                jurisdictions
              </p>
              <div className="flex flex-wrap gap-1.5 mt-3">
                {(provenance?.marketable ?? []).map(j => (
                  <span
                    key={j}
                    className="font-mono-label text-[9px] px-1.5 py-0.5 bg-foreground text-background"
                  >
                    {j}
                  </span>
                ))}
              </div>
            </Panel>
          </div>

          {/* Top locations */}
          <div>
            <SectionTitle>Top locations</SectionTitle>
            <Panel>
              {locations.length === 0 ? (
                <p className="font-mono-label text-[10px] bd-muted p-4">No location data yet.</p>
              ) : (
                <div className="divide-y" style={{ borderColor: "var(--bd-line)" }}>
                  {locations.map(l => (
                    <MeterRow key={l.label} label={l.label} count={l.count} pct={l.pct} />
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </aside>
      </div>

      {/* ── Activity ──────────────────────────────────────────────────── */}
      <div className="mt-6 sm:mt-8">
        <SectionTitle
          right={
            <Link href="/activity">
              <Button variant="outline" size="sm" className="font-mono-label text-[9px] h-8 bd-card gap-1">
                All activity <ArrowUpRight className="h-3 w-3" />
              </Button>
            </Link>
          }
        >
          Recent activity
        </SectionTitle>
        <Panel>
          {(activities ?? []).length === 0 ? (
            <div className="p-4 flex items-center gap-2">
              <InboxIcon className="h-3.5 w-3.5 bd-muted" />
              <p className="font-mono-label text-[10px] bd-muted">No activity yet.</p>
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: "var(--bd-line)" }}>
              {(activities ?? []).slice(0, 8).map(a => (
                <div
                  key={a.id}
                  className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4"
                >
                  <span
                    className={`font-mono-label text-[9px] shrink-0 sm:w-44 ${
                      isNotableActivity(a.type) ? "text-primary" : "bd-muted"
                    }`}
                  >
                    {activityTitle(a.type)}
                  </span>
                  <span className="text-xs sm:text-sm min-w-0 sm:flex-1 break-words">{a.detail}</span>
                  <span className="font-mono-label text-[9px] bd-muted shrink-0 sm:text-right sm:w-36">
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
