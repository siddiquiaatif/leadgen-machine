/**
 * radialLayout.ts — geometry, rest positions, camera, viewBox, and label
 * trimming for the Revenue Brain radial projection.
 *
 * DOM-free so it can be unit-tested. All coordinates rounded to 2dp.
 */
import { r2 } from "./seed";
import type { GraphNode } from "./knowledgeGraph";

// ─── Canvas constants ──────────────────────────────────────────────────────
export const W = 880;
export const H = 600;
export const CX = W / 2;   // 440
export const CY = H / 2;   // 300
export const MARGIN = 78;

// Ring radii as fractions of min(W, H)
const RING_FRAC = [0, 90 / 600, 146 / 600, 198 / 600, 248 / 600] as const;

export function responsiveRingR(w: number, h: number): number[] {
  const base = Math.min(w, h);
  return RING_FRAC.map(f => r2(f * base));
}

// Reference radii at 880×600
export const RING_R = responsiveRingR(W, H);

// ─── Category table ────────────────────────────────────────────────────────
// Consumed by both projections and the legend so they can never disagree.
export type NodeKind = "self" | "team" | "task" | "person" | "employee" | "tool";

export interface CategoryDef {
  token: string;   // CSS var name
  legendLabel: string;
  radialR: number;
  neuralR: number;
  opacity: number;
}

export const CATEGORY: Record<NodeKind, CategoryDef> = {
  self:     { token: "--text",    legendLabel: "Operator",  radialR: 18,  neuralR: 13,  opacity: 1    },
  team:     { token: "sector",   legendLabel: "Pillars",   radialR: 15,  neuralR: 11,  opacity: 1    },
  task:     { token: "--text-2", legendLabel: "Playbooks", radialR: 7,   neuralR: 5,   opacity: 0.94 },
  person:   { token: "--warn",   legendLabel: "Humans",    radialR: 10,  neuralR: 7.5, opacity: 0.98 },
  employee: { token: "--accent", legendLabel: "AI Agents", radialR: 10,  neuralR: 7.5, opacity: 0.98 },
  tool:     { token: "--kg-tool",legendLabel: "Tools",     radialR: 7.5, neuralR: 5,   opacity: 0.94 },
};

// Radial radius grows with degree for non-root/team nodes
export function nodeRadialR(kind: NodeKind, degree: number): number {
  const base = CATEGORY[kind].radialR;
  if (kind === "self" || kind === "team") return base;
  return base + Math.min(3, degree * 0.35);
}

// ─── Rest positions ────────────────────────────────────────────────────────
const START_ANGLE = -Math.PI / 2; // twelve o'clock, clockwise
const SPAN_FRAC = 0.78;           // sector gutter fraction

export interface RestPosition {
  x: number;
  y: number;
  angle: number;
}

export function computeRestPositions(
  nodes: GraphNode[],
  cx: number,
  cy: number,
  ringR: number[],
): Map<string, RestPosition> {
  const positions = new Map<string, RestPosition>();
  const sectors = ["demand", "qualify", "engage", "convert", "retain", "ops"];
  const sectorCount = sectors.length;
  const sectorAngle = (2 * Math.PI) / sectorCount;

  // Ring 0
  const selfNode = nodes.find(n => n.ring === 0);
  if (selfNode) {
    positions.set(selfNode.id, { x: cx, y: cy, angle: 0 });
  }

  // Ring 1 — one per sector, at sector centre angle
  const ring1 = nodes.filter(n => n.ring === 1);
  for (let i = 0; i < ring1.length; i++) {
    const sectorIdx = sectors.indexOf(ring1[i].teamId ?? "");
    const idx = sectorIdx >= 0 ? sectorIdx : i;
    const angle = START_ANGLE + idx * sectorAngle;
    const r = ringR[1];
    positions.set(ring1[i].id, {
      x: r2(cx + r * Math.cos(angle)),
      y: r2(cy + r * Math.sin(angle)),
      angle,
    });
  }

  // Rings 2, 3, 4 — distributed inside their sector
  for (const ring of [2, 3, 4] as const) {
    for (let si = 0; si < sectorCount; si++) {
      const sectorId = sectors[si];
      const sectorCentre = START_ANGLE + si * sectorAngle;
      const sectorNodes = nodes.filter(n => n.ring === ring && n.teamId === sectorId);
      const n = sectorNodes.length;
      if (n === 0) continue;

      const r = ringR[ring];
      const span = sectorAngle * SPAN_FRAC;
      const step = n > 1 ? span / (n - 1) : 0;
      const first = sectorCentre - span / 2;

      for (let j = 0; j < n; j++) {
        const angle = n === 1 ? sectorCentre : first + j * step;
        // Guard NaN: if angle is somehow NaN, use a finite fallback
        const safeAngle = isFinite(angle) ? angle : START_ANGLE + si * 0.3;
        positions.set(sectorNodes[j].id, {
          x: r2(cx + r * Math.cos(safeAngle)),
          y: r2(cy + r * Math.sin(safeAngle)),
          angle: safeAngle,
        });
      }
    }

    // Orphans (null teamId)
    const orphans = nodes.filter(n => n.ring === ring && !n.teamId);
    orphans.forEach((node, i) => {
      const angle = START_ANGLE + i * 0.3;
      const r = ringR[ring];
      positions.set(node.id, {
        x: r2(cx + r * Math.cos(angle)),
        y: r2(cy + r * Math.sin(angle)),
        angle,
      });
    });
  }

  return positions;
}

// ─── Camera ────────────────────────────────────────────────────────────────
export interface Camera {
  x: number;
  y: number;
  k: number; // zoom scale
}

export const HOME_CAMERA: Camera = { x: 0, y: 0, k: 1 };
export const CAM_EASE = 0.075;      // glide toward selection
export const CAM_EASE_HOME = 0.3;   // snap back home

export function stepCamera(current: Camera, target: Camera, ease: number): Camera {
  return {
    x: current.x + (target.x - current.x) * ease,
    y: current.y + (target.y - current.y) * ease,
    k: current.k + (target.k - current.k) * ease,
  };
}

export function cameraSettled(current: Camera, target: Camera): boolean {
  return (
    Math.abs(current.x - target.x) < 0.4 &&
    Math.abs(current.y - target.y) < 0.4 &&
    Math.abs(current.k - target.k) < 0.004
  );
}

export function focusOn(x: number, y: number, cx: number, cy: number): Camera {
  return { x: cx - x, y: cy - y, k: 1.55 };
}

export function focusSector(sectorCentreX: number, sectorCentreY: number, cx: number, cy: number): Camera {
  return { x: cx - sectorCentreX, y: cy - sectorCentreY, k: 1.32 };
}

// ─── ViewBox ───────────────────────────────────────────────────────────────
// Square viewBox sized to the content's own extent. See spec §3.
export function computeViewBox(cam: Camera, ringR: number[], cx: number, cy: number): string {
  const extent = (ringR[4] + 44) * 2; // +44 label gutter
  const vw = extent / cam.k;
  const vh = vw; // always square
  const x = cx + cam.x - vw / 2;
  const y = cy + cam.y - vh / 2;
  return `${r2(x)} ${r2(y)} ${r2(vw)} ${r2(vh)}`;
}

// ─── Label helpers ─────────────────────────────────────────────────────────
export function fixedLabel(px: number, k: number): number {
  return px / Math.max(0.0001, k);
}

export function trimLabel(label: string, max = 20): string {
  if (label.length <= max) return label;
  return `${label.slice(0, Math.max(1, max - 2)).trimEnd()}\u2026`;
}

// ─── Edge colour by kind ───────────────────────────────────────────────────
export type EdgeKind = "pillar" | "sop" | "does" | "member" | "uses" | "reports";

export const EDGE_TOKEN: Record<EdgeKind, string> = {
  pillar:  "--text",
  sop:     "--text-2",
  does:    "--accent",
  member:  "--text-2",
  uses:    "--brain-2",
  reports: "--accent",
};

export const EDGE_STROKE: Record<EdgeKind, number> = {
  pillar:  1.4,
  sop:     1,
  does:    1,
  member:  1,
  uses:    1,
  reports: 1,
};

