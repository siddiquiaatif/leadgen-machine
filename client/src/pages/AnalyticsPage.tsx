import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { useProducts } from "@/contexts/ProductContext";
import { ProductSelector } from "@/components/leadline/SwissBits";
import {
  PageHeader,
  EmptyState,
  Panel,
  Metric,
  Bar,
  TotalRow,
  Badge,
  Dot,
  Skeleton,
  SectionLabel,
  NO_VALUE,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";
import { PIPELINE_STAGES, SCORE_LABELS } from "../../../shared/leadgen";

/**
 * Score buckets get a glyph each so the four cells are distinguishable without
 * relying on colour, and `unscored` is deliberately styled as an absence
 * (dashed, muted) rather than a fourth grade of quality.
 */
const SCORE_GLYPH = { hot: "▲", warm: "◆", cold: "▽", unscored: "?" } as const;
const SCORE_ROLE = { hot: "err", warm: "warn", cold: "accent", unscored: "muted" } as const;

/** Funnel steps, ordered. Each step also names what its denominator is. */
const FUNNEL_GLYPH = ["◇", "→", "↩", "★"] as const;

export default function AnalyticsPage() {
  const { products, activeProductId } = useProducts();
  const { data: stats, isLoading } = trpc.leadgen.analytics.overview.useQuery(
    { productId: activeProductId },
    { enabled: !!activeProductId },
  );
  // Deliverability is account-wide — an address bounces regardless of which
  // product the outreach belonged to — so this query is not product-scoped.
  const { data: deliver, isLoading: deliverLoading } = trpc.deliverability.stats.useQuery();

  if (products.length === 0) {
    return (
      <div className="container py-6 sm:py-8">
        <PageHeader eyebrow="Measurement" title="Analytics" subtitle="Conversion funnel · scores · stage mix" />
        <EmptyState
          glyph="◫"
          title="Create a product first"
          description="Analytics are computed per product — with none defined there is nothing to measure yet. This is an empty account, not a zero result."
          action={
            <Link href="/products">
              <Button className="h-9 text-[10px] uppercase tracking-[0.18em]">Go to products</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const total = stats?.totalLeads ?? 0;
  const sent = stats?.outreachSent ?? 0;
  const replies = stats?.replies ?? 0;
  const meetings = stats?.meetingsBooked ?? 0;

  const funnel = [
    { label: "Leads found", value: total, sub: "Discovered or imported for this product" },
    { label: "Outreach sent", value: sent, sub: "Messages you actually dispatched" },
    { label: "Replies", value: replies, sub: "Replies captured in the inbox" },
    { label: "Meetings booked", value: meetings, sub: "Marked as booked by you" },
  ];
  // Every bar is measured against the widest step so the shape of the funnel is
  // readable; the printed percentage next to each value is relative to that
  // same base, and the caption below says so explicitly.
  const maxFunnel = Math.max(...funnel.map(f => f.value), 1);

  // Rates are derived, not measured — and are genuinely unknown (not 0%) when
  // the denominator is empty. That distinction is the whole point here.
  const replyRate = sent > 0 ? Math.round((replies / sent) * 100) : null;
  const meetingRate = total > 0 ? Math.round((meetings / total) * 100) : null;

  const scoreKeys = ["hot", "warm", "cold", "unscored"] as const;
  const scoreAccounted = scoreKeys.reduce((sum, k) => sum + (stats?.scoreDist?.[k] ?? 0), 0);
  const stageAccounted = PIPELINE_STAGES.reduce(
    (sum, s) => sum + (stats?.stageDist?.[s.key] ?? 0),
    0,
  );

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Measurement"
        title="Analytics"
        subtitle="Funnel · score mix · stage mix · deliverability"
        actions={<ProductSelector />}
      />

      {isLoading ? (
        <div className="space-y-6">
          <SectionLabel>Computing metrics</SectionLabel>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map(i => (
              <Panel key={i} className="p-4">
                <Metric label="Loading" value={null} loading />
              </Panel>
            ))}
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <>
          {/* ── Headline numbers ─────────────────────────────────────────── */}
          <SectionLabel count={4}>Headline</SectionLabel>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-8">
            <Panel className="p-4">
              <Metric label="Total leads" value={total} hint="Rows stored for this product" />
            </Panel>
            <Panel className="p-4">
              <Metric
                label="Reply rate"
                value={replyRate}
                unit={replyRate === null ? undefined : "%"}
                provenance="derived"
                hint={sent > 0 ? `${replies} of ${sent} sent` : "No outreach sent yet — rate undefined"}
              />
            </Panel>
            <Panel className="p-4" style={{ borderLeft: "3px solid var(--accent-t)" }}>
              <Metric
                label="Meeting rate"
                value={meetingRate}
                unit={meetingRate === null ? undefined : "%"}
                provenance="derived"
                accent
                hint={total > 0 ? `${meetings} of ${total} leads` : "No leads yet — rate undefined"}
              />
            </Panel>
            <Panel className="p-4">
              <Metric label="Meetings booked" value={meetings} hint="Counted when you mark one" />
            </Panel>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
            {/* ── Funnel ─────────────────────────────────────────────────── */}
            <section>
              <SectionLabel>Conversion funnel</SectionLabel>
              <Panel className="p-4 sm:p-5 space-y-4">
                {funnel.map((f, i) => (
                  <Bar
                    key={f.label}
                    label={f.label}
                    value={f.value}
                    total={maxFunnel}
                    glyph={FUNNEL_GLYPH[i]}
                    role={i === funnel.length - 1 ? "accent" : undefined}
                    sub={f.sub}
                  />
                ))}
                <p
                  className="text-[10px] leading-relaxed pt-2"
                  style={{ color: "var(--text-3)", borderTop: "1px solid var(--border-t)" }}
                >
                  Bars are scaled against the largest step ({maxFunnel.toLocaleString()}), not
                  against each other. A step showing 0 means nothing has been recorded at that
                  stage yet — it is not a failure rate.
                </p>
              </Panel>
            </section>

            {/* ── Distributions ──────────────────────────────────────────── */}
            <div className="space-y-6 lg:space-y-8">
              <section>
                <SectionLabel count={total}>Score distribution</SectionLabel>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {scoreKeys.map(k => {
                    const count = stats?.scoreDist?.[k] ?? 0;
                    const unscored = k === "unscored";
                    return (
                      <Panel
                        key={k}
                        className="p-3"
                        style={{
                          borderStyle: unscored ? "dashed" : undefined,
                          borderLeft: unscored ? undefined : `3px solid var(--${SCORE_ROLE[k] === "accent" ? "accent-t" : SCORE_ROLE[k]})`,
                        }}
                      >
                        <p className="flex items-center gap-1.5 mb-1.5">
                          <span aria-hidden className="text-[11px]" style={{ color: "var(--text-3)" }}>
                            {SCORE_GLYPH[k]}
                          </span>
                          <span
                            className="text-[9px] font-bold uppercase tracking-[0.16em] truncate"
                            style={{ color: "var(--text-3)" }}
                          >
                            {unscored ? "Unscored" : SCORE_LABELS[k]}
                          </span>
                        </p>
                        <p
                          className="text-2xl font-extrabold tabular-nums leading-none tracking-[-0.02em]"
                          style={{
                            color: count === 0 ? "var(--text-3)" : unscored ? "var(--text-2)" : "var(--text)",
                          }}
                        >
                          {count}
                        </p>
                      </Panel>
                    );
                  })}
                </div>
                <div className="mt-2">
                  <TotalRow label="Leads accounted for" value={total} accounted={scoreAccounted} />
                </div>
                <p className="text-[10px] mt-2 leading-relaxed" style={{ color: "var(--text-3)" }}>
                  "Unscored" is an absence of judgement, not a low grade — those leads have simply
                  never been through scoring.
                </p>
              </section>

              <section>
                <SectionLabel count={PIPELINE_STAGES.length}>Stage distribution</SectionLabel>
                <Panel className="p-4 space-y-3">
                  {PIPELINE_STAGES.map(s => (
                    <Bar
                      key={s.key}
                      label={s.label}
                      value={stats?.stageDist?.[s.key] ?? 0}
                      total={total}
                      glyph="▮"
                    />
                  ))}
                  <TotalRow label="Total leads" value={total} accounted={stageAccounted} />
                </Panel>
              </section>
            </div>
          </div>

          {/* ── Deliverability ───────────────────────────────────────────── */}
          <section className="mt-8">
            <SectionLabel
              actions={<Badge role="muted" ghost>Account-wide, not per product</Badge>}
            >
              Email deliverability
            </SectionLabel>
            <Panel className="p-4 sm:p-5">
              <div className="flex items-start gap-3 mb-5">
                <Dot state="warn" className="mt-1.5" />
                <p className="text-xs leading-relaxed max-w-2xl" style={{ color: "var(--text-2)" }}>
                  Only a real send can prove a mailbox exists. Mailbox-level SMTP probing is blocked
                  on this host, so an address starts as <strong>domain checked only</strong> and is
                  upgraded to <strong>proven</strong> once a delivery or bounce comes back from your
                  actual outreach. "Domain checked only" is therefore an unknown, not a pass.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                <Metric
                  label="Proven deliverable"
                  value={deliver?.confirmedDeliverable ?? null}
                  loading={deliverLoading}
                  accent
                  hint="A real send was accepted"
                />
                <Metric
                  label="Proven invalid"
                  value={deliver?.confirmedInvalid ?? null}
                  loading={deliverLoading}
                  hint="A real send hard-bounced"
                />
                <Metric
                  label="Suppressed"
                  value={deliver?.suppressed ?? null}
                  loading={deliverLoading}
                  hint="Blocked from further sending"
                />
                <Metric
                  label="Domain checked only"
                  value={deliver?.assessedOnly ?? null}
                  provenance="estimate"
                  loading={deliverLoading}
                  hint="Mailbox existence still unknown"
                />
              </div>
              {!deliverLoading && !deliver ? (
                <p className="text-[10px] mt-4" style={{ color: "var(--text-3)" }}>
                  Deliverability counts could not be loaded, so the four figures above read{" "}
                  {NO_VALUE} rather than zero.
                </p>
              ) : null}
            </Panel>
          </section>
        </>
      )}
    </div>
  );
}
