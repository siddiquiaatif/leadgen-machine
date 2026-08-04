/**
 * Deterministic pseudo-randomness for visual layout.
 *
 * Any jitter, orbit phase or scatter offset in a chart must be STABLE across
 * renders — otherwise a re-render reshuffles the picture and the chart appears
 * to show new data when nothing changed. `Math.random()` is therefore banned
 * in every viz module; seed from a stable string (a lead id, a label) instead.
 */

/** FNV-1a: tiny, fast, good enough spread for layout purposes. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 PRNG. Returns a generator of floats in [0, 1). */
export function seededRandom(seed: string | number): () => number {
  let a = (typeof seed === "string" ? hashString(seed) : seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable value in [min, max] derived from `seed`. */
export function seededRange(seed: string, min: number, max: number): number {
  return min + seededRandom(seed)() * (max - min);
}

/** Rounds to 2dp — the precision every viz module emits. */
export function r2(n: number): number {
  return Math.round(n * 100) / 100;
}
