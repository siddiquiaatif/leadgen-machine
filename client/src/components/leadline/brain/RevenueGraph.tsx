/**
 * RevenueGraph.tsx — radial projection of the Revenue Brain.
 *
 * Two circles per node (outer background-filled + inner tinted fill).
 * d3-force holds the deterministic rest layout against interaction.
 * Camera is a per-frame lerp via requestAnimationFrame.
 * Labels do not scale with zoom (fixedLabel).
 */
import * as React from "react";
import {
  forceSimulation,
  forceLink,
  forceManyBody,
  forceRadial,
  forceX,
  forceY,
  forceCollide,
  type SimulationNodeDatum,
  type SimulationLinkDatum,
} from "d3-force";
import {
  W, H, CX, CY,
  responsiveRingR,
  computeRestPositions,
  HOME_CAMERA,
  CAM_EASE,
  CAM_EASE_HOME,
  stepCamera,
  cameraSettled,
  focusOn,
  computeViewBox,
  fixedLabel,
  trimLabel,
  CATEGORY,
  nodeRadialR,
  EDGE_TOKEN,
  EDGE_STROKE,
  type Camera,
  type EdgeKind,
} from "@/lib/viz/radialLayout";
import { SECTOR_COLORS, type GraphNode, type GraphEdge } from "@/lib/viz/knowledgeGraph";
import "./brain-graph.css";

interface SimNode extends SimulationNodeDatum, GraphNode {
  x: number;
  y: number;
  fx?: number | null;
  fy?: number | null;
}

interface SimEdge extends SimulationLinkDatum<SimNode> {
  id: string;
  kind: EdgeKind;
  sourceId: string;
  targetId: string;
}

function getNodeColor(node: GraphNode): string {
  if (node.kind === "team" && node.color) return node.color;
  const cat = CATEGORY[node.kind];
  return `var(${cat.token})`;
}

function statusDot(status?: string): string {
  if (!status) return "";
  if (status === "ok") return "var(--ok)";
  if (status === "warn") return "var(--warn)";
  if (status === "err") return "var(--err)";
  if (status === "not_configured") return "var(--text-3)";
  return "";
}

export interface RevenueGraphProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  hoveredId: string | null;
  litSet: Set<string> | null; // null = everything lit
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  width?: number;
  height?: number;
}

export function RevenueGraph({
  nodes,
  edges,
  selectedId,
  hoveredId,
  litSet,
  onSelect,
  onHover,
  width = W,
  height = H,
}: RevenueGraphProps) {
  const ringR = React.useMemo(() => responsiveRingR(width, height), [width, height]);
  const cx = width / 2;
  const cy = height / 2;

  // Degree map for radius scaling
  const degreeMap = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const e of edges) {
      m.set(e.source, (m.get(e.source) ?? 0) + 1);
      m.set(e.target, (m.get(e.target) ?? 0) + 1);
    }
    return m;
  }, [edges]);

  // Simulation nodes/edges (mutable refs)
  const simNodesRef = React.useRef<SimNode[]>([]);
  const simEdgesRef = React.useRef<SimEdge[]>([]);
  const simRef = React.useRef<ReturnType<typeof forceSimulation<SimNode>> | null>(null);
  const [tick, setTick] = React.useState(0);

  // Camera
  const [camera, setCamera] = React.useState<Camera>(HOME_CAMERA);
  const targetCameraRef = React.useRef<Camera>(HOME_CAMERA);
  const camEaseRef = React.useRef<number>(CAM_EASE_HOME);
  const camFrameRef = React.useRef<number | null>(null);

  // Drag state
  const dragNodeRef = React.useRef<SimNode | null>(null);
  const dragFrameCountRef = React.useRef(0);
  const svgRef = React.useRef<SVGSVGElement>(null);

  // RAF throttle for simulation
  const rafRef = React.useRef<number | null>(null);

  // ── Initialise simulation ──────────────────────────────────────────────
  React.useEffect(() => {
    const restPositions = computeRestPositions(nodes, cx, cy, ringR);

    // Build sim nodes seeded at rest positions
    const simNodes: SimNode[] = nodes.map(n => {
      const rest = restPositions.get(n.id) ?? { x: cx, y: cy, angle: 0 };
      return { ...n, x: rest.x, y: rest.y };
    });

    const nodeById = new Map(simNodes.map(n => [n.id, n]));

    const simEdges: SimEdge[] = edges
      .filter(e => nodeById.has(e.source) && nodeById.has(e.target))
      .map(e => ({
        id: e.id,
        kind: e.kind as EdgeKind,
        sourceId: e.source,
        targetId: e.target,
        source: nodeById.get(e.source)!,
        target: nodeById.get(e.target)!,
      }));

    simNodesRef.current = simNodes;
    simEdgesRef.current = simEdges;

    const sim = forceSimulation<SimNode>(simNodes)
      .velocityDecay(0.62)
      .alphaDecay(0.015)
      .force(
        "link",
        forceLink<SimNode, SimEdge>(simEdges)
          .id(d => d.id)
          .distance(d => {
            const a = d.source as SimNode;
            const b = d.target as SimNode;
            const diff = Math.abs(ringR[b.ring] - ringR[a.ring]);
            return diff || 40;
          })
          .strength(0.35),
      )
      .force("charge", forceManyBody<SimNode>().strength(-38))
      .force("radial", forceRadial<SimNode>(d => ringR[d.ring], cx, cy).strength(0.9))
      .force("x", forceX<SimNode>(cx).strength(0.035))
      .force("y", forceY<SimNode>(cy).strength(0.035))
      .force("collide", forceCollide<SimNode>(10));

    sim.on("tick", () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setTick(t => t + 1);
      });
    });

    simRef.current = sim;
    return () => {
      sim.stop();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [nodes, edges, cx, cy, ringR]);

  // ── Camera animation loop ──────────────────────────────────────────────
  React.useEffect(() => {
    function animate() {
      setCamera(prev => {
        const target = targetCameraRef.current;
        if (cameraSettled(prev, target)) {
          return { ...target }; // snap to exact
        }
        return stepCamera(prev, target, camEaseRef.current);
      });
      camFrameRef.current = requestAnimationFrame(animate);
    }
    camFrameRef.current = requestAnimationFrame(animate);
    return () => {
      if (camFrameRef.current !== null) cancelAnimationFrame(camFrameRef.current);
    };
  }, []);

  // Update camera target when selection changes
  React.useEffect(() => {
    if (selectedId) {
      const node = simNodesRef.current.find(n => n.id === selectedId);
      if (node) {
        targetCameraRef.current = focusOn(node.x, node.y, cx, cy);
        camEaseRef.current = CAM_EASE;
      }
    } else {
      targetCameraRef.current = HOME_CAMERA;
      camEaseRef.current = CAM_EASE_HOME;
    }
  }, [selectedId, cx, cy]);

  // ── Drag handlers ──────────────────────────────────────────────────────
  function toSvgCoords(clientX: number, clientY: number): { x: number; y: number } {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const extent = (ringR[4] + 44) * 2;
    const vw = extent / camera.k;
    const scaleX = vw / rect.width;
    const scaleY = vw / rect.height; // square viewBox
    const vbX = cx + camera.x - vw / 2;
    const vbY = cy + camera.y - vw / 2;
    return {
      x: vbX + (clientX - rect.left) * scaleX,
      y: vbY + (clientY - rect.top) * scaleY,
    };
  }

  function handleNodePointerDown(e: React.PointerEvent, node: SimNode) {
    e.stopPropagation();
    dragNodeRef.current = node;
    dragFrameCountRef.current = 0;
    node.fx = node.x;
    node.fy = node.y;
    simRef.current?.alphaTarget(0.2).restart();
    (e.target as Element).setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (!dragNodeRef.current) return;
    dragFrameCountRef.current++;
    const { x, y } = toSvgCoords(e.clientX, e.clientY);
    dragNodeRef.current.fx = x;
    dragNodeRef.current.fy = y;
  }

  function handlePointerUp(e: React.PointerEvent) {
    const node = dragNodeRef.current;
    if (!node) return;
    const wasClick = dragFrameCountRef.current <= 3;
    node.fx = null;
    node.fy = null;
    simRef.current?.alphaTarget(0).alpha(0.14).restart();
    dragNodeRef.current = null;
    if (wasClick) {
      onSelect(selectedId === node.id ? null : node.id);
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────
  const simNodes = simNodesRef.current;
  const simEdges = simEdgesRef.current;
  const viewBox = computeViewBox(camera, ringR, cx, cy);
  const labelScale = fixedLabel(1, camera.k);

  // Hover-lit neighbours
  const hoverLit = React.useMemo(() => {
    if (!hoveredId) return null;
    const lit = new Set<string>([hoveredId]);
    for (const e of edges) {
      if (e.source === hoveredId) lit.add(e.target);
      if (e.target === hoveredId) lit.add(e.source);
    }
    return lit;
  }, [hoveredId, edges]);

  function isLit(id: string): boolean {
    if (hoverLit) return hoverLit.has(id);
    if (litSet) return litSet.has(id);
    return true;
  }

  function nodeOpacity(id: string): number {
    return isLit(id) ? 1 : 0.13;
  }

  function edgeOpacity(sourceId: string, targetId: string): number {
    if (hoverLit) return (hoverLit.has(sourceId) && hoverLit.has(targetId)) ? 0.34 : 0.13;
    if (litSet) return (litSet.has(sourceId) && litSet.has(targetId)) ? 0.34 : 0.13;
    return 0.34;
  }

  return (
    <svg
      ref={svgRef}
      width={width}
      height={height}
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      style={{ display: "block", width: "100%", height: "100%", cursor: "default" }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onClick={() => onSelect(null)}
    >
      {/* Guide rings */}
      {[
        { r: (ringR[2] + ringR[3]) / 2, opacity: 0.28 },
        { r: (ringR[3] + ringR[4]) / 2, opacity: 0.20 },
      ].map(({ r, opacity }) => (
        <circle
          key={r}
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="var(--border)"
          strokeWidth={1}
          opacity={opacity}
        />
      ))}

      {/* Edges */}
      <g>
        {simEdges.map(e => {
          const src = e.source as SimNode;
          const tgt = e.target as SimNode;
          if (!isFinite(src.x) || !isFinite(src.y) || !isFinite(tgt.x) || !isFinite(tgt.y)) return null;
          const op = edgeOpacity(src.id, tgt.id);
          const token = EDGE_TOKEN[e.kind];
          const sw = EDGE_STROKE[e.kind];
          return (
            <line
              key={e.id}
              x1={src.x} y1={src.y}
              x2={tgt.x} y2={tgt.y}
              stroke={`var(${token})`}
              strokeWidth={sw}
              opacity={op}
            />
          );
        })}
      </g>

      {/* Nodes */}
      <g>
        {simNodes.map(node => {
          if (!isFinite(node.x) || !isFinite(node.y)) return null;
          const degree = degreeMap.get(node.id) ?? 0;
          const r = nodeRadialR(node.kind, degree);
          const color = getNodeColor(node);
          const op = nodeOpacity(node.id) * CATEGORY[node.kind].opacity;
          const isSelected = node.id === selectedId;
          const isHovered = node.id === hoveredId;
          const showLabel = node.ring <= 1 || isSelected || isHovered;
          const fs = fixedLabel(node.ring <= 1 ? 10.5 : 9, camera.k);
          const dot = statusDot(node.status);

          return (
            <g
              key={node.id}
              transform={`translate(${node.x},${node.y})`}
              opacity={op}
              style={{ cursor: "pointer" }}
              onPointerDown={ev => handleNodePointerDown(ev, node)}
              onPointerEnter={() => onHover(node.id)}
              onPointerLeave={() => onHover(null)}
              onClick={ev => { ev.stopPropagation(); onSelect(selectedId === node.id ? null : node.id); }}
            >
              {/* Halo for selected */}
              {isSelected && (
                <circle r={r + 6 * labelScale} fill="none" stroke={color} strokeWidth={labelScale} opacity={0.5} />
              )}
              {/* Outer circle — background fill, category stroke */}
              <circle
                r={r}
                fill="var(--bg)"
                stroke={color}
                strokeWidth={node.kind === "self" || node.kind === "team" ? 1.8 * labelScale : 1.3 * labelScale}
              />
              {/* Inner fill — category color at 0.24 opacity */}
              <circle
                r={Math.max(1.5, r - 4)}
                fill={color}
                opacity={0.24}
              />
              {/* Status dot for leaf nodes */}
              {dot && (
                <circle
                  cx={r - 2}
                  cy={-(r - 2)}
                  r={2.5 * labelScale}
                  fill={dot}
                />
              )}
              {/* Label */}
              {showLabel && (
                <text
                  x={r + 6 * labelScale}
                  y={3 * labelScale}
                  fontSize={fs}
                  fill="var(--text)"
                  fontFamily="var(--font-mono, monospace)"
                  style={{ userSelect: "none", pointerEvents: "none" }}
                >
                  {trimLabel(node.label, node.ring === 4 ? 14 : 20)}
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
