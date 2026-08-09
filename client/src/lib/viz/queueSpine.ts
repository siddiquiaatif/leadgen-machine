/**
 * Queue Spine geometry — one hub per queue kind along a horizontal spine.
 *
 * The rule this module enforces is that `failed`, `skipped` and `pending` are
 * three different fates and are never summed into a single "not done" figure.
 * Skipped work was deliberately excluded, failed work needs attention, and
 * pending work is merely deferred; a single number would hide all three.
 *
 * It also decides, from data rather than from taste, whether the connecting
 * path may animate — an idle system must never look busy.
 */
import { r2 } from "./seed";

export interface QueueHubInput {
  key: string;
  label: string;
  /** Real batch size from the queue constants. */
  batchSize: number;
  /** Real per-lead concurrency. Null for queues that do not fan out. */
  concurrency: number | null;
  /** Total units of work enqueued. Null when this queue has never been used. */
  total: number | null;
  done: number | null;
  failed: number | null;
  skipped: number | null;
  /** Work neither done nor refused — deferred, not lost. */
  pending: number | null;
  /** True only while a drain is actually advancing this queue right now. */
  draining: boolean;
}

export interface QueueHub extends QueueHubInput {
  x: number;
  y: number;
  /** Hub radius, encoding queue depth. */
  radius: number;
  /** Completion share 0..1, or null when there is no denominator. */
  progress: number | null;
  /** Percent complete with one decimal, or null. */
  progressPct: number | null;
  /** True when this queue has never run at all. */
  neverRan: boolean;
  /** Sum of done+failed+skipped+pending, to prove the accounting closes. */
  accounted: number | null;
  /**
   * True when the four fates do not sum to `total`. Surfaced rather than hidden,
   * because a gap means the queue lost track of work.
   */
  unaccounted: number | null;
  index: number;
}

export interface QueueSpineGeometry {
  hubs: QueueHub[];
  /** Path connecting the hubs. */
  path: string;
  width: number;
  height: number;
  /**
   * True only when at least one hub is actively draining. The renderer must gate
   * the marching-dash class on exactly this.
   */
  live: boolean;
  /** True when no queue has ever run. */
  empty: boolean;
}

const MIN_RADIUS = 12;
const MAX_RADIUS = 30;

/**
 * Hub radius from queue depth.
 *
 * Square-root scaled so area, not radius, tracks depth — the eye compares disc
 * areas, so a linear radius would exaggerate large queues fourfold.
 */
export function hubRadius(depth: number | null, max = MAX_RADIUS): number {
  if (depth === null || depth <= 0) return MIN_RADIUS;
  const scaled = MIN_RADIUS + Math.sqrt(depth) * 2.4;
  return r2(Math.min(max, scaled));
}

export function queueSpine(
  input: QueueHubInput[],
  width = 720,
  height = 150,
): QueueSpineGeometry {
  if (input.length === 0) {
    return { hubs: [], path: "", width, height, live: false, empty: true };
  }

  const y = r2(height * 0.42);
  const margin = MAX_RADIUS + 14;
  const usable = Math.max(1, width - margin * 2);
  const step = input.length > 1 ? usable / (input.length - 1) : 0;

  const hubs: QueueHub[] = input.map((h, i) => {
    const total = h.total;
    const done = h.done ?? 0;
    const neverRan = total === null;
    const parts =
      total === null
        ? null
        : (h.done ?? 0) + (h.failed ?? 0) + (h.skipped ?? 0) + (h.pending ?? 0);
    return {
      ...h,
      index: i,
      x: r2(margin + step * i),
      y,
      // Depth is outstanding work, so an emptied queue shrinks back to minimum
      // rather than staying inflated by its history.
      radius: hubRadius(total === null ? null : (h.pending ?? 0) + (total - done)),
      progress: total === null || total === 0 ? null : r2(done / total),
      progressPct: total === null || total === 0 ? null : r2((done / total) * 100),
      neverRan,
      accounted: parts,
      unaccounted: total === null || parts === null ? null : total - parts,
    };
  });

  const path = hubs.map((h, i) => `${i === 0 ? "M" : "L"} ${h.x} ${h.y}`).join(" ");

  return {
    hubs,
    path,
    width,
    height,
    live: hubs.some(h => h.draining),
    empty: hubs.every(h => h.neverRan),
  };
}
