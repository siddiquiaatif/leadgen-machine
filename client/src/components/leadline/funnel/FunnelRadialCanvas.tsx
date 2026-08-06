/**
 * FunnelRadialCanvas.tsx — Radial projection of the extraction pipeline.
 *
 * Full spec implementation (§7, §8b, §8d):
 *  - Five concentric rings, outermost = Imported, innermost = Hot Lead
 *  - Inward spiral entry: nodes start at outer edge + 60px, spiral inward
 *    to their ring over ENTER_DELAY + stagger ms
 *  - coreDelta shortest-path rotation: when a node advances inward, it
 *    rotates by the shortest angular delta (≤ π) to its new position
 *  - smoothK frame-rate-independent position lerp
 *  - Hub breathing rings (funnel-hub-ring CSS class)
 *  - Node halos (funnel-halo CSS, converted + hot-fresh only)
 *  - Live sweep: a radial line rotates continuously when isLive
 *  - Fullscreen button + requestFullscreen() with Escape toast
 *  - Per-node extraction step progress arcs
 *  - Segment wedge legend (hue = where they came from)
 *  - Rich 4-line hover tooltips on nodes + ring hover tooltips
 */
import * as React from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import {
  RADIAL_W, RADIAL_H, RADIAL_CX, RADIAL_CY, RING,
  HUB_LABELS, GOLDEN, ENTER_DELAY, HOP_MS, DWELL_MS,
  nodeRadius, decayedColor,
  SEGMENT_COLORS, SEGMENT_LABELS,
  type FunnelJourney,
} from "@/lib/viz/funnelModel";

// ─── Math helpers ─────────────────────────────────────────────────────────────
function rnd2(seed: number, salt: number): number {
  const x = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453123;
  return Math.round((x - Math.floor(x)) * 10000) / 10000;
}

function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 2 * c * c : -1 + (4 - 2 * c) * c;
}

function smoothK(current: number, target: number, dtMs: number, halfLifeMs = 80): number {
  const k = 1 - Math.pow(0.5, Math.min(dtMs, 64) / halfLifeMs);
  return current + (target - current) * k;
}

/** Shortest angular delta (always in [-π, π]). */
function coreDelta(from: number, to: number): number {
  let d = ((to - from) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  return d;
}

function staggerMs(count: number): number {
  return Math.min(340, 5000 / Math.max(1, count));
}

function orbitSpreadFactor(clusterCount: number): number {
  return Math.min(2.2, Math.max(1, Math.sqrt(clusterCount / 12)));
}

/** Format a timestamp as a relative "time ago" string. */
function relativeTime(lastTouchMs: number): string {
  const diff = Date.now() - lastTouchMs;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// ─── Orbit target on a ring ───────────────────────────────────────────────────
function radialOrbitTarget(
  j: FunnelJourney,
  idx: number,
  tMs: number,
  spread: number,
): { r: number; a: number } {
  const ring = RING[j.hub] ?? RING[0];
  const speed = (0.00006 + rnd2(idx, 2) * 0.00008) * (rnd2(idx, 3) > 0.5 ? 1 : -1);
  const a = idx * GOLDEN + rnd2(idx, 4) * 0.5 + tMs * speed;
  const rOff = ((1 - j.likelihood / 100) * 14 + rnd2(idx, 1) * 6) * spread;
  return { r: ring + rOff, a };
}

// ─── Inward spiral entry ──────────────────────────────────────────────────────
function spiralEntry(
  j: FunnelJourney,
  idx: number,
  tMs: number,
  stagger: number,
): { r: number; a: number } | null {
  let t = tMs - (ENTER_DELAY + idx * stagger);
  if (t <= 0) {
    const outerR = (RING[0] ?? 288) + 60 + rnd2(idx, 5) * 30;
    return { r: outerR, a: idx * GOLDEN + rnd2(idx, 6) * 0.5 };
  }
  // Hop through each ring the node visited
  const visitedRings: number[] = [];
  const stageOrder = ["imported", "researched", "contacts_found", "verified", "hot"];
  for (const touch of j.touches) {
    const h = stageOrder.indexOf(touch.stage);
    if (h >= 0) visitedRings.push(h);
  }
  if (visitedRings.length === 0) visitedRings.push(j.hub);
  if (visitedRings[visitedRings.length - 1] !== j.hub) visitedRings.push(j.hub);

  const startA = idx * GOLDEN + rnd2(idx, 6) * 0.5;

  for (let leg = 0; leg < visitedRings.length - 1; leg++) {
    if (t < HOP_MS) {
      const u = easeInOut(t / HOP_MS);
      const r0 = RING[visitedRings[leg]] ?? RING[0];
      const r1 = RING[visitedRings[leg + 1]] ?? RING[0];
      const a0 = startA + leg * 0.3;
      const a1 = startA + (leg + 1) * 0.3;
      const delta = coreDelta(a0, a1);
      return { r: r0 + (r1 - r0) * u, a: a0 + delta * u };
    }
    t -= HOP_MS;
    if (t < HOP_MS) {
      return { r: RING[visitedRings[leg + 1]] ?? RING[0], a: startA + (leg + 1) * 0.3 };
    }
    t -= HOP_MS;
  }
  return null; // finished — hand over to orbit
}

// ─── Types ────────────────────────────────────────────────────────────────────
interface Props {
  journeys: FunnelJourney[];
  isLive: boolean;
  onNodeClick?: (journey: FunnelJourney) => void;
}

interface NodePolar { r: number; a: number; }

// ─── Component ───────────────────────────────────────────────────────────────
export function FunnelRadialCanvas({ journeys, isLive, onNodeClick }: Props) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [startMs] = React.useState(() => Date.now());
  const [hovered, setHovered] = React.useState<number | null>(null);
  const [hoveredRing, setHoveredRing] = React.useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [showEscHint, setShowEscHint] = React.useState(false);
  const rafRef = React.useRef<number | null>(null);
  const lastFrameMs = React.useRef<number>(Date.now());
  const polarRef = React.useRef<Map<number, NodePolar>>(new Map());

  const reducedMotion = React.useMemo(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  // rAF loop
  React.useEffect(() => {
    if (reducedMotion) return;
    function frame(ts: number) {
      const dtMs = ts - lastFrameMs.current;
      lastFrameMs.current = ts;
      setNowMs(ts);
      const elapsed = ts - startMs;
      const sg = staggerMs(journeys.length);
      const byHub = new Map<number, number>();
      journeys.forEach(j => { byHub.set(j.hub, (byHub.get(j.hub) ?? 0) + 1); });
      journeys.forEach((j, idx) => {
        const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
        const spiral = spiralEntry(j, idx, elapsed, sg);
        const target = spiral ?? radialOrbitTarget(j, idx, elapsed, spread);
        const prev = polarRef.current.get(j.id) ?? target;
        // Use coreDelta for angular lerp to avoid wrap-around jumps
        const da = coreDelta(prev.a, target.a);
        polarRef.current.set(j.id, {
          r: smoothK(prev.r, target.r, dtMs),
          a: prev.a + smoothK(0, da, dtMs),
        });
      });
      rafRef.current = requestAnimationFrame(frame);
    }
    rafRef.current = requestAnimationFrame(frame);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [journeys, startMs, reducedMotion]);

  // Static placement for reduced motion
  React.useEffect(() => {
    if (!reducedMotion) return;
    const byHub = new Map<number, number>();
    journeys.forEach(j => { byHub.set(j.hub, (byHub.get(j.hub) ?? 0) + 1); });
    journeys.forEach((j, idx) => {
      const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
      polarRef.current.set(j.id, radialOrbitTarget(j, idx, 0, spread));
    });
  }, [journeys, reducedMotion]);

  // Fullscreen handling
  React.useEffect(() => {
    const onFsChange = () => {
      const isFull = !!document.fullscreenElement;
      setIsFullscreen(isFull);
      if (isFull) {
        setShowEscHint(true);
        setTimeout(() => setShowEscHint(false), 3000);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  }

  const elapsed = nowMs - startMs;

  // Live sweep angle
  const sweepAngle = isLive ? (elapsed / 4000) % (2 * Math.PI) : null;

  // Hub counts
  const hubCounts = HUB_LABELS.map((_, hub) => journeys.filter(j => j.hub >= hub).length);

  // Segment counts for wedge legend
  const segCounts = Array.from({ length: 6 }, (_, s) =>
    journeys.filter(j => j.segment === s).length
  );

  return (
    <div ref={containerRef} className="funnel-space-root relative" style={{ background: "var(--bg)" }}>
      {/* Fullscreen toggle */}
      <button
        onClick={toggleFullscreen}
        className="absolute top-2 right-2 z-10 p-1 rounded opacity-50 hover:opacity-100 transition-opacity"
        style={{ color: "var(--text-3)", background: "var(--surface-2)", border: "1px solid var(--border-t)" }}
        title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
      >
        {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
      </button>
      {/* Escape hint toast */}
      {showEscHint && (
        <div
          className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 text-[10px] rounded"
          style={{ background: "var(--surface-3)", color: "var(--text-2)", border: "1px solid var(--border-t)" }}
        >
          Press <kbd className="px-1 py-0.5 rounded text-[9px]" style={{ background: "var(--surface-2)" }}>Esc</kbd> to exit fullscreen
        </div>
      )}
      <svg
        viewBox={`0 0 ${RADIAL_W} ${RADIAL_H}`}
        width="100%"
        style={{ display: "block", maxHeight: isFullscreen ? "calc(100vh - 6vh)" : undefined }}
        aria-label="Extraction pipeline radial"
      >
        <defs>
          {/* Radial gradient for sweep glow */}
          <radialGradient id="sweepGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent-t)" stopOpacity={0.15} />
            <stop offset="100%" stopColor="var(--accent-t)" stopOpacity={0} />
          </radialGradient>
        </defs>

        {/* ── Ring guides (spec §8b) ── */}
        {RING.map((r, hub) => {
          const color = `var(--funnel-s${hub})`;
          const count = hubCounts[hub] ?? 0;
          const prev = hub < 4 ? (hubCounts[hub + 1] ?? 0) : null; // inner ring has fewer
          const pct = prev != null && count > 0 ? Math.round((prev / count) * 1000) / 10 : null;
          return (
            <g key={hub}>
              {/* Breathing dashed ring (spec §8b + CSS .funnel-hub-ring) */}
              <circle
                cx={RADIAL_CX} cy={RADIAL_CY}
                r={r}
                fill="none"
                stroke={color}
                strokeWidth={0.6}
                strokeDasharray="4 8"
                className="funnel-hub-ring"
                style={{ animationDelay: `${hub * 0.6}s` }}
              />
              {/* Ring label at top */}
              <text
                x={RADIAL_CX}
                y={RADIAL_CY - r - 8}
                textAnchor="middle"
                fontSize={9}
                fill="var(--text-3)"
                style={{ userSelect: "none", textTransform: "uppercase", letterSpacing: "0.12em", fontFamily: "var(--font-mono)" }}
              >
                {HUB_LABELS[hub]} · {count}{pct != null ? ` · ${pct}%` : ""}
              </text>
              {/* Invisible hit annulus for ring hover */}
              <circle
                cx={RADIAL_CX} cy={RADIAL_CY}
                r={r + 10}
                fill="transparent"
                stroke="transparent"
                strokeWidth={20}
                style={{ cursor: "default" }}
                onMouseEnter={() => setHoveredRing(hub)}
                onMouseLeave={() => setHoveredRing(null)}
              />
              {/* Ring hover tooltip */}
              {hoveredRing === hub && (
                <g>
                  <rect
                    x={RADIAL_CX - 64} y={RADIAL_CY - r - 52}
                    width={128} height={42}
                    rx={4}
                    fill="var(--surface-3)"
                    stroke="var(--border-t)"
                    strokeWidth={0.6}
                    filter="drop-shadow(0 2px 4px rgba(0,0,0,0.3))"
                  />
                  <text x={RADIAL_CX} y={RADIAL_CY - r - 37} textAnchor="middle" fontSize={10} fontWeight="600" fill="var(--text)" style={{ userSelect: "none" }}>
                    {HUB_LABELS[hub]}
                  </text>
                  <text x={RADIAL_CX} y={RADIAL_CY - r - 22} textAnchor="middle" fontSize={9} fill="var(--text-3)" style={{ userSelect: "none" }}>
                    {count} leads{pct != null ? ` · ${pct}% advance` : ""}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* ── Live sweep (spec §8b) ── */}
        {sweepAngle != null && !reducedMotion && (
          <g>
            {/* Sweep line */}
            <line
              x1={RADIAL_CX}
              y1={RADIAL_CY}
              x2={RADIAL_CX + Math.cos(sweepAngle) * (RING[0] + 20)}
              y2={RADIAL_CY + Math.sin(sweepAngle) * (RING[0] + 20)}
              stroke="var(--accent-t)"
              strokeWidth={1}
              opacity={0.25}
            />
            {/* Sweep glow wedge */}
            <path
              d={(() => {
                const r = RING[0] + 20;
                const a0 = sweepAngle - 0.18;
                const a1 = sweepAngle;
                const x0 = RADIAL_CX + Math.cos(a0) * r;
                const y0 = RADIAL_CY + Math.sin(a0) * r;
                const x1 = RADIAL_CX + Math.cos(a1) * r;
                const y1 = RADIAL_CY + Math.sin(a1) * r;
                return `M ${RADIAL_CX} ${RADIAL_CY} L ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1} Z`;
              })()}
              fill="var(--accent-t)"
              opacity={0.06}
            />
          </g>
        )}

        {/* ── Centre core ── */}
        <circle cx={RADIAL_CX} cy={RADIAL_CY} r={30} fill="var(--surface-2)" stroke="var(--border-t)" strokeWidth={0.8} />
        <text x={RADIAL_CX} y={RADIAL_CY + 4} textAnchor="middle" fontSize={10} fill="var(--text-2)" style={{ userSelect: "none" }}>
          {journeys.length}
        </text>
        <text x={RADIAL_CX} y={RADIAL_CY + 16} textAnchor="middle" fontSize={7.5} fill="var(--text-3)" style={{ userSelect: "none", textTransform: "uppercase", letterSpacing: "0.1em" }}>
          leads
        </text>

        {/* ── Nodes ── */}
        {journeys.map((j, idx) => {
          const byHub = new Map<number, number>();
          journeys.forEach(jj => { byHub.set(jj.hub, (byHub.get(jj.hub) ?? 0) + 1); });
          const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
          const polar = polarRef.current.get(j.id);
          const { r: pr, a: pa } = reducedMotion
            ? radialOrbitTarget(j, idx, 0, spread)
            : (polar ?? radialOrbitTarget(j, idx, elapsed, spread));
          const x = RADIAL_CX + Math.cos(pa) * pr;
          const y = RADIAL_CY + Math.sin(pa) * pr;
          const nr = nodeRadius(j.likelihood);
          const color = decayedColor(j.relationship, j.decayFactor);
          const opacity = Math.max(0.12, 1 - j.decayFactor * 0.88);
          const isHov = hovered === j.id;
          const isConverted = j.hub === 4;
          const isHotFresh = j.relationship === "hot" && j.decayFactor < 0.5;
          const pulses = isConverted || isHotFresh;
          const es = j.enrichmentStatus;
          const vs = j.verifiedExtractStatus;
          const arcR = nr + 6;
          const circ = 2 * Math.PI * arcR;
          // Segment colour for outer ring (spec §11 — Radial legend: hue = where they came from)
          const segColor = SEGMENT_COLORS[j.segment] ?? "var(--text-3)";
          return (
            <g
              key={j.id}
              style={{ cursor: "pointer" }}
              onClick={() => onNodeClick?.(j)}
              onMouseEnter={() => setHovered(j.id)}
              onMouseLeave={() => setHovered(null)}
            >
              {/* Halo (spec §8c — converted or hot-fresh only) */}
              {pulses && !reducedMotion && (
                <circle
                  cx={x} cy={y}
                  r={nr + 3}
                  fill="none"
                  stroke={isConverted ? "var(--ok)" : "var(--funnel-hot)"}
                  strokeWidth={1}
                  className="funnel-halo"
                  style={{
                    animationDelay: `${(idx % 6) * 0.4}s`,
                    animationDuration: isConverted ? "3.4s" : "2.6s",
                  }}
                />
              )}
              {/* Segment colour outer ring */}
              <circle
                cx={x} cy={y}
                r={nr + 2.5}
                fill="none"
                stroke={segColor}
                strokeWidth={0.7}
                opacity={isHov ? 0.8 : 0.3 * Math.max(0, 1 - j.decayFactor)}
              />
              {/* Extraction step progress arc */}
              {(() => {
                const isEnriching = es === "enriching";
                const isExtracting = vs === "extracting";
                const enrichDone = es === "done";
                const verifyDone = vs === "done";
                if (isEnriching || isExtracting) {
                  const spinAngle = (nowMs / 600) % (2 * Math.PI);
                  const arcLen = circ * 0.35;
                  return (
                    <circle
                      cx={x} cy={y} r={arcR}
                      fill="none"
                      stroke={isExtracting ? "var(--ok)" : "var(--funnel-warm)"}
                      strokeWidth={1.5}
                      strokeDasharray={`${arcLen} ${circ - arcLen}`}
                      strokeDashoffset={-spinAngle * arcR}
                      opacity={0.85}
                    />
                  );
                }
                if (enrichDone && !verifyDone) {
                  return (
                    <circle
                      cx={x} cy={y} r={arcR}
                      fill="none"
                      stroke="var(--funnel-warm)"
                      strokeWidth={1.5}
                      strokeDasharray={`${circ * 0.5} ${circ * 0.5}`}
                      opacity={0.55}
                    />
                  );
                }
                if (verifyDone) {
                  return (
                    <circle
                      cx={x} cy={y} r={arcR}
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
                cx={x} cy={y}
                r={isHov ? nr + 1.5 : nr}
                fill={color}
                stroke="var(--bg)"
                strokeWidth={1}
                opacity={isHov ? 1 : opacity}
                style={{ transition: reducedMotion ? undefined : "r 120ms ease-out" }}
              />
              {/* Rich 4-line hover tooltip */}
              {isHov && (
                <g>
                  <rect
                    x={x + 10} y={y - 58}
                    width={164} height={62}
                    rx={4}
                    fill="var(--surface-3)"
                    stroke="var(--border-t)"
                    strokeWidth={0.6}
                    filter="drop-shadow(0 2px 6px rgba(0,0,0,0.35))"
                  />
                  {/* Company name */}
                  <text x={x + 18} y={y - 42} fontSize={9.5} fontWeight="600" fill="var(--text)" style={{ userSelect: "none" }}>
                    {j.label.slice(0, 22)}
                  </text>
                  {/* Stage */}
                  <text x={x + 18} y={y - 29} fontSize={8.5} fill="var(--text-2)" style={{ userSelect: "none" }}>
                    {`Stage: ${HUB_LABELS[j.hub]}`}
                  </text>
                  {/* Score / relationship */}
                  <text x={x + 18} y={y - 17} fontSize={8.5} fill="var(--text-2)" style={{ userSelect: "none" }}>
                    {j.scoreLabel
                      ? `${j.scoreLabel.charAt(0).toUpperCase()}${j.scoreLabel.slice(1)}${j.scoreValue != null ? ` · ${j.scoreValue}` : ""}`
                      : j.relationship}
                  </text>
                  {/* Last touch */}
                  <text x={x + 18} y={y - 5} fontSize={8} fill="var(--text-3)" style={{ userSelect: "none" }}>
                    {relativeTime(j.lastTouchMs)}
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* ── Segment legend (spec §11 — Radial: hue = where they came from) ── */}
        {SEGMENT_LABELS.map((label, s) => {
          const count = segCounts[s] ?? 0;
          if (count === 0) return null;
          return (
            <g key={s} transform={`translate(${RADIAL_W - 140}, ${40 + s * 22})`}>
              <circle cx={6} cy={6} r={4} fill={SEGMENT_COLORS[s] ?? "var(--text-3)"} opacity={0.8} />
              <text x={16} y={10} fontSize={9} fill="var(--text-2)" style={{ userSelect: "none" }}>
                {label} · {count}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
