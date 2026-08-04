/**
 * Motion-contract tests for the additions the Brain screen depends on.
 *
 * These live in a separate file from `designSystem.test.ts` deliberately: that
 * file asserts the pre-existing language and must not be edited. This one
 * asserts only the rules the Brain screen newly relies on, so a failure here
 * points at the Brain work rather than at the design system.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const CSS = readFileSync(join(ROOT, "client", "src", "index.css"), "utf8");

const REDUCED = (() => {
  const idx = CSS.indexOf("@media (prefers-reduced-motion: reduce)");
  if (idx === -1) throw new Error("reduced-motion block missing");
  return CSS.slice(idx);
})();

describe("reduced motion and marching dashes", () => {
  it("resets the dash offset of every marching path", () => {
    // Cutting animation-duration to 0.001ms freezes a marching dash at whatever
    // offset it happened to hold, which renders as a stroke misaligned against
    // its neighbours rather than a still one. Only an explicit reset returns
    // each path to its authored phase.
    const selectors = REDUCED.match(/([^{}]*)\{[^}]*stroke-dashoffset:\s*0\s*!important/);
    expect(selectors, "reduced-motion must reset stroke-dashoffset").toBeTruthy();
    for (const cls of [".live-path", ".edge-active", ".ray"]) {
      expect(selectors![1]).toContain(cls);
    }
  });

  it("keeps every marching class covered by the reset", () => {
    // Guards the case where a new marching class is added later and the reset
    // is forgotten: every class that declares a dasharray plus an infinite
    // linear animation must appear in the reduced-motion reset.
    const marching = [...CSS.matchAll(/\.([a-z-]+)\s*\{[^}]*stroke-dasharray[^}]*animation:[^}]*infinite[^}]*\}/g)].map(
      m => `.${m[1]}`
    );
    expect(marching.length).toBeGreaterThan(0);
    const resetBlock = REDUCED.match(/([^{}]*)\{[^}]*stroke-dashoffset:\s*0\s*!important/)![1];
    for (const cls of marching) expect(resetBlock).toContain(cls);
  });
});

describe("ambient motion the Brain graph relies on", () => {
  it("counter-rotates the middle ring so concentric rings read as a mechanism", () => {
    // Three rings all turning the same way is a spinner. The reverse on r2 is
    // what makes the set read as gearing.
    expect(CSS).toMatch(/\.ring-r2\s*\{[^}]*reverse/);
    expect(CSS).not.toMatch(/\.ring-r1\s*\{[^}]*reverse/);
    expect(CSS).not.toMatch(/\.ring-r3\s*\{[^}]*reverse/);
  });

  it("keeps every ambient loop inside the ambient tier", () => {
    // The 1.2s-5s band is reserved for breathing. An ambient loop landing there
    // reads as sluggish feedback instead of life.
    for (const cls of ["ring-r1", "ring-r2", "ring-r3"]) {
      const dur = Number(CSS.match(new RegExp(`\\.${cls}\\s*\\{[^}]*animation:[^;]*?([\\d.]+)s`))?.[1]);
      expect(dur, `${cls} duration`).toBeGreaterThanOrEqual(5.5);
    }
  });

  it("anchors every rotating and breathing transform at its own centre", () => {
    // Without transform-origin/transform-box an SVG group rotates about the
    // viewBox origin and visibly orbits away from its intended position.
    for (const cls of ["ring-r1", "ring-r2", "ring-r3", "core-pulse", "hub-ring"]) {
      const body = CSS.match(new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
      expect(body, `${cls} must anchor its transform`).toMatch(/transform-origin:\s*center/);
    }
    expect(CSS).toMatch(/\.halo\s*\{[^}]*transform-box:\s*fill-box/);
  });
});
