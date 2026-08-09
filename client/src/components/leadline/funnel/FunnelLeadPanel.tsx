/**
 * FunnelLeadPanel.tsx
 *
 * Slide-out side panel that shows full lead details and extraction history
 * when a node is clicked on the Funnel canvas.
 */
import * as React from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  X, ExternalLink, Mail, Phone, User, Building2, MapPin, Globe,
  Clock, CheckCircle2, AlertCircle, Loader2, Activity, ArrowRight,
} from "lucide-react";
import { type FunnelJourney, HUB_LABELS, SEGMENT_LABELS } from "@/lib/viz/funnelModel";

// ─── Helpers ─────────────────────────────────────────────────────────────────
function relTime(ms: number): string {
  const diff = Date.now() - ms;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function StatusDot({ status }: { status: string }) {
  const color =
    status === "done" ? "var(--ok)" :
    status === "enriching" || status === "extracting" ? "var(--funnel-warm)" :
    status === "failed" ? "var(--destructive)" :
    "var(--text-3)";
  const isSpinning = status === "enriching" || status === "extracting";
  return (
    <span
      className={isSpinning ? "animate-spin" : ""}
      style={{
        display: "inline-block",
        width: 8,
        height: 8,
        borderRadius: "50%",
        background: color,
        flexShrink: 0,
      }}
    />
  );
}

function ActivityIcon({ type }: { type: string }) {
  if (type.includes("research")) return <Activity className="h-3 w-3" style={{ color: "var(--funnel-s1)" }} />;
  if (type.includes("enrich")) return <User className="h-3 w-3" style={{ color: "var(--funnel-s2)" }} />;
  if (type.includes("extract") || type.includes("verify")) return <CheckCircle2 className="h-3 w-3" style={{ color: "var(--ok)" }} />;
  if (type.includes("hot")) return <span style={{ color: "var(--funnel-hot)", fontSize: 10 }}>◆</span>;
  if (type.includes("fail") || type.includes("error")) return <AlertCircle className="h-3 w-3" style={{ color: "var(--destructive)" }} />;
  return <Clock className="h-3 w-3" style={{ color: "var(--text-3)" }} />;
}

function activityLabel(type: string, detail: string | null): string {
  if (detail && detail.length < 80) return detail;
  const map: Record<string, string> = {
    lead_created: "Lead created",
    research_done: "Research completed",
    scored: "Lead scored",
    contact_enriched: "Contact info found",
    verified_extract_done: "Contacts verified",
    hot_lead_alert: "Hot lead detected",
    outreach_sent: "Outreach sent",
    reply_received: "Reply received",
    meeting_confirmed: "Meeting confirmed",
    followup_auto_sent: "Follow-up sent",
  };
  return map[type] ?? type.replace(/_/g, " ");
}

// ─── Panel ────────────────────────────────────────────────────────────────────
interface Props {
  journey: FunnelJourney | null;
  onClose: () => void;
}

export function FunnelLeadPanel({ journey, onClose }: Props) {
  const isOpen = journey !== null;

  const { data, isLoading } = trpc.leadgen.funnel.leadDetail.useQuery(
    { leadId: journey?.id ?? 0 },
    { enabled: !!journey, staleTime: 30_000 },
  );

  const lead = data?.lead;
  const activities = data?.activities ?? [];

  // Close on Escape
  React.useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isOpen, onClose]);

  // Hub label and color
  const hubLabel = journey ? HUB_LABELS[journey.hub] : "";
  const hubColor = journey
    ? ["var(--funnel-s0)","var(--funnel-s1)","var(--funnel-s2)","var(--funnel-s3)","var(--funnel-hot)"][journey.hub]
    : "var(--text-3)";

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40"
        style={{
          background: "rgba(0,0,0,0.35)",
          opacity: isOpen ? 1 : 0,
          pointerEvents: isOpen ? "auto" : "none",
          transition: "opacity 200ms ease-out",
        }}
        onClick={onClose}
      />

      {/* Panel */}
      <div
        className="fixed right-0 top-0 bottom-0 z-50 flex flex-col overflow-hidden"
        style={{
          width: 380,
          background: "var(--surface-1)",
          borderLeft: "1px solid var(--border-t)",
          transform: isOpen ? "translateX(0)" : "translateX(100%)",
          transition: "transform 240ms cubic-bezier(0.23,1,0.32,1)",
          boxShadow: isOpen ? "-8px 0 32px rgba(0,0,0,0.25)" : "none",
        }}
      >
        {/* ── Header ── */}
        <div
          className="flex items-start gap-3 px-4 py-3"
          style={{ borderBottom: "1px solid var(--border-t)" }}
        >
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="text-[9px] uppercase tracking-[0.14em] px-2 py-0.5 rounded"
                style={{ background: hubColor + "22", color: hubColor, border: `1px solid ${hubColor}44` }}
              >
                {hubLabel}
              </span>
              {journey && (
                <span className="text-[9px] uppercase tracking-[0.12em]" style={{ color: "var(--text-3)" }}>
                  {SEGMENT_LABELS[journey.segment]}
                </span>
              )}
            </div>
            <h2
              className="mt-1 text-sm font-semibold truncate"
              style={{ color: "var(--text)", fontFamily: "var(--font-mono)" }}
            >
              {journey?.label ?? "—"}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--surface-3)] transition-colors"
            style={{ color: "var(--text-3)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* ── Body ── */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {isLoading ? (
            <div className="flex items-center justify-center h-32">
              <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--text-3)" }} />
            </div>
          ) : lead ? (
            <>
              {/* Score row */}
              <div className="flex items-center gap-2 flex-wrap">
                {lead.scoreLabel && (
                  <Badge
                    variant={lead.scoreLabel === "hot" ? "destructive" : "secondary"}
                    className="text-[9px] uppercase"
                  >
                    {lead.scoreLabel}
                  </Badge>
                )}
                {lead.scoreValue != null && (
                  <span className="text-[10px] tabular-nums" style={{ color: "var(--text-2)" }}>
                    Score {lead.scoreValue}/100
                  </span>
                )}
                {lead.stage && (
                  <span className="text-[9px] uppercase tracking-[0.1em] ml-auto" style={{ color: "var(--text-3)" }}>
                    {lead.stage.replace(/_/g, " ")}
                  </span>
                )}
              </div>

              {/* Contact info */}
              <div className="space-y-1.5">
                {lead.contactName && (
                  <div className="flex items-center gap-2">
                    <User className="h-3 w-3 flex-shrink-0" style={{ color: "var(--text-3)" }} />
                    <span className="text-xs truncate" style={{ color: "var(--text-2)" }}>
                      {lead.contactName}
                      {lead.jobTitle && <span style={{ color: "var(--text-3)" }}> · {lead.jobTitle}</span>}
                    </span>
                  </div>
                )}
                {lead.email && (
                  <div className="flex items-center gap-2">
                    <Mail className="h-3 w-3 flex-shrink-0" style={{ color: "var(--text-3)" }} />
                    <a
                      href={`mailto:${lead.email}`}
                      className="text-xs truncate hover:underline"
                      style={{ color: "var(--accent)" }}
                    >
                      {lead.email}
                    </a>
                  </div>
                )}
                {lead.phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="h-3 w-3 flex-shrink-0" style={{ color: "var(--text-3)" }} />
                    <span className="text-xs" style={{ color: "var(--text-2)" }}>{lead.phone}</span>
                  </div>
                )}
                {lead.location && (
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3 w-3 flex-shrink-0" style={{ color: "var(--text-3)" }} />
                    <span className="text-xs" style={{ color: "var(--text-2)" }}>{lead.location}</span>
                  </div>
                )}
                {lead.website && (
                  <div className="flex items-center gap-2">
                    <Globe className="h-3 w-3 flex-shrink-0" style={{ color: "var(--text-3)" }} />
                    <a
                      href={lead.website.startsWith("http") ? lead.website : `https://${lead.website}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs truncate hover:underline"
                      style={{ color: "var(--accent)" }}
                    >
                      {lead.website.replace(/^https?:\/\//, "")}
                    </a>
                  </div>
                )}
              </div>

              <Separator style={{ background: "var(--border-t)" }} />

              {/* Extraction pipeline status */}
              <div>
                <p className="text-[9px] uppercase tracking-[0.14em] mb-2" style={{ color: "var(--text-3)" }}>
                  Extraction Pipeline
                </p>
                <div className="space-y-1.5">
                  {[
                    { label: "Research", status: lead.researchStatus ?? "none" },
                    { label: "Find Contacts", status: lead.enrichmentStatus ?? "none" },
                    { label: "Verify Contacts", status: lead.verifiedExtractStatus ?? "none" },
                  ].map(({ label, status }) => (
                    <div key={label} className="flex items-center gap-2">
                      <StatusDot status={status} />
                      <span className="text-xs flex-1" style={{ color: "var(--text-2)" }}>{label}</span>
                      <span
                        className="text-[9px] uppercase"
                        style={{
                          color: status === "done" ? "var(--ok)"
                            : status === "failed" ? "var(--destructive)"
                            : status === "none" ? "var(--text-3)"
                            : "var(--funnel-warm)",
                        }}
                      >
                        {status}
                      </span>
                    </div>
                  ))}
                </div>
                {lead.verifiedExtractAt && (
                  <p className="mt-1.5 text-[9px]" style={{ color: "var(--text-3)" }}>
                    Last verified {relTime(new Date(lead.verifiedExtractAt).getTime())}
                  </p>
                )}
              </div>

              {/* Company background */}
              {lead.companyBackground && (
                <>
                  <Separator style={{ background: "var(--border-t)" }} />
                  <div>
                    <p className="text-[9px] uppercase tracking-[0.14em] mb-1.5" style={{ color: "var(--text-3)" }}>
                      Company Background
                    </p>
                    <p className="text-xs leading-relaxed" style={{ color: "var(--text-2)" }}>
                      {lead.companyBackground.slice(0, 300)}
                      {lead.companyBackground.length > 300 && "…"}
                    </p>
                  </div>
                </>
              )}

              {/* Activity history */}
              {activities.length > 0 && (
                <>
                  <Separator style={{ background: "var(--border-t)" }} />
                  <div>
                    <p className="text-[9px] uppercase tracking-[0.14em] mb-2" style={{ color: "var(--text-3)" }}>
                      Extraction History
                    </p>
                    <div className="space-y-2">
                      {activities.map((act: any) => (
                        <div key={act.id} className="flex items-start gap-2">
                          <div className="mt-0.5 flex-shrink-0">
                            <ActivityIcon type={act.type} />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs leading-snug" style={{ color: "var(--text-2)" }}>
                              {activityLabel(act.type, act.detail)}
                            </p>
                            <p className="text-[9px] mt-0.5" style={{ color: "var(--text-3)" }}>
                              {relTime(new Date(act.createdAt).getTime())}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </>
          ) : (
            <p className="text-xs" style={{ color: "var(--text-3)" }}>Lead not found.</p>
          )}
        </div>

        {/* ── Footer ── */}
        {journey && (
          <div
            className="px-4 py-3"
            style={{ borderTop: "1px solid var(--border-t)" }}
          >
            <Link href={`/leads/${journey.id}`}>
              <Button
                size="sm"
                className="w-full gap-2 text-xs"
                style={{ background: "var(--accent)", color: "var(--bg)" }}
              >
                Open Full Lead Details
                <ArrowRight className="h-3 w-3" />
              </Button>
            </Link>
          </div>
        )}
      </div>
    </>
  );
}
