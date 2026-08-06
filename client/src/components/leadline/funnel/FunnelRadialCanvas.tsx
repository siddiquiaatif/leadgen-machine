/**
 * FunnelRadialCanvas.tsx — Radial projection of the extraction pipeline.
 *
 * Five concentric rings (one per extraction stage). The outermost ring is
 * "Imported", the innermost core is "Hot Lead". Nodes orbit their ring using
 * the golden angle for stable, non-overlapping placement.
 *
 * Six wedge sectors colour the background by acquisition segment.
 * A converted-core circle pulses at the centre when hot leads exist.
 */
import * as React from "react";
import {
  RADIAL_W, RADIAL_H, RADIAL_CX, RADIAL_CY, RING, HUB_LABELS,
  SEGMENT_COLORS, SEGMENT_LABELS, GOLDEN,
  funnelRadialModel, decayedColor, nodeRadius,
  type FunnelJourney, type RadialNode,
} from "@/lib/viz/funnelModel";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Props {
  journeys: FunnelJourney[];
  isLive: boolean;
  onNodeClick?: (journey: FunnelJourney) => void;
}

// ─── Wedge helpers ────────────────────────────────────────────────────────────

/** SVG arc path for a wedge from startAngle to endAngle, inner/outer radii. */
function wedgePath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const cos0 = Math.cos(a0), sin0 = Math.sin(a0);
  const cos1 = Math.cos(a1), sin1 = Math.sin(a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return [
    `M ${cx + r0 * cos0} ${cy + r0 * sin0}`,
    `A ${r0} ${r0} 0 ${large} 1 ${cx + r0 * cos1} ${cy + r0 * sin1}`,
    `L ${cx + r1 * cos1} ${cy + r1 * sin1}`,
    `A ${r1} ${r1} 0 ${large} 0 ${cx + r1 * cos0} ${cy + r1 * sin0}`,
    "Z",
  ].join(" ");
}

const WEDGE_COUNT = 6;
const WEDGE_ANGLE = (2 * Math.PI) / WEDGE_COUNT;
const OUTER_R = RING[0] + 40;

// ─── Component ───────────────────────────────────────────────────────────────

export function FunnelRadialCanvas({ journeys, isLive, onNodeClick }: Props) {
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [hovered, setHovered] = React.useState<number | null>(null);
  const rafRef = React.useRef<number | null>(null);

  // rAF loop for live pulse and stall halos
  React.useEffect(() => {
    if (!isLive && !journeys.some(j => j.stalled)) return;
    function tick() {
      setNowMs(Date.now());
      rafRef.current = requestAnimationFrame(tick);
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [isLive, journeys]);

  const nodes = funnelRadialModel(journeys, nowMs);
  const hotCount = journeys.filter(j => j.hub === 4).length;

  return (
    <svg
      viewBox={`0 0 ${RADIAL_W} ${RADIAL_H}`}
      width="100%"
      style={{ display: "block", maxHeight: RADIAL_H }}
      aria-label="Extraction pipeline radial"
    >
      <defs>
        {/* Radial gradient for converted core */}
        <radialGradient id="hotCore" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--funnel-hot)" stopOpacity={0.35} />
          <stop offset="100%" stopColor="var(--funnel-hot)" stopOpacity={0} />
        </radialGradient>
        {/* Subtle background gradient */}
        <radialGradient id="bgGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--surface-2)" stopOpacity={0.6} />
          <stop offset="100%" stopColor="var(--surface-2)" stopOpacity={0} />
        </radialGradient>
      </defs>

      {/* ── Background gradient disc ── */}
      <circle cx={RADIAL_CX} cy={RADIAL_CY} r={OUTER_R} fill="url(#bgGrad)" />

      {/* ── Acquisition wedge sectors ── */}
      {Array.from({ length: WEDGE_COUNT }, (_, seg) => {
        const a0 = seg * WEDGE_ANGLE - Math.PI / 2;
        const a1 = a0 + WEDGE_ANGLE;
        const color = SEGMENT_COLORS[seg] ?? "var(--text-3)";
        // Label at mid-angle, outer edge
        const midAngle = (a0 + a1) / 2;
        const labelR = OUTER_R + 18;
        return (
          <g key={seg}>
            <path
              d={wedgePath(RADIAL_CX, RADIAL_CY, RING[0] + 8, OUTER_R, a0, a1)}
              fill={color}
              opacity={0.06}
            />
            <line
              x1={RADIAL_CX + (RING[0] + 8) * Math.cos(a0)}
              y1={RADIAL_CY + (RING[0] + 8) * Math.sin(a0)}
              x2={RADIAL_CX + OUTER_R * Math.cos(a0)}
              y2={RADIAL_CY + OUTER_R * Math.sin(a0)}
              stroke={color}
              strokeWidth={0.5}
              opacity={0.25}
            />
            <text
              x={RADIAL_CX + labelR * Math.cos(midAngle)}
              y={RADIAL_CY + labelR * Math.sin(midAngle)}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize={8}
              letterSpacing="0.1em"
              fill={color}
              opacity={0.7}
              style={{ textTransform: "uppercase", userSelect: "none" }}
            >
              {SEGMENT_LABELS[seg]}
            </text>
          </g>
        );
      })}

      {/* ── Ring circles ── */}
      {RING.map((r, hub) => (
        <circle
          key={hub}
          cx={RADIAL_CX} cy={RADIAL_CY} r={r}
          fill="none"
          stroke={hub === 4 ? "var(--funnel-hot)" : "var(--border-t)"}
          strokeWidth={hub === 4 ? 1.5 : 0.75}
          strokeDasharray={hub === 4 ? "none" : "3 5"}
          opacity={hub === 4 ? 0.6 : 0.4}
        />
      ))}

      {/* ── Ring labels ── */}
      {RING.map((r, hub) => (
        <text
          key={`label-${hub}`}
          x={RADIAL_CX + r + 6}
          y={RADIAL_CY - 4}
          fontSize={8}
          letterSpacing="0.12em"
          fill={hub === 4 ? "var(--funnel-hot)" : "var(--text-3)"}
          opacity={0.7}
          style={{ textTransform: "uppercase", userSelect: "none" }}
        >
          {HUB_LABELS[hub]}
        </text>
      ))}

      {/* ── Converted core glow ── */}
      {hotCount > 0 && (
        <>
          <circle
            cx={RADIAL_CX} cy={RADIAL_CY}
            r={RING[4] + 6 + (isLive ? 4 * Math.sin(nowMs / 500) : 0)}
            fill="url(#hotCore)"
          />
          <text
            x={RADIAL_CX} y={RADIAL_CY + 4}
            textAnchor="middle"
            fontSize={13}
            fontWeight="800"
            fill="var(--funnel-hot)"
            style={{ userSelect: "none" }}
          >
            {hotCount}
          </text>
        </>
      )}

      {/* ── Orbit nodes ── */}
      {nodes.map((node: RadialNode) => {
        const isHov = hovered === node.journey.id;
        return (
          <g
            key={node.journey.id}
            style={{ cursor: "pointer" }}
            onClick={() => onNodeClick?.(node.journey)}
            onMouseEnter={() => setHovered(node.journey.id)}
            onMouseLeave={() => setHovered(null)}
          >
            {/* Stall halo */}
            {node.journey.stalled && (
              <circle
                cx={node.x} cy={node.y} r={node.r + 4}
                fill="none"
                stroke="var(--err)"
                strokeWidth={1}
                opacity={0.3 + 0.15 * Math.sin(nowMs / 400 + node.journey.id)}
              />
            )}
            {/* Relationship ring */}
            {node.journey.relationship !== "cold" && (
              <circle
                cx={node.x} cy={node.y} r={node.r + 2}
                fill="none"
                stroke={node.journey.relationship === "hot" ? "var(--funnel-hot)" : "var(--funnel-warm)"}
                strokeWidth={1}
                opacity={0.5}
              />
            )}
            {/* Extraction step progress arc */}
            {(() => {
              const es = node.journey.enrichmentStatus;
              const vs = node.journey.verifiedExtractStatus;
              const isEnriching = es === "enriching";
              const isExtracting = vs === "extracting";
              const enrichDone = es === "done";
              const verifyDone = vs === "done";
              const pr = node.r + 6;
              const circ = 2 * Math.PI * pr;
              if (isEnriching || isExtracting) {
                const spinAngle = (nowMs / 600) % (2 * Math.PI);
                const arcLen = circ * 0.35;
                return (
                  <circle
                    cx={node.x} cy={node.y} r={pr}
                    fill="none"
                    stroke={isExtracting ? "var(--ok)" : "var(--funnel-warm)"}
                    strokeWidth={1.5}
                    strokeDasharray={`${arcLen} ${circ - arcLen}`}
                    strokeDashoffset={-spinAngle * pr}
                    opacity={0.85}
                  />
                );
              }
              if (enrichDone && !verifyDone) {
                const arcLen = circ * 0.5;
                return (
                  <circle
                    cx={node.x} cy={node.y} r={pr}
                    fill="none"
                    stroke="var(--funnel-warm)"
                    strokeWidth={1.5}
                    strokeDasharray={`${arcLen} ${circ - arcLen}`}
                    opacity={0.55}
                  />
                );
              }
              if (verifyDone) {
                return (
                  <circle
                    cx={node.x} cy={node.y} r={pr}
                    fill="none"
                    stroke="var(--ok)"
                    strokeWidth={1.5}
                    opacity={0.45}
                  />
                );
              }
              return null;
            })()}
            {/* Node body */}
            <circle
              cx={node.x} cy={node.y} r={isHov ? node.r + 1.5 : node.r}
              fill={node.color}
              opacity={node.opacity}
            />
            {/* Hover label */}
            {isHov && (
              <g>
                <rect
                  x={node.x + 8} y={node.y - 10}
                  width={Math.min(node.journey.label.length * 5.5 + 12, 180)}
                  height={18}
                  rx={3}
                  fill="var(--surface-3)"
                  stroke="var(--border-t)"
                  strokeWidth={0.5}
                />
                <text
                  x={node.x + 14} y={node.y + 3}
                  fontSize={9}
                  fill="var(--text)"
                  style={{ userSelect: "none" }}
                >
                  {node.journey.label.slice(0, 28)}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* ── Live sweep ring ── */}
      {isLive && (
        <circle
          cx={RADIAL_CX} cy={RADIAL_CY}
          r={RING[0] + 20 + 10 * Math.sin(nowMs / 800)}
          fill="none"
          stroke="var(--accent-t)"
          strokeWidth={1}
          opacity={0.08 + 0.04 * Math.sin(nowMs / 600)}
        />
      )}
    </svg>
  );
}
