/**
 * NeuralGraph.tsx — neural / column projection of the Revenue Brain.
 *
 * Five vertical columns (one per ring). Nodes are distributed top-to-bottom
 * within each column, grouped by sector. Edges are cubic bézier curves.
 * Labels are gated: only shown when the node is hovered, selected, or in
 * the lit set AND the column is wide enough.
 *
 * Path tracing: clicking a node highlights all paths from root to that node
 * and all paths from that node to leaves.
 */
import * as React from "react";
import { CATEGORY, trimLabel, type NodeKind } from "@/lib/viz/radialLayout";
import { SECTOR_COLORS, SECTOR_ORDER, type GraphNode, type GraphEdge } from "@/lib/viz/knowledgeGraph";
import "./brain-graph.css";

// ─── Column geometry ───────────────────────────────────────────────────────
const COL_LABELS = ["Operator", "Pillars", "Playbooks", "Workers", "Tools"];
const COL_FRAC = [0.08, 0.22, 0.42, 0.62, 0.82]; // x as fraction of width
const ROW_PADDING_TOP = 56;    // px from top for first node
const ROW_PADDING_BOT = 24;    // px from bottom
const MIN_ROW_GAP = 22;        // minimum px between nodes in a column

function colX(colIdx: number, w: number): number {
  return COL_FRAC[colIdx] * w;
}

interface NeuralNode {
  id: string;
  kind: NodeKind;
  label: string;
  ring: number;
  teamId: string | null;
  color: string;
  x: number;
  y: number;
  status?: string;
  title?: string;
  detail?: string;
}

function buildNeuralLayout(
  nodes: GraphNode[],
  w: number,
  h: number,
): NeuralNode[] {
  const usableH = h - ROW_PADDING_TOP - ROW_PADDING_BOT;
  const result: NeuralNode[] = [];

  for (let ring = 0; ring <= 4; ring++) {
    const col = ring;
    const cx = colX(col, w);
    const ringNodes = nodes.filter(n => n.ring === ring);

    // Sort by sector order, then by label
    const sorted = [...ringNodes].sort((a, b) => {
      const ai = a.teamId ? SECTOR_ORDER.indexOf(a.teamId as typeof SECTOR_ORDER[number]) : -1;
      const bi = b.teamId ? SECTOR_ORDER.indexOf(b.teamId as typeof SECTOR_ORDER[number]) : -1;
      if (ai !== bi) return ai - bi;
      return a.label.localeCompare(b.label);
    });

    const n = sorted.length;
    const step = n > 1 ? Math.max(MIN_ROW_GAP, usableH / (n - 1)) : 0;
    const totalH = n > 1 ? step * (n - 1) : 0;
    const startY = ROW_PADDING_TOP + (usableH - totalH) / 2;

    sorted.forEach((node, i) => {
      const y = n === 1 ? ROW_PADDING_TOP + usableH / 2 : startY + i * step;
      let color = "var(--text-2)";
      if (node.kind === "team" && node.color) color = node.color;
      else if (node.teamId && SECTOR_COLORS[node.teamId as keyof typeof SECTOR_COLORS]) {
        color = SECTOR_COLORS[node.teamId as keyof typeof SECTOR_COLORS];
      }
      result.push({
        id: node.id,
        kind: node.kind,
        label: node.label,
        ring: node.ring,
        teamId: node.teamId,
        color,
        x: cx,
        y,
        status: node.status,
        title: node.title,
        detail: node.detail,
      });
    });
  }

  return result;
}

// ─── Bézier edge path ──────────────────────────────────────────────────────
function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.abs(x2 - x1) * 0.5;
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

// ─── Path tracing ──────────────────────────────────────────────────────────
function traceAncestors(nodeId: string, edges: GraphEdge[]): Set<string> {
  const visited = new Set<string>();
  const queue = [nodeId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const e of edges) {
      if (e.target === cur && !visited.has(e.source)) queue.push(e.source);
    }
  }
  return visited;
}

function traceDescendants(nodeId: string, edges: GraphEdge[]): Set<string> {
  const visited = new Set<string>();
  const queue = [nodeId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const e of edges) {
      if (e.source === cur && !visited.has(e.target)) queue.push(e.target);
    }
  }
  return visited;
}

// ─── Component ────────────────────────────────────────────────────────────
export interface NeuralGraphProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedId: string | null;
  hoveredId: string | null;
  litSet: Set<string> | null;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  width?: number;
  height?: number;
}

export function NeuralGraph({
  nodes,
  edges,
  selectedId,
  hoveredId,
  litSet,
  onSelect,
  onHover,
  width = 880,
  height = 600,
}: NeuralGraphProps) {
  const layout = React.useMemo(
    () => buildNeuralLayout(nodes, width, height),
    [nodes, width, height],
  );

  const nodeMap = React.useMemo(
    () => new Map(layout.map(n => [n.id, n])),
    [layout],
  );

  // Path tracing from selected node
  const tracedSet = React.useMemo(() => {
    if (!selectedId) return null;
    const ancestors = traceAncestors(selectedId, edges);
    const descendants = traceDescendants(selectedId, edges);
    const combined = new Set<string>([...Array.from(ancestors), ...Array.from(descendants)]);
    return combined;
  }, [selectedId, edges]);

  function isLit(id: string): boolean {
    if (tracedSet) return tracedSet.has(id);
    if (hoveredId) {
      if (id === hoveredId) return true;
      for (const e of edges) {
        if ((e.source === hoveredId && e.target === id) ||
            (e.target === hoveredId && e.source === id)) return true;
      }
      return false;
    }
    if (litSet) return litSet.has(id);
    return true;
  }

  function edgeLit(sourceId: string, targetId: string): boolean {
    if (tracedSet) return tracedSet.has(sourceId) && tracedSet.has(targetId);
    if (hoveredId) return (sourceId === hoveredId || targetId === hoveredId);
    if (litSet) return litSet.has(sourceId) && litSet.has(targetId);
    return true;
  }

  function nodeR(kind: NodeKind): number {
    return CATEGORY[kind].neuralR;
  }

  function nodeColor(n: NeuralNode): string {
    return n.color;
  }

  function statusDot(status?: string): string | null {
    if (!status) return null;
    if (status === "ok") return "var(--ok)";
    if (status === "warn") return "var(--warn)";
    if (status === "err") return "var(--err)";
    if (status === "not_configured") return "var(--text-3)";
    return null;
  }

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ display: "block", width: "100%", height: "100%", cursor: "default" }}
      onClick={() => onSelect(null)}
    >
      {/* Column headers */}
      {COL_LABELS.map((label, i) => (
        <text
          key={label}
          x={colX(i, width)}
          y={22}
          textAnchor="middle"
          fontSize={9}
          fill="var(--text-3)"
          fontFamily="var(--font-mono, monospace)"
          letterSpacing="0.1em"
          style={{ textTransform: "uppercase", userSelect: "none" }}
        >
          {label}
        </text>
      ))}

      {/* Vertical column guides */}
      {COL_LABELS.map((_, i) => (
        <line
          key={i}
          x1={colX(i, width)}
          y1={ROW_PADDING_TOP - 12}
          x2={colX(i, width)}
          y2={height - ROW_PADDING_BOT}
          stroke="var(--border)"
          strokeWidth={1}
          opacity={0.18}
          strokeDasharray="3 5"
        />
      ))}

      {/* Edges */}
      <g>
        {edges.map(e => {
          const src = nodeMap.get(e.source);
          const tgt = nodeMap.get(e.target);
          if (!src || !tgt) return null;
          const lit = edgeLit(e.source, e.target);
          const color = src.teamId && SECTOR_COLORS[src.teamId as keyof typeof SECTOR_COLORS]
            ? SECTOR_COLORS[src.teamId as keyof typeof SECTOR_COLORS]
            : "var(--border)";
          return (
            <path
              key={e.id}
              d={bezierPath(src.x, src.y, tgt.x, tgt.y)}
              fill="none"
              stroke={color}
              strokeWidth={lit ? 1.2 : 0.6}
              opacity={lit ? 0.38 : 0.08}
            />
          );
        })}
      </g>

      {/* Nodes */}
      <g>
        {layout.map(node => {
          const lit = isLit(node.id);
          const isSelected = node.id === selectedId;
          const isHovered = node.id === hoveredId;
          const r = nodeR(node.kind);
          const color = nodeColor(node);
          const dot = statusDot(node.status);
          const showLabel = node.ring <= 1 || isSelected || isHovered || lit;
          const maxChars = node.ring >= 3 ? 13 : 18;

          return (
            <g
              key={node.id}
              transform={`translate(${node.x},${node.y})`}
              opacity={lit ? 1 : 0.12}
              style={{ cursor: "pointer" }}
              onPointerEnter={() => onHover(node.id)}
              onPointerLeave={() => onHover(null)}
              onClick={ev => { ev.stopPropagation(); onSelect(isSelected ? null : node.id); }}
            >
              {isSelected && (
                <circle r={r + 5} fill="none" stroke={color} strokeWidth={1} opacity={0.5} />
              )}
              <circle r={r} fill="var(--bg)" stroke={color} strokeWidth={1.2} />
              <circle r={Math.max(1, r - 3)} fill={color} opacity={0.22} />
              {dot && (
                <circle cx={r - 1} cy={-(r - 1)} r={2.5} fill={dot} />
              )}
              {showLabel && (
                <text
                  x={r + 5}
                  y={3.5}
                  fontSize={9}
                  fill="var(--text)"
                  fontFamily="var(--font-mono, monospace)"
                  style={{ userSelect: "none", pointerEvents: "none" }}
                >
                  {trimLabel(node.label, maxChars)}
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
