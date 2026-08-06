/**
 * FunnelFlowCanvas.tsx — Flow projection of the extraction pipeline.
 *
 * Five hubs on a horizontal spine. Every lead is a living node that orbits
 * its current extraction stage. When a bulk job is running, nodes that have
 * just advanced to a new hub animate a hop along the spine.
 *
 * Rendering is pure SVG — no canvas API, no WebGL. The rAF loop only runs
 * when there is an active bulk job or a node is mid-hop.
 */
import * as React from "react";
import {
  FLOW_W, FLOW_H, FLOW_CY, HUB_RADII, HUB_LABELS,
  hubX, funnelSpaceModel, decayedColor, nodeRadius,
  HOP_MS, DWELL_MS, PULSE_COUNT, SEGMENT_COLORS,
  type FunnelJourney, type FlowNode,
} from "@/lib/viz/funnelModel";

// ─── Types ────────────────────────────────────────────────────────────────────

interface HopState {
  journeyId: number;
  fromHub: number;
  toHub: number;
  startMs: number;
}

interface PulseState {
  hub: number;
  startMs: number;
}

interface Props {
  journeys: FunnelJourney[];
  /** Previous snapshot — used to detect hub advances for hop animation. */
  prevJourneys?: FunnelJourney[];
  isLive: boolean;
  onNodeClick?: (journey: FunnelJourney) => void;
}

// ─── Easing ───────────────────────────────────────────────────────────────────

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
}

// ─── Component ───────────────────────────────────────────────────────────────

export function FunnelFlowCanvas({ journeys, prevJourneys, isLive, onNodeClick }: Props) {
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [hops, setHops] = React.useState<HopState[]>([]);
  const [pulses, setPulses] = React.useState<PulseState[]>([]);
  const [hovered, setHovered] = React.useState<number | null>(null);
  const rafRef = React.useRef<number | null>(null);
  const prevRef = React.useRef<FunnelJourney[]>([]);

  // Detect hub advances and queue hop animations
  React.useEffect(() => {
    if (!prevJourneys || prevJourneys.length === 0) {
      prevRef.current = journeys;
      return;
    }
    const prevMap = new Map(prevJourneys.map(j => [j.id, j]));
    const newHops: HopState[] = [];
    const newPulses: PulseState[] = [];
    const now = Date.now();
    for (const j of journeys) {
      const prev = prevMap.get(j.id);
      if (prev && prev.hub < j.hub) {
        newHops.push({ journeyId: j.id, fromHub: prev.hub, toHub: j.hub, startMs: now });
        newPulses.push({ hub: j.hub, startMs: now });
      }
    }
    if (newHops.length > 0) {
      setHops(h => [...h, ...newHops]);
      setPulses(p => [...p, ...newPulses]);
    }
    prevRef.current = journeys;
  }, [journeys, prevJourneys]);

  // rAF loop — only runs when there are active hops/pulses or isLive
  React.useEffect(() => {
    const hasMotion = hops.length > 0 || pulses.length > 0 || isLive;
    if (!hasMotion) return;

    function tick() {
      const now = Date.now();
      setNowMs(now);
      // Prune finished hops
      setHops(h => h.filter(hop => now - hop.startMs < HOP_MS + DWELL_MS));
      // Prune finished pulses
      setPulses(p => p.filter(pulse => now - pulse.startMs < 1200));
      rafRef.current = requestAnimationFrame(tick);
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [hops.length, pulses.length, isLive]);

  const nodes = funnelSpaceModel(journeys, nowMs);
  const nodeMap = new Map(nodes.map(n => [n.journey.id, n]));

  // Build hop overlay positions
  const hopOverlays = hops.map(hop => {
    const t = (nowMs - hop.startMs) / HOP_MS;
    const progress = easeOutCubic(Math.min(1, t));
    const fromX = hubX(hop.fromHub);
    const toX = hubX(hop.toHub);
    const x = fromX + (toX - fromX) * progress;
    // Arc upward during hop
    const arcY = FLOW_CY - Math.sin(Math.PI * progress) * 40;
    const node = nodeMap.get(hop.journeyId);
    return { hop, x, y: arcY, r: node?.r ?? 3, color: node?.color ?? "var(--accent-t)" };
  });

  return (
    <svg
      viewBox={`0 0 ${FLOW_W} ${FLOW_H}`}
      width="100%"
      style={{ display: "block", maxHeight: FLOW_H }}
      aria-label="Extraction pipeline flow"
    >
      {/* ── Spine line ── */}
      <line
        x1={HUB_X0_CONST}
        y1={FLOW_CY}
        x2={hubX(4)}
        y2={FLOW_CY}
        stroke="var(--border-t)"
        strokeWidth={1}
      />

      {/* ── Hub circles ── */}
      {HUB_LABELS.map((label, hub) => {
        const cx = hubX(hub);
        const r = HUB_RADII[hub];
        const isActive = isLive && journeys.some(j => j.hub === hub);
        return (
          <g key={hub}>
            {/* Outer glow ring when active */}
            {isActive && (
              <circle
                cx={cx} cy={FLOW_CY} r={r + 8}
                fill="none"
                stroke={hub === 4 ? "var(--funnel-hot)" : "var(--accent-t)"}
                strokeWidth={1}
                opacity={0.18 + 0.1 * Math.sin(nowMs / 600 + hub)}
              />
            )}
            {/* Hub body */}
            <circle
              cx={cx} cy={FLOW_CY} r={r}
              fill="var(--surface-2)"
              stroke={hub === 4 ? "var(--funnel-hot)" : "var(--border-strong)"}
              strokeWidth={hub === 4 ? 1.5 : 1}
            />
            {/* Hub index */}
            <text
              x={cx} y={FLOW_CY + 4}
              textAnchor="middle"
              fontSize={hub === 4 ? 11 : 10}
              fontWeight="700"
              fill={hub === 4 ? "var(--funnel-hot)" : "var(--text-2)"}
              style={{ fontFamily: "monospace", userSelect: "none" }}
            >
              {journeys.filter(j => j.hub === hub).length}
            </text>
            {/* Hub label below */}
            <text
              x={cx} y={FLOW_CY + r + 16}
              textAnchor="middle"
              fontSize={9}
              letterSpacing="0.12em"
              fill="var(--text-3)"
              style={{ textTransform: "uppercase", userSelect: "none" }}
            >
              {label}
            </text>
          </g>
        );
      })}

      {/* ── Pulse rings on hub advance ── */}
      {pulses.map((pulse, i) => {
        const age = nowMs - pulse.startMs;
        const t = Math.min(1, age / 1200);
        const r = HUB_RADII[pulse.hub] + t * 32;
        const opacity = (1 - t) * 0.5;
        return (
          <circle
            key={`pulse-${i}`}
            cx={hubX(pulse.hub)} cy={FLOW_CY} r={r}
            fill="none"
            stroke={pulse.hub === 4 ? "var(--funnel-hot)" : "var(--accent-t)"}
            strokeWidth={1.5}
            opacity={opacity}
          />
        );
      })}

      {/* ── Orbit nodes ── */}
      {nodes.map(node => {
        const isHopping = hops.some(h => h.journeyId === node.journey.id);
        if (isHopping) return null; // rendered as hop overlay instead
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
                opacity={0.35 + 0.15 * Math.sin(nowMs / 400 + node.journey.id)}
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
              // Spinning arc for active step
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
              // Solid quarter-arc for step 1 done (enriched but not yet verified)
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
              // Full ring for fully verified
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
              style={{ transition: "r 120ms ease-out" }}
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

      {/* ── Hop overlays ── */}
      {hopOverlays.map(({ hop, x, y, r, color }) => (
        <circle
          key={`hop-${hop.journeyId}`}
          cx={x} cy={y} r={r + 1}
          fill={color}
          opacity={0.9}
        />
      ))}

      {/* ── Live sweep pulse across spine ── */}
      {isLive && (
        <rect
          x={(((nowMs / 2000) % 1) * (FLOW_W + 60)) - 60}
          y={FLOW_CY - 1}
          width={60}
          height={2}
          fill="url(#sweepGrad)"
          opacity={0.4}
        />
      )}

      <defs>
        <linearGradient id="sweepGrad" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0%" stopColor="var(--accent-t)" stopOpacity={0} />
          <stop offset="50%" stopColor="var(--accent-t)" stopOpacity={1} />
          <stop offset="100%" stopColor="var(--accent-t)" stopOpacity={0} />
        </linearGradient>
      </defs>
    </svg>
  );
}

// Constant needed inside JSX (can't call hubX(0) inline in attribute)
const HUB_X0_CONST = hubX(0);
