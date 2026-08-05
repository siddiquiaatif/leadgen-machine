/**
 * Design-system contract tests.
 *
 * These assert the RULES of the Operator-Grade Terminal Brutalism language,
 * not the appearance of any screen. They exist because every rule here is one
 * I can otherwise violate silently by reflex: scoping --ease inside a theme,
 * adding a hover lift, letting a theme drop a token the other defines, or
 * using a stroke-dashoffset that does not match its dash pattern.
 *
 * They read the real CSS and HTML from disk rather than a fixture, so they
 * cannot drift away from what ships.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const CSS = readFileSync(join(ROOT, "client", "src", "index.css"), "utf8");
const HTML = readFileSync(join(ROOT, "client", "index.html"), "utf8");
const THEME_CTX = readFileSync(join(ROOT, "client", "src", "contexts", "ThemeContext.tsx"), "utf8");

/** Extracts the body of a top-level CSS block by its exact selector line. */
function blockFor(selector: string): string {
  const idx = CSS.indexOf(selector);
  if (idx === -1) throw new Error(`selector not found: ${selector}`);
  const open = CSS.indexOf("{", idx);
  let depth = 0;
  for (let i = open; i < CSS.length; i++) {
    if (CSS[i] === "{") depth++;
    else if (CSS[i] === "}") {
      depth--;
      if (depth === 0) return CSS.slice(open + 1, i);
    }
  }
  throw new Error(`unterminated block: ${selector}`);
}

/** All `--token:` names declared in a block. */
function tokensIn(body: string): Set<string> {
  return new Set([...body.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(m => m[1]));
}

describe("token contract", () => {
  const mono = tokensIn(blockFor(':root[data-theme="mono"]'));
  const light = tokensIn(blockFor(':root[data-theme="light"]'));

  it("defines both themes", () => {
    expect(mono.size).toBeGreaterThan(20);
    expect(light.size).toBeGreaterThan(20);
  });

  it("light theme answers every token the mono theme defines", () => {
    // A token present in one theme and missing in the other is the classic
    // way a re-skin breaks: the second theme inherits a value that was tuned
    // for the first and looks subtly wrong with no error anywhere.
    const missing = [...mono].filter(t => !light.has(t));
    expect(missing).toEqual([]);
  });

  it("mono theme answers every token the light theme defines", () => {
    const missing = [...light].filter(t => !mono.has(t));
    expect(missing).toEqual([]);
  });

  it("defines the full 7-step categorical ramp in both themes", () => {
    for (let i = 0; i <= 6; i++) {
      expect(mono.has(`--ramp-${i}`)).toBe(true);
      expect(light.has(`--ramp-${i}`)).toBe(true);
    }
  });

  it("keeps the mono theme achromatic apart from the three status hues", () => {
    // The monolith's discipline: greys plus ok/warn/err. If a fourth hue
    // creeps in, the "accent IS white" premise is broken.
    const body = blockFor(':root[data-theme="mono"]');
    // Resolve one level of var() indirection first: --ramp-4 is declared as
    // var(--ok), so a naive hex-only scan would miss that the ramp reaches
    // into a status hue.
    const declared = new Map(
      [...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()])
    );
    const resolve = (v: string, depth = 0): string => {
      const ref = v.match(/^var\((--[a-z0-9-]+)\)$/);
      if (!ref || depth > 4) return v;
      return resolve(declared.get(ref[1]) ?? "", depth + 1);
    };
    const chromatic = [...declared].filter(([, raw]) => {
      const hex = resolve(raw).match(/^#[0-9a-f]{6}$/i)?.[0];
      if (!hex) return false;
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      return Math.max(r, g, b) - Math.min(r, g, b) > 12;
    });
    const names = chromatic.map(([name]) => name).sort();
    // --ramp-4 is deliberately var(--ok): the categorical ramp borrows the one
    // status hue rather than introducing a new colour.
    // --funnel-hot, --funnel-s4, --funnel-warm, --kg-tool also borrow status
    // hues via var() — they are not new chromatic values.
    const allowedBorrows = new Set([
      "--err", "--ok", "--ramp-4", "--warn",
      "--funnel-hot", "--funnel-s4", "--funnel-warm", "--kg-tool",
    ]);
    const unexpected = names.filter(n => !allowedBorrows.has(n));
    expect(unexpected).toEqual([]);
  });

  it("bridges every shadcn semantic name to a role token", () => {
    // The 68 template components under components/ui reference these. If one
    // is left unbridged it silently resolves to the old palette.
    const bridge = blockFor(":root,\n:root[data-theme=\"mono\"],\n:root[data-theme=\"mono-light\"],\n:root[data-theme=\"dark\"],");
    for (const name of [
      "--background",
      "--foreground",
      "--card",
      "--popover",
      "--primary",
      "--secondary",
      "--muted",
      "--accent",
      "--destructive",
      "--border",
      "--input",
      "--ring",
      "--sidebar",
    ]) {
      expect(bridge).toMatch(new RegExp(`${name}:\\s*var\\(--`));
    }
  });
});

describe("motion contract", () => {
  it("declares --ease on bare :root, not inside a theme block", () => {
    // Scoping the easing curve to one theme kills animation everywhere else,
    // and does it without any error being raised.
    const bare = blockFor(":root {");
    expect(bare).toMatch(/--ease:\s*cubic-bezier/);
    expect(blockFor(':root[data-theme="light"]')).not.toMatch(/--ease:/);
  });

  it("never lifts or scales an element on hover", () => {
    // The most-likely-violated rule in the whole language: hover brightens a
    // border, nothing moves.
    const hoverBlocks = [...CSS.matchAll(/:hover\s*\{([^}]*)\}/g)].map(m => m[1]);
    for (const body of hoverBlocks) {
      expect(body).not.toMatch(/transform\s*:\s*(?!none)/);
      expect(body).not.toMatch(/box-shadow\s*:\s*(?!none)/);
    }
  });

  it("restricts steps(1) to the LED and caret indicators", () => {
    const steps = [...CSS.matchAll(/animation:\s*([a-z-]+)[^;]*steps\(1\)/g)].map(m => m[1]).sort();
    expect(steps).toEqual(["caret", "led-blink"]);
  });

  it("closes every marching-dash cycle on the sum of its dash pattern", () => {
    // Arithmetic, not taste: a dashoffset that is not the negative sum of the
    // pattern stutters once per cycle.
    const pairs: Array<[string, string]> = [
      ["march", ".live-path"],
      ["march-fine", ".edge-active"],
      ["march-ray", ".ray"],
    ];
    for (const [keyframe, cls] of pairs) {
      const kf = CSS.match(new RegExp(`@keyframes ${keyframe}\\s*\\{([^}]*\\})*?[^}]*\\}`))?.[0] ?? "";
      const offset = Math.abs(Number(kf.match(/stroke-dashoffset:\s*(-?[\d.]+)/)?.[1]));
      const dash = blockFor(cls).match(/stroke-dasharray:\s*([\d.]+)\s+([\d.]+)/);
      expect(dash, `${cls} must declare a dash pattern`).toBeTruthy();
      const sum = Number(dash![1]) + Number(dash![2]);
      expect(offset, `${keyframe} offset must equal ${sum}`).toBeCloseTo(sum, 5);
    }
  });

  it("keeps breathing amplitude within the organic range", () => {
    // Above 1.08 respiration becomes a pulsing alert.
    const scales = [...CSS.matchAll(/transform:\s*scale\((1\.\d+)\)/g)].map(m => Number(m[1]));
    expect(scales.length).toBeGreaterThan(0);
    for (const s of scales) expect(s).toBeLessThanOrEqual(1.08);
  });

  it("desynchronises the drift layers with negative delays", () => {
    // Without these the three layers pulse in unison and read as throbbing.
    expect(blockFor(".layer-b")).toMatch(/-\d+(\.\d+)?s/);
    expect(blockFor(".layer-c")).toMatch(/-\d+(\.\d+)?s/);
  });

  it("honours prefers-reduced-motion and keeps indicators informative", () => {
    const idx = CSS.indexOf("@media (prefers-reduced-motion: reduce)");
    expect(idx).toBeGreaterThan(-1);
    const body = CSS.slice(idx);
    expect(body).toMatch(/animation-duration:\s*0\.001ms\s*!important/);
    // Not merely stopped: a frozen half-expanded halo is a visual artefact,
    // and an LED stuck at 25% opacity reads as a dimmed value.
    expect(body).toMatch(/\.halo\s*\{[^}]*opacity:\s*0\s*!important/);
    expect(body).toMatch(/\.dot\.pulse\s*\{[^}]*opacity:\s*1\s*!important/);
    expect(body).toMatch(/\.sweep\.thinking/);
  });
});

describe("theme bootstrap", () => {
  it("applies the theme before first paint", () => {
    // Without a pre-paint script the app flashes the wrong palette on load.
    expect(HTML).toMatch(/data-theme/);
    expect(HTML.indexOf("setAttribute")).toBeLessThan(HTML.indexOf('id="root"'));
  });

  it("agrees on the theme list across HTML, context, and CSS", () => {
    // Three places must not drift: the pre-paint script, the React context,
    // and the CSS blocks themselves.
    // All 6 themes must be present in the pre-paint script, the React context,
    // and the CSS blocks.
    for (const t of ["mono", "mono-light", "dark", "light", "midnight", "ember"]) {
      expect(HTML).toContain(`"${t}"`);
      expect(THEME_CTX).toContain(`"${t}"`);
      expect(CSS).toContain(`:root[data-theme="${t}"]`);
    }
  });

  it("tolerates unavailable localStorage", () => {
    // Private mode throws on access; the script must still pick a theme.
    expect(HTML).toMatch(/catch\s*\(e\)/);
  });

  it("keeps the legacy dark class in sync for shadcn's dark: variant", () => {
    expect(HTML).toMatch(/classList\.add\("dark"\)/);
    expect(THEME_CTX).toMatch(/classList\.toggle\("dark"/);
  });

  it("light themes set color-scheme: light in the CSS and pre-paint script", () => {
    // mono-light and light are the two light themes.
    expect(HTML).toMatch(/LIGHT_THEMES/);
    expect(HTML).toContain('"mono-light"');
    expect(CSS).toMatch(/color-scheme:\s*light/);
  });
});

describe("typography and surface rules", () => {
  it("uses one mono family for every role", () => {
    expect(CSS).toMatch(/--font-mono:\s*"JetBrains Mono"/);
    expect(HTML).toMatch(/JetBrains\+Mono/);
  });

  it("squares every corner but keeps genuinely circular affordances round", () => {
    // An avatar forced to a square is unreadable; a circle is not a "rounded
    // corner".
    expect(CSS).toMatch(/border-radius:\s*0\s*!important/);
    expect(CSS).toMatch(/\.rounded-full[\s\S]{0,200}border-radius:\s*9999px\s*!important/);
  });

  it("expresses elevation as a hairline border rather than a shadow", () => {
    const panel = blockFor(".panel-t");
    expect(panel).toMatch(/border:\s*1px solid var\(--border-t\)/);
    // --glow is `none` in the mono theme, so this is a light-theme-only affordance.
    expect(panel).toMatch(/box-shadow:\s*var\(--glow\)/);
    expect(blockFor(':root[data-theme="mono"]')).toMatch(/--glow:\s*none/);
  });
});
