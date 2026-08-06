/**
 * FunnelFlowCanvas.tsx — Flow projection of the extraction pipeline.
 *
 * Full spec implementation (§7, §8a, §8c, §8d):
 *  - Entry replay: nodes start 60px left of hub-0, hop through each stage
 *    they visited with arc trajectories (easeInOut, 950ms/leg + 420ms dwell)
 *  - smoothK frame-rate-independent position lerp
 *  - 9 spine pulse dots traveling the horizontal spine
 *  - Hub breathing rings (funnel-hub-ring CSS class, staggered delay)
 *  - Node halos (funnel-halo CSS, converted + hot-fresh only)
 *  - Fullscreen button + requestFullscreen() with Escape toast
 *  - Per-node extraction step progress arcs
 *  - Rich 4-line hover tooltips on nodes + hub hover tooltips
 */
import * as React from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import {
  FLOW_W, FLOW_H, FLOW_CY, HUB_RADII, HUB_LABELS,
  hubX, nodeRadius, decayedColor,
  ENTER_DELAY, HOP_MS, DWELL_MS, PULSE_COUNT, GOLDEN,
  type FunnelJourney, type TouchRecord,
} from "@/lib/viz/funnelModel";

// ─── Spec constants ───────────────────────────────────────────────────────────
const STAGE_COLORS = [
  "var(--funnel-s0)",
  "var(--funnel-s1)",
  "var(--funnel-s2)",
  "var(--funnel-s3)",
  "var(--funnel-s4)",
] as const;

// ─── Math helpers (spec §7) ───────────────────────────────────────────────────
/** Deterministic pseudo-random, quantized to 4 decimals (prevents SSR hydration mismatch). */
function rnd(seed: number, salt: number): number {
  const x = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453123;
  return Math.round((x - Math.floor(x)) * 10000) / 10000;
}

function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 2 * c * c : -1 + (4 - 2 * c) * c;
}

/** Frame-rate-independent exponential lerp (spec §7 smoothK). */
function smoothK(current: number, target: number, dtMs: number, halfLifeMs = 80): number {
  const k = 1 - Math.pow(0.5, Math.min(dtMs, 64) / halfLifeMs);
  return current + (target - current) * k;
}

function orbitSpreadFactor(clusterCount: number): number {
  return Math.min(2.4, Math.max(1, Math.sqrt(clusterCount / 12)));
}

/** Stagger delay so entire dataset enters within ~5s regardless of size. */
function staggerMs(count: number): number {
  return Math.min(340, 5000 / Math.max(1, count));
}

// ─── Orbit target (spec §8a) ──────────────────────────────────────────────────
function orbitTarget(
  j: FunnelJourney,
  idx: number,
  tMs: number,
  spread: number,
): { x: number; y: number } {
  const hub = j.hub;
  const hR = HUB_RADII[hub] ?? 24;
  const speed = (0.0001 + rnd(idx, 2) * 0.00012) * (rnd(idx, 3) > 0.5 ? 1 : -1);
  const a = idx * GOLDEN + rnd(idx, 4) * 0.5 + tMs * speed;
  const r = hR + 5 + ((1 - j.likelihood / 100) * 20 + rnd(idx, 1) * 7) * spread;
  const yFlat = 0.85 / Math.sqrt(spread);
  return {
    x: hubX(hub) + Math.cos(a) * r + Math.sin(tMs * 0.0007 + idx * 2.1) * 1.6,
    y: FLOW_CY + Math.sin(a) * r * yFlat + Math.sin(tMs * 0.0009 + idx * 1.3) * 2.2,
  };
}

// ─── Entry replay (spec §8a replayPos) ───────────────────────────────────────
function replayPos(
  j: FunnelJourney,
  idx: number,
  tMs: number,
  stagger: number,
): { x: number; y: number } | null {
  let t = tMs - (ENTER_DELAY + idx * stagger);
  if (t <= 0) {
    return {
      x: hubX(0) - 60 - rnd(idx, 5) * 30,
      y: FLOW_CY + (rnd(idx, 6) - 0.5) * 80,
    };
  }
  // Build the hub sequence this node actually visited
  const stageOrder = ["imported", "researched", "contacts_found", "verified", "hot"];
  const hubs: number[] = j.touches
    .map(touch => stageOrder.indexOf(touch.stage))
    .filter(h => h >= 0);
  if (hubs.length === 0) hubs.push(j.hub);
  if (hubs[hubs.length - 1] !== j.hub) hubs.push(j.hub);

  for (let leg = 0; leg < hubs.length - 1; leg++) {
    if (t < HOP_MS) {
      const u = easeInOut(t / HOP_MS);
      const x0 = hubX(hubs[leg]);
      const x1 = hubX(hubs[leg + 1]);
      const arcDir = rnd(idx, 8) > 0.5 ? 1 : -1;
      return {
        x: x0 + (x1 - x0) * u,
        y: FLOW_CY - Math.sin(u * Math.PI) * (18 + rnd(idx, 7) * 22) * arcDir,
      };
    }
    t -= HOP_MS;
    if (t < DWELL_MS) return { x: hubX(hubs[leg + 1]), y: FLOW_CY };
    t -= DWELL_MS;
  }
  return null; // finished — hand over to orbit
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

// ─── Types ────────────────────────────────────────────────────────────────────
interface Props {
  journeys: FunnelJourney[];
  prevJourneys?: FunnelJourney[];
  isLive: boolean;
  onNodeClick?: (journey: FunnelJourney) => void;
}

interface NodePos { x: number; y: number; }

// ─── Component ───────────────────────────────────────────────────────────────
export function FunnelFlowCanvas({ journeys, isLive, onNodeClick }: Props) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [startMs] = React.useState(() => Date.now());
  const [hovered, setHovered] = React.useState<number | null>(null);
  const [hoveredHub, setHoveredHub] = React.useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [showEscHint, setShowEscHint] = React.useState(false);
  const rafRef = React.useRef<number | null>(null);
  const lastFrameMs = React.useRef<number>(Date.now());
  const posRef = React.useRef<Map<number, NodePos>>(new Map());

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
        const replay = replayPos(j, idx, elapsed, sg);
        const target = replay ?? orbitTarget(j, idx, elapsed, spread);
        const prev = posRef.current.get(j.id) ?? target;
        posRef.current.set(j.id, {
          x: smoothK(prev.x, target.x, dtMs),
          y: smoothK(prev.y, target.y, dtMs),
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
      posRef.current.set(j.id, orbitTarget(j, idx, 0, spread));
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

  // Spine pulse positions (spec §8a — 9 pulses)
  const elapsed = nowMs - startMs;
  const spinePulses = Array.from({ length: PULSE_COUNT }, (_, p) => {
    const legCount = HUB_LABELS.length - 1;
    const leg = p % legCount;
    const u = ((elapsed * (0.00008 + rnd(p, 9) * 0.00005) + rnd(p, 10)) % 1 + 1) % 1;
    const x0 = hubX(leg);
    const x1 = hubX(leg + 1);
    return {
      cx: x0 + (x1 - x0) * u,
      cy: FLOW_CY + Math.sin(u * Math.PI * 2 + p) * 2,
      opacity: 0.5 * Math.sin(u * Math.PI),
    };
  });

  const hubReached = HUB_LABELS.map((_, hub) => journeys.filter(j => j.hub >= hub).length);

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
        viewBox={`0 0 ${FLOW_W} ${FLOW_H}`}
        width="100%"
        style={{ display: "block", maxHeight: isFullscreen ? "calc(100vh - 6vh)" : undefined }}
        aria-label="Extraction pipeline flow"
      >
        {/* ── Spine line ── */}
        <line
          x1={hubX(0)} y1={FLOW_CY}
          x2={hubX(HUB_LABELS.length - 1)} y2={FLOW_CY}
          stroke="var(--border-t)"
          strokeWidth={1}
          opacity={0.5}
        />
        {/* ── Spine pulse dots (spec §8a — 9 traveling pulses) ── */}
        {!reducedMotion && spinePulses.map((p, i) => (
          <circle
            key={`sp-${i}`}
            cx={p.cx} cy={p.cy}
            r={1.8}
            fill="var(--funnel-warm)"
            opacity={Math.max(0, p.opacity)}
          />
        ))}
        {/* ── Hubs (spec §8a) ── */}
        {HUB_LABELS.map((label, hub) => {
          const cx = hubX(hub);
          const r = HUB_RADII[hub] ?? 24;
          const color = STAGE_COLORS[hub] ?? "var(--text-3)";
          const total = hubReached[hub] ?? 0;
          const prev = hub > 0 ? (hubReached[hub - 1] ?? 0) : null;
          const pct = prev != null && prev > 0 ? Math.round((total / prev) * 1000) / 10 : null;
          return (
            <g key={hub}>
              {/* Breathing dashed ring (spec §8a + CSS .funnel-hub-ring) */}
              <circle
                cx={cx} cy={FLOW_CY}
                r={r + 10}
                fill="none"
                stroke={color}
                strokeWidth={0.8}
                strokeDasharray="3 7"
                className="funnel-hub-ring"
                style={{ animationDelay: `${hub * 0.6}s` }}
              />
              {/* Hub disc */}
              <circle
                cx={cx} cy={FLOW_CY}
                r={r}
                fill="var(--surface-2)"
                stroke={color}
                strokeWidth={1.2}
                opacity={0.6}
              />
              {/* Centre dot */}
              <circle cx={cx} cy={FLOW_CY} r={2.5} fill={color} opacity={0.8} />
              {/* Label above cluster (spec §8a — labels go above) */}
              <text
                x={cx} y={FLOW_CY - r - 52}
                textAnchor="middle"
                fontSize={10.5}
                fill="var(--text-2)"
                style={{ userSelect: "none", textTransform: "uppercase", letterSpacing: "0.16em", fontFamily: "var(--font-mono)" }}
              >
                {label}
              </text>
              {/* Count + conversion % */}
              <text
                x={cx} y={FLOW_CY - r - 36}
                textAnchor="middle"
                fontSize={10}
                fill="var(--text-3)"
                style={{ userSelect: "none" }}
              >
                {total}{pct != null ? ` · ${pct}%` : ""}
              </text>
              {/* Invisible hit area for hub hover */}
              <circle
                cx={cx} cy={FLOW_CY}
                r={r + 14}
                fill="transparent"
                style={{ cursor: "default" }}
                onMouseEnter={() => setHoveredHub(hub)}
                onMouseLeave={() => setHoveredHub(null)}
              />
              {/* Hub hover tooltip */}
              {hoveredHub === hub && (
                <g>
                  <rect
                    x={cx - 64} y={FLOW_CY + r + 14}
                    width={128} height={42}
                    rx={4}
                    fill="var(--surface-3)"
                    stroke="var(--border-t)"
                    strokeWidth={0.6}
                    filter="drop-shadow(0 2px 4px rgba(0,0,0,0.3))"
                  />
                  <text x={cx} y={FLOW_CY + r + 29} textAnchor="middle" fontSize={10} fontWeight="600" fill="var(--text)" style={{ userSelect: "none" }}>
                    {HUB_LABELS[hub]}
                  </text>
                  <text x={cx} y={FLOW_CY + r + 45} textAnchor="middle" fontSize={9} fill="var(--text-3)" style={{ userSelect: "none" }}>
                    {total} leads{pct != null ? ` · ${pct}% conv.` : ""}
                  </text>
                </g>
              )}
            </g>
          );
        })}
        {/* ── Nodes (spec §8c) ── */}
        {journeys.map((j, idx) => {
          const byHub = new Map<number, number>();
          journeys.forEach(jj => { byHub.set(jj.hub, (byHub.get(jj.hub) ?? 0) + 1); });
          const spread = orbitSpreadFactor(byHub.get(j.hub) ?? 1);
          const pos = posRef.current.get(j.id);
          const { x, y } = reducedMotion
            ? orbitTarget(j, idx, 0, spread)
            : (pos ?? orbitTarget(j, idx, elapsed, spread));
          const r = nodeRadius(j.likelihood);
          const color = decayedColor(j.relationship, j.decayFactor);
          const opacity = Math.max(0.12, 1 - j.decayFactor * 0.88);
          const isHov = hovered === j.id;
          const isConverted = j.hub === 4;
          const isHotFresh = j.relationship === "hot" && j.decayFactor < 0.5;
          const pulses = isConverted || isHotFresh;
          const es = j.enrichmentStatus;
          const vs = j.verifiedExtractStatus;
          const pr = r + 6;
          const circ = 2 * Math.PI * pr;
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
                  r={r + 3}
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
              {/* Relationship ring (spec §8c) */}
              <circle
                cx={x} cy={y}
                r={r + 2.5}
                fill="none"
                stroke={
                  j.relationship === "hot" ? "var(--funnel-hot)"
                  : j.relationship === "warm" ? "var(--funnel-warm)"
                  : "var(--text-3)"
                }
                strokeWidth={0.8}
                strokeDasharray={j.relationship === "cold" ? "2 3" : undefined}
                opacity={isHov ? 0.9 : 0.35 * Math.max(0, 1 - j.decayFactor)}
              />
              {/* Hot outer ring */}
              {j.relationship === "hot" && (
                <circle
                  cx={x} cy={y}
                  r={r + 5}
                  fill="none"
                  stroke="var(--funnel-hot)"
                  strokeWidth={0.6}
                  opacity={0.25 * Math.max(0, 1 - j.decayFactor)}
                />
              )}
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
                      cx={x} cy={y} r={pr}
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
                  return (
                    <circle
                      cx={x} cy={y} r={pr}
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
                      cx={x} cy={y} r={pr}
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
                r={isHov ? r + 1.5 : r}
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
        {/* ── Flow legend (spec §11 — Flow: hue = stage) ── */}
        {STAGE_COLORS.map((color, s) => {
          const count = (hubReached[s] ?? 0) - (s < 4 ? (hubReached[s + 1] ?? 0) : 0);
          if (count === 0) return null;
          return (
            <g key={s} transform={`translate(${FLOW_W - 140}, ${40 + s * 22})`}>
              <circle cx={6} cy={6} r={4} fill={color} opacity={0.8} />
              <text x={16} y={10} fontSize={9} fill="var(--text-2)" style={{ userSelect: "none" }}>
                {HUB_LABELS[s]} · {count}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
