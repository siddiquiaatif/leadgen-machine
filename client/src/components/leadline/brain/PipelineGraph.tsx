/**
 * Pipeline Graph renderer — the centrepiece.
 *
 * Performance shape worth preserving: ambient drift is applied to three `<g>`
 * layers rather than to each node, so a graph of several hundred nodes runs
 * three CSS animations instead of hundreds. Same for edge shimmer.
 *
 * The camera is a per-frame lerp driven by requestAnimationFrame, not a CSS
 * transition, because the target changes mid-flight when the user clicks a
 * second node — a transition would restart from zero and stutter.
 */
import * as React from "react";
import {
  type GraphGeometry,
  type GraphNode,
  type Camera,
  HOME_CAMERA,
  GLIDE_FOCUS,
  GLIDE_HOME,
  stepCamera,
  cameraSettled,
  focusOn,
} from "@/lib/viz/brainGraph";
import { SectionLabel, Badge } from "../Terminal";

const NODE_LAYER_CLASSES = ["layer-a", "layer-b", "layer-c"] as const;
const EDGE_LAYER_CLASSES = ["edge-layer-a", "edge-layer-b", "edge-layer-c"] as const;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function PipelineGraph({
  geometry,
  selectedId,
  onSelect,
}: {
  geometry: GraphGeometry;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { nodes, edges, width, height, centre, rings, empty, droppedEdges, legend } = geometry;

  const [camera, setCamera] = React.useState<Camera>(HOME_CAMERA);
  const targetRef = React.useRef<Camera>(HOME_CAMERA);
  const frameRef = React.useRef<number | null>(null);
  const glideRef = React.useRef<number>(GLIDE_HOME);

  /**
   * Auto-frame the canvas on the drawn content.
   *
   * The layout maths always spends the full 880x600 canvas, so a pipeline of a
   * handful of nodes draws inside the middle third and renders as a tiny blob
   * ringed by dead space. Cropping the viewBox to the content bounding box (plus
   * label room) fixes that without touching the geometry: a dense graph already
   * fills the canvas, so its box converges on the full extent and nothing about
   * the busy case changes.
   */
  const frame = React.useMemo(() => {
    if (nodes.length === 0) return { x: 0, y: 0, w: width, h: height };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      const pad = n.radius + 26; // node radius plus the label that sits beneath it
      if (n.x - pad < minX) minX = n.x - pad;
      if (n.y - pad < minY) minY = n.y - pad;
      if (n.x + pad > maxX) maxX = n.x + pad;
      if (n.y + pad > maxY) maxY = n.y + pad;
    }
    // Preserve the canvas aspect ratio: the ambient drift and camera lerp are
    // expressed in canvas units and would shear if the box were anisotropic.
    const aspect = width / height;
    let w = Math.max(maxX - minX, 220);
    let h = Math.max(maxY - minY, 220 / aspect);
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    return {
      x: Math.round((minX + maxX) / 2 - w / 2),
      y: Math.round((minY + maxY) / 2 - h / 2),
      w: Math.round(w),
      h: Math.round(h),
    };
  }, [nodes, width, height]);

  const selected = React.useMemo(
    () => nodes.find(n => n.id === selectedId) ?? null,
    [nodes, selectedId],
  );

  /** Retarget the camera and start (or continue) the glide loop. */
  const retarget = React.useCallback((target: Camera, glide: number) => {
    targetRef.current = target;
    glideRef.current = prefersReducedMotion() ? 1 : glide;
    if (frameRef.current !== null) return;

    const tick = () => {
      setCamera(prev => {
        const next = stepCamera(prev, targetRef.current, glideRef.current);
        if (cameraSettled(next, targetRef.current)) {
          frameRef.current = null;
          return targetRef.current;
        }
        frameRef.current = requestAnimationFrame(tick);
        return next;
      });
    };
    frameRef.current = requestAnimationFrame(tick);
  }, []);

  React.useEffect(() => {
    if (selected) {
      retarget(focusOn(selected, centre), GLIDE_FOCUS);
    } else {
      retarget(HOME_CAMERA, GLIDE_HOME);
    }
  }, [selected, centre, retarget]);

  React.useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  // Escape returns the camera home — the standard way out of a zoomed state.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedId !== null) onSelect(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, onSelect]);

  const nodesByLayer = React.useMemo(() => {
    const buckets: GraphNode[][] = [[], [], []];
    nodes.forEach(n => {
      const idx = NODE_LAYER_CLASSES.indexOf(n.layer);
      buckets[idx < 0 ? 0 : idx].push(n);
    });
    return buckets;
  }, [nodes]);

  const edgesByLayer = React.useMemo(() => {
    const buckets: GraphGeometry["edges"][] = [[], [], []];
    edges.forEach(e => {
      const idx = EDGE_LAYER_CLASSES.indexOf(e.layer);
      buckets[idx < 0 ? 0 : idx].push(e);
    });
    return buckets;
  }, [edges]);

  /** Neighbour set for dimming, so a focused node's context stays legible. */
  const neighbours = React.useMemo(() => {
    if (!selectedId) return null;
    const set = new Set<string>([selectedId]);
    edges.forEach(e => {
      if (e.from === selectedId) set.add(e.to);
      if (e.to === selectedId) set.add(e.from);
    });
    return set;
  }, [selectedId, edges]);

  return (
    <section aria-labelledby="pipeline-graph-heading" className="view">
      <SectionLabel count={`${nodes.length} nodes · ${edges.length} edges`}>
        <span id="pipeline-graph-heading">Pipeline graph</span>
      </SectionLabel>
      {selectedId ? (
        <div className="flex justify-end -mt-2 mb-3">
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="text-[9px] font-bold uppercase tracking-[0.14em] px-2 py-1 press"
            style={{ border: "1px solid var(--border-t)", color: "var(--text-2)" }}
          >
            reset view · esc
          </button>
        </div>
      ) : null}

      <div style={{ border: "1px solid var(--border-t)", background: "var(--surface)" }}>
        {empty ? (
          <div className="p-8 text-center">
            <p
              className="text-[11px] uppercase tracking-[0.14em] font-bold"
              style={{ color: "var(--text-2)" }}
            >
              Nothing to draw yet
            </p>
            <p className="text-xs mt-2" style={{ color: "var(--text-3)" }}>
              The graph is built from real products, sources, leads and grades.
            </p>
          </div>
        ) : (
          <svg
            viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`}
            className="w-full h-auto"
            style={{
              /* Published so labels can counter-scale and stay legible while zoomed. */
              ["--cam-scale" as string]: String(camera.scale),
              cursor: selectedId ? "zoom-out" : "default",
            }}
            role="img"
            aria-label={`Pipeline graph with ${nodes.length} nodes across five tiers`}
            onClick={e => {
              if (e.target === e.currentTarget) onSelect(null);
            }}
          >
            <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
              {/* Tier guide rings, faint — structure without competing with data. */}
              {rings.map((r, i) =>
                r > 0 ? (
                  <circle
                    key={i}
                    cx={centre.x}
                    cy={centre.y}
                    r={r}
                    fill="none"
                    stroke="var(--border-t)"
                    strokeWidth={0.5}
                    strokeDasharray="2 6"
                    opacity={0.5}
                  />
                ) : null,
              )}

              {/* Three edge layers, three animations. */}
              {edgesByLayer.map((bucket, i) => (
                <g key={`e${i}`} className={EDGE_LAYER_CLASSES[i]}>
                  {bucket.map((e, j) => {
                    const dim = neighbours !== null && !(neighbours.has(e.from) && neighbours.has(e.to));
                    return (
                      <path
                        key={j}
                        d={e.path}
                        fill="none"
                        stroke={e.token}
                        strokeWidth={e.kind === "suppression" ? 1.4 : 0.8}
                        strokeDasharray={e.kind === "suppression" ? "4 3" : undefined}
                        className={e.active ? "edge-active" : undefined}
                        opacity={dim ? 0.06 : 0.55}
                        style={{ transition: "opacity 180ms var(--ease)" }}
                      />
                    );
                  })}
                </g>
              ))}

              {/* Three node layers, three animations. */}
              {nodesByLayer.map((bucket, i) => (
                <g key={`n${i}`} className={NODE_LAYER_CLASSES[i]}>
                  {bucket.map(node => {
                    const isSel = node.id === selectedId;
                    const dim = neighbours !== null && !neighbours.has(node.id);
                    return (
                      <g
                        key={node.id}
                        opacity={dim ? 0.12 : 1}
                        style={{ transition: "opacity 180ms var(--ease)", cursor: "pointer", outline: "none" }}
                        onClick={ev => {
                          ev.stopPropagation();
                          onSelect(isSel ? null : node.id);
                        }}
                        tabIndex={0}
                        role="button"
                        aria-label={`${node.kind}: ${node.label}`}
                        onKeyDown={ev => {
                          if (ev.key === "Enter" || ev.key === " ") {
                            ev.preventDefault();
                            onSelect(isSel ? null : node.id);
                          }
                        }}
                      >
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={node.radius}
                          fill={node.token}
                          stroke={
                            isSel
                              ? "var(--text)"
                              : node.dashed
                                ? "var(--border-strong)"
                                : "transparent"
                          }
                          strokeWidth={isSel ? 2 : node.dashed ? 1 : 0}
                          strokeDasharray={node.dashed ? "2 2" : undefined}
                        />
                        {/* Glyphs only on structural tiers: 300 lead glyphs would be noise. */}
                        {node.kind !== "lead" ? (
                          <text
                            x={node.x}
                            y={node.y + 0.5}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            style={{
                              fontSize: node.radius * 0.95,
                              fill: "var(--accent-ink)",
                              fontWeight: 800,
                              pointerEvents: "none",
                            }}
                          >
                            {node.glyph}
                          </text>
                        ) : null}
                        {/* Labels for structural tiers, counter-scaled so they do not
                            balloon when the camera zooms in. */}
                        {node.kind !== "lead" || isSel ? (
                          <text
                            x={node.x}
                            y={node.y + node.radius + 9}
                            textAnchor="middle"
                            style={{
                              fontSize: `calc(8px / var(--cam-scale, 1))`,
                              fill: "var(--text-3)",
                              letterSpacing: "0.08em",
                              pointerEvents: "none",
                            }}
                          >
                            {node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label}
                          </text>
                        ) : null}
                      </g>
                    );
                  })}
                </g>
              ))}
            </g>
          </svg>
        )}

        <div
          className="px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1"
          style={{ borderTop: "1px solid var(--border-t)" }}
        >
          <p className="text-[10px]" style={{ color: "var(--text-3)" }}>
            {legend}
          </p>
          {/* Dropped edges are surfaced, not swallowed. */}
          {droppedEdges > 0 ? (
            <Badge role="warn" title="Edges whose endpoint was not in the node set">
              {droppedEdges} unresolved
            </Badge>
          ) : null}
        </div>
      </div>
    </section>
  );
}
