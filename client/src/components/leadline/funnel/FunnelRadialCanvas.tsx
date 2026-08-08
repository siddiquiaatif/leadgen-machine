/**
 * FunnelRadialCanvas.tsx — Radial projection of the extraction pipeline.
 *
 * FIX: Use performance.now() (not Date.now()) for startMs and lastFrameMs so
 * that elapsed = rAF_ts - startMs is always a small positive number.
 */
import * as React from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import {
  RADIAL_W, RADIAL_H, RADIAL_CX, RADIAL_CY, RING,
  HUB_LABELS, GOLDEN, ENTER_DELAY, HOP_MS,
  nodeRadius, decayedColor,
  SEGMENT_COLORS, SEGMENT_LABELS,
  type FunnelJourney,
} from "@/lib/viz/funnelModel";

// ─── Math helpers ─────────────────────────────────────────────────────────────
function rnd2(seed: number, salt: number): number {
  const x = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453123;
  return Math.round((x - Math.floor(x)) * 10000) / 10000;
}

/**
 * Stable per-lead seed — see the twin helper in FunnelFlowCanvas. Placement must
 * not depend on array position: `listLeads` orders by `updatedAt` and extraction
 * bumps it, so the same lead set arrives reordered on every poll.
 */
function seedOf(id: number): number {
  return (id * 2654435761) % 100000;
}

function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 2 * c * c : -1 + (4 - 2 * c) * c;
}

function lerpK(current: number, target: number, dtMs: number, halfLifeMs = 80): number {
  const k = 1 - Math.pow(0.5, Math.min(dtMs, 64) / halfLifeMs);
  return current + (target - current) * k;
}

function coreDelta(from: number, to: number): number {
  return ((to - from) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
}

function staggerMs(count: number): number {
  return Math.min(340, 5000 / Math.max(1, count));
}

function orbitSpreadFactor(clusterCount: number): number {
  return Math.min(2.2, Math.max(1, Math.sqrt(clusterCount / 12)));
}

/**
 * Upper bound on a spiral entry's duration (delay + stagger spread + the longest
 * hop/dwell chain). Backdating a lead's origin by this much guarantees
 * spiralEntry() returns null so the node renders already in its ring.
 */
const ENTRY_WINDOW_MS = ENTER_DELAY + 340 * 12 + HOP_MS * 12;

function relativeTime(lastTouchMs: number): string {
  const diff = Date.now() - lastTouchMs;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function radialOrbitTarget(
  j: FunnelJourney,
  seed: number,
  elapsedMs: number,
  spread: number,
): { r: number; a: number } {
  const ring = RING[j.hub] ?? RING[0];
  const speed = (0.00006 + rnd2(seed, 2) * 0.00008) * (rnd2(seed, 3) > 0.5 ? 1 : -1);
  const a = seed * GOLDEN + rnd2(seed, 4) * 0.5 + elapsedMs * speed;
  const rOff = ((1 - j.likelihood / 100) * 14 + rnd2(seed, 1) * 6) * spread;
  return { r: ring + rOff, a };
}

/**
 * `elapsedMs` is measured from when this specific lead first appeared, so entry
 * plays once per new lead rather than replaying for everyone on every refetch.
 */
function spiralEntry(
  j: FunnelJourney,
  seed: number,
  elapsedMs: number,
  stagger: number,
): { r: number; a: number } | null {
  let t = elapsedMs - (ENTER_DELAY + (seed % 12) * stagger);
  if (t <= 0) {
    const outerR = (RING[0] ?? 288) + 60 + rnd2(seed, 5) * 30;
    return { r: outerR, a: seed * GOLDEN + rnd2(seed, 6) * 0.5 };
  }
  const visitedRings: number[] = [];
  const stageOrder = ["imported", "researched", "contacts_found", "verified", "hot"];
  for (const touch of j.touches) {
    const h = stageOrder.indexOf(touch.stage);
    if (h >= 0) visitedRings.push(h);
  }
  if (visitedRings.length === 0) visitedRings.push(j.hub);
  if (visitedRings[visitedRings.length - 1] !== j.hub) visitedRings.push(j.hub);

  const startA = seed * GOLDEN + rnd2(seed, 6) * 0.5;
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
    if (t < HOP_MS) return { r: RING[visitedRings[leg + 1]] ?? RING[0], a: startA + (leg + 1) * 0.3 };
    t -= HOP_MS;
  }
  return null;
}

interface Props {
  journeys: FunnelJourney[];
  isLive: boolean;
  onNodeClick?: (journey: FunnelJourney) => void;
}

interface NodePolar { r: number; a: number; }

export function FunnelRadialCanvas({ journeys, isLive, onNodeClick }: Props) {
  const containerRef = React.useRef<HTMLDivElement>(null);

  // *** FIX: use performance.now() so elapsed = rAF_ts - startMs is always positive ***
  const [elapsedMs, setElapsedMs] = React.useState(0);
  const startMs = React.useRef<number>(performance.now());
  const lastFrameMs = React.useRef<number>(performance.now());

  const [hovered, setHovered] = React.useState<number | null>(null);
  const [hoveredRing, setHoveredRing] = React.useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [showEscHint, setShowEscHint] = React.useState(false);
  const rafRef = React.useRef<number | null>(null);
  const polarRef = React.useRef<Map<number, NodePolar>>(new Map());

  /** Latest journeys, read from inside the rAF loop without becoming a dep. */
  const journeysRef = React.useRef<FunnelJourney[]>(journeys);
  journeysRef.current = journeys;

  /** When each lead id was first seen (performance.now() ms). */
  const firstSeenRef = React.useRef<Map<number, number>>(new Map());
  const didMountRef = React.useRef(false);

  const reducedMotion = React.useMemo(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    [],
  );

  // Register newly-arrived leads and seed their polar position so they render on
  // the first frame. Existing entries are left alone so positions persist.
  React.useEffect(() => {
    const now = performance.now();
    const byHub = new Map<number, number>();
    journeys.forEach(j => { byHub.set(j.hub, (byHub.get(j.hub) ?? 0) + 1); });
    journeys.forEach(j => {
      if (!firstSeenRef.current.has(j.id)) {
        firstSeenRef.current.set(j.id, didMountRef.current ? now : now - ENTRY_WINDOW_MS);
      }
      if (!polarRef.current.has(j.id)) {
        const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
        polarRef.current.set(j.id, radialOrbitTarget(j, seedOf(j.id), 0, spread));
      }
    });
    didMountRef.current = true;

    const live = new Set(journeys.map(j => j.id));
    polarRef.current.forEach((_, id) => { if (!live.has(id)) polarRef.current.delete(id); });
    firstSeenRef.current.forEach((_, id) => { if (!live.has(id)) firstSeenRef.current.delete(id); });
  }, [journeys]);

  // rAF loop — mounted once; reads journeysRef so polls never reset the clock.
  React.useEffect(() => {
    if (reducedMotion) return;
    startMs.current = performance.now();
    lastFrameMs.current = performance.now();

    function frame(ts: number) {
      const dtMs = Math.min(ts - lastFrameMs.current, 64);
      lastFrameMs.current = ts;
      const elapsed = ts - startMs.current;
      setElapsedMs(elapsed);

      const current = journeysRef.current;
      const sg = staggerMs(current.length);
      const byHub = new Map<number, number>();
      current.forEach(j => { byHub.set(j.hub, (byHub.get(j.hub) ?? 0) + 1); });
      current.forEach(j => {
        const seed = seedOf(j.id);
        const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
        const age = ts - (firstSeenRef.current.get(j.id) ?? ts);
        const spiral = spiralEntry(j, seed, age, sg);
        const target = spiral ?? radialOrbitTarget(j, seed, elapsed, spread);
        const prev = polarRef.current.get(j.id) ?? target;
        const da = coreDelta(prev.a, target.a);
        polarRef.current.set(j.id, {
          r: lerpK(prev.r, target.r, dtMs),
          a: prev.a + lerpK(0, da, dtMs),
        });
      });
      rafRef.current = requestAnimationFrame(frame);
    }
    rafRef.current = requestAnimationFrame(frame);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [reducedMotion]);

  // Static placement for reduced motion
  React.useEffect(() => {
    if (!reducedMotion) return;
    const byHub = new Map<number, number>();
    journeys.forEach(j => { byHub.set(j.hub, (byHub.get(j.hub) ?? 0) + 1); });
    journeys.forEach(j => {
      const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
      polarRef.current.set(j.id, radialOrbitTarget(j, seedOf(j.id), 0, spread));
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
    if (!document.fullscreenElement) containerRef.current?.requestFullscreen?.();
    else document.exitFullscreen?.();
  }

  const sweepAngle = isLive ? (elapsedMs / 4000) % (2 * Math.PI) : null;
  const hubCounts = HUB_LABELS.map((_, hub) => journeys.filter(j => j.hub >= hub).length);
  const segCounts = Array.from({ length: 6 }, (_, s) => journeys.filter(j => j.segment === s).length);

  return (
    <div ref={containerRef} className="funnel-space-root relative" style={{ background: "var(--bg)" }}>
      <button
        onClick={toggleFullscreen}
        className="absolute top-2 right-2 z-10 p-1 rounded opacity-50 hover:opacity-100 transition-opacity"
        style={{ color: "var(--text-3)", background: "var(--surface-2)", border: "1px solid var(--border-t)" }}
        title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
      >
        {isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
      </button>
      {showEscHint && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 text-[10px] rounded" style={{ background: "var(--surface-3)", color: "var(--text-2)", border: "1px solid var(--border-t)" }}>
          Press <kbd className="px-1 py-0.5 rounded text-[9px]" style={{ background: "var(--surface-2)" }}>Esc</kbd> to exit fullscreen
        </div>
      )}
      <svg viewBox={`0 0 ${RADIAL_W} ${RADIAL_H}`} width="100%" style={{ display: "block", maxHeight: isFullscreen ? "calc(100vh - 6vh)" : undefined }} aria-label="Extraction pipeline radial">
        {/* Rings */}
        {RING.map((r, hub) => {
          const color = `var(--funnel-s${hub})`;
          const count = hubCounts[hub] ?? 0;
          const prev = hub < 4 ? (hubCounts[hub + 1] ?? 0) : null;
          const pct = prev != null && count > 0 ? Math.round((prev / count) * 1000) / 10 : null;
          return (
            <g key={hub}>
              <circle cx={RADIAL_CX} cy={RADIAL_CY} r={r} fill="none" stroke={color} strokeWidth={0.6} strokeDasharray="4 8" className="funnel-hub-ring" style={{ animationDelay: `${hub * 0.6}s` }} />
              <text x={RADIAL_CX} y={RADIAL_CY - r - 8} textAnchor="middle" fontSize={9} fill="var(--text-3)" style={{ userSelect: "none", textTransform: "uppercase", letterSpacing: "0.12em", fontFamily: "var(--font-mono)" }}>{HUB_LABELS[hub]} · {count}{pct != null ? ` · ${pct}%` : ""}</text>
              <circle cx={RADIAL_CX} cy={RADIAL_CY} r={r + 10} fill="transparent" stroke="transparent" strokeWidth={20} style={{ cursor: "default" }} onMouseEnter={() => setHoveredRing(hub)} onMouseLeave={() => setHoveredRing(null)} />
              {hoveredRing === hub && (
                <g>
                  <rect x={RADIAL_CX - 64} y={RADIAL_CY - r - 52} width={128} height={42} rx={4} fill="var(--surface-3)" stroke="var(--border-t)" strokeWidth={0.6} filter="drop-shadow(0 2px 4px rgba(0,0,0,0.3))" />
                  <text x={RADIAL_CX} y={RADIAL_CY - r - 37} textAnchor="middle" fontSize={10} fontWeight="600" fill="var(--text)" style={{ userSelect: "none" }}>{HUB_LABELS[hub]}</text>
                  <text x={RADIAL_CX} y={RADIAL_CY - r - 22} textAnchor="middle" fontSize={9} fill="var(--text-3)" style={{ userSelect: "none" }}>{count} leads{pct != null ? ` · ${pct}% advance` : ""}</text>
                </g>
              )}
            </g>
          );
        })}
        {/* Live sweep */}
        {sweepAngle != null && !reducedMotion && (
          <g>
            <line x1={RADIAL_CX} y1={RADIAL_CY} x2={RADIAL_CX + Math.cos(sweepAngle) * ((RING[0] ?? 288) + 20)} y2={RADIAL_CY + Math.sin(sweepAngle) * ((RING[0] ?? 288) + 20)} stroke="var(--accent-t)" strokeWidth={1} opacity={0.25} />
            <path
              d={(() => {
                const rv = (RING[0] ?? 288) + 20;
                const a0 = sweepAngle - 0.18;
                const a1 = sweepAngle;
                return `M ${RADIAL_CX} ${RADIAL_CY} L ${RADIAL_CX + Math.cos(a0) * rv} ${RADIAL_CY + Math.sin(a0) * rv} A ${rv} ${rv} 0 0 1 ${RADIAL_CX + Math.cos(a1) * rv} ${RADIAL_CY + Math.sin(a1) * rv} Z`;
              })()}
              fill="var(--accent-t)" opacity={0.06}
            />
          </g>
        )}
        {/* Centre core */}
        <circle cx={RADIAL_CX} cy={RADIAL_CY} r={30} fill="var(--surface-2)" stroke="var(--border-t)" strokeWidth={0.8} />
        <text x={RADIAL_CX} y={RADIAL_CY + 4} textAnchor="middle" fontSize={10} fill="var(--text-2)" style={{ userSelect: "none" }}>{journeys.length}</text>
        <text x={RADIAL_CX} y={RADIAL_CY + 16} textAnchor="middle" fontSize={7.5} fill="var(--text-3)" style={{ userSelect: "none", textTransform: "uppercase", letterSpacing: "0.1em" }}>leads</text>
        {/* Nodes */}
        {journeys.map(j => {
          const seed = seedOf(j.id);
          const byHub = new Map<number, number>();
          journeys.forEach(jj => { byHub.set(jj.hub, (byHub.get(jj.hub) ?? 0) + 1); });
          const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
          const polar = polarRef.current.get(j.id) ?? radialOrbitTarget(j, seed, elapsedMs, spread);
          const { r: pr, a: pa } = reducedMotion ? radialOrbitTarget(j, seed, 0, spread) : polar;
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
          const segColor = SEGMENT_COLORS[j.segment] ?? "var(--text-3)";
          return (
            <g key={j.id} style={{ cursor: "pointer" }} onClick={() => onNodeClick?.(j)} onMouseEnter={() => setHovered(j.id)} onMouseLeave={() => setHovered(null)}>
              {pulses && !reducedMotion && (
                <circle cx={x} cy={y} r={nr + 3} fill="none" stroke={isConverted ? "var(--ok)" : "var(--funnel-hot)"} strokeWidth={1} className="funnel-halo" style={{ animationDelay: `${(seed % 6) * 0.4}s`, animationDuration: isConverted ? "3.4s" : "2.6s" }} />
              )}
              <circle cx={x} cy={y} r={nr + 2.5} fill="none" stroke={segColor} strokeWidth={0.7} opacity={isHov ? 0.8 : 0.3 * Math.max(0, 1 - j.decayFactor)} />
              {(() => {
                const isEnriching = es === "enriching";
                const isExtracting = vs === "extracting";
                const enrichDone = es === "done";
                const verifyDone = vs === "done";
                if (isEnriching || isExtracting) {
                  const spinAngle = (elapsedMs / 600) % (2 * Math.PI);
                  const arcLen = circ * 0.35;
                  return <circle cx={x} cy={y} r={arcR} fill="none" stroke={isExtracting ? "var(--ok)" : "var(--funnel-warm)"} strokeWidth={1.5} strokeDasharray={`${arcLen} ${circ - arcLen}`} strokeDashoffset={-spinAngle * arcR} opacity={0.85} />;
                }
                if (enrichDone && !verifyDone) return <circle cx={x} cy={y} r={arcR} fill="none" stroke="var(--funnel-warm)" strokeWidth={1.5} strokeDasharray={`${circ * 0.5} ${circ * 0.5}`} opacity={0.55} />;
                if (verifyDone) return <circle cx={x} cy={y} r={arcR} fill="none" stroke="var(--ok)" strokeWidth={1.5} opacity={0.45} />;
                return null;
              })()}
              <circle cx={x} cy={y} r={isHov ? nr + 1.5 : nr} fill={color} stroke="var(--bg)" strokeWidth={1} opacity={isHov ? 1 : opacity} />
              {isHov && (() => {
                const flipX = x + 174 > RADIAL_W;
                const tx = flipX ? x - 174 : x + 10;
                const flipY = y - 58 < 0;
                const ty = flipY ? y + 10 : y - 58;
                return (
                  <g>
                    <rect x={tx} y={ty} width={164} height={62} rx={4} fill="var(--surface-3)" stroke="var(--border-t)" strokeWidth={0.6} filter="drop-shadow(0 2px 6px rgba(0,0,0,0.35))" />
                    <text x={tx + 8} y={ty + 16} fontSize={9.5} fontWeight="600" fill="var(--text)" style={{ userSelect: "none" }}>{j.label.slice(0, 22)}</text>
                    <text x={tx + 8} y={ty + 29} fontSize={8.5} fill="var(--text-2)" style={{ userSelect: "none" }}>{`Stage: ${HUB_LABELS[j.hub]}`}</text>
                    <text x={tx + 8} y={ty + 41} fontSize={8.5} fill="var(--text-2)" style={{ userSelect: "none" }}>{j.scoreLabel ? `${j.scoreLabel.charAt(0).toUpperCase()}${j.scoreLabel.slice(1)}${j.scoreValue != null ? ` · ${j.scoreValue}` : ""}` : j.relationship}</text>
                    <text x={tx + 8} y={ty + 53} fontSize={8} fill="var(--text-3)" style={{ userSelect: "none" }}>{relativeTime(j.lastTouchMs)}</text>
                  </g>
                );
              })()}
            </g>
          );
        })}
        {/* Segment legend */}
        {SEGMENT_LABELS.map((label, s) => {
          const count = segCounts[s] ?? 0;
          if (count === 0) return null;
          return (
            <g key={s} transform={`translate(${RADIAL_W - 140}, ${40 + s * 22})`}>
              <circle cx={6} cy={6} r={4} fill={SEGMENT_COLORS[s] ?? "var(--text-3)"} opacity={0.8} />
              <text x={16} y={10} fontSize={9} fill="var(--text-2)" style={{ userSelect: "none" }}>{label} · {count}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
