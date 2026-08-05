import React, { createContext, useContext, useEffect, useState } from "react";

/**
 * Theme contract for the Operator-Grade Terminal Brutalism design language.
 *
 * Themes are driven by `data-theme` on <html>, not by a boolean dark class.
 * The list below MUST stay in sync with the theme blocks in
 * `client/src/index.css` and with the pre-paint script in `client/index.html`
 * — `designSystem.test.ts` asserts all three agree.
 *
 * `dark` and `light` are accepted as aliases so any pre-existing caller (and
 * any value already sitting in a user's localStorage) keeps working.
 */
export const THEMES = ["mono", "mono-light", "dark", "light", "midnight", "ember"] as const;
export type Theme = (typeof THEMES)[number];

export const DEFAULT_THEME: Theme = "mono";

/** Human-readable labels for the theme switcher UI. */
export const THEME_LABELS: Record<Theme, string> = {
  mono:         "Monolith",
  "mono-light": "Daylight",
  dark:         "Terminal",
  light:        "Clay",
  midnight:     "Midnight",
  ember:        "Ember",
};

/** Whether a theme uses a light colour-scheme (affects .dark class on <html>). */
export const THEME_IS_LIGHT: Record<Theme, boolean> = {
  mono:         false,
  "mono-light": true,
  dark:         false,
  light:        true,
  midnight:     false,
  ember:        false,
};

type ThemeInput = Theme | string;

function normalizeTheme(value: string | null | undefined): Theme | null {
  if (!value) return null;
  return (THEMES as readonly string[]).includes(value) ? (value as Theme) : null;
}

/**
 * `?theme=light` forces a theme for the current load without writing to the
 * stored preference. The pre-paint script in `index.html` reads the same
 * parameter; this function is what stops React from overwriting that choice a
 * moment later during hydration. Its practical purpose is to make the light
 * theme — the proof that no component names a colour directly — inspectable on
 * any screen by URL alone.
 */
function themeFromQuery(): Theme | null {
  if (typeof window === "undefined") return null;
  try {
    return normalizeTheme(new URLSearchParams(window.location.search).get("theme"));
  } catch {
    return null;
  }
}

interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Cycles through THEMES in order. Kept for existing toggle call sites. */
  toggleTheme?: () => void;
  switchable: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: ThemeInput;
  switchable?: boolean;
}

/**
 * Applies the theme to <html>. The legacy `.dark` class is kept in sync
 * because the 68 shadcn components under `components/ui` and every `dark:`
 * Tailwind variant in the app key off it. Dropping the class would silently
 * un-style template components.
 */
function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.classList.toggle("dark", !THEME_IS_LIGHT[theme]);
}

export function ThemeProvider({
  children,
  defaultTheme = DEFAULT_THEME,
  switchable = true,
}: ThemeProviderProps) {
  const fallback = normalizeTheme(defaultTheme) ?? DEFAULT_THEME;

  // Resolved once per mount: a forced theme must not be re-read on every
  // render, and must not be written back to storage.
  const [forced] = useState<Theme | null>(() => themeFromQuery());

  const [theme, setThemeState] = useState<Theme>(() => {
    if (forced) return forced;
    if (!switchable) return fallback;
    try {
      // The pre-paint script in index.html has already applied this value, so
      // reading it here keeps React's state consistent with the live DOM.
      return normalizeTheme(localStorage.getItem("theme")) ?? fallback;
    } catch {
      return fallback;
    }
  });

  useEffect(() => {
    applyTheme(theme);
    if (!switchable) return;
    // A theme forced by URL is a temporary inspection aid, so it deliberately
    // does not overwrite whatever the user actually chose.
    if (forced) return;
    try {
      localStorage.setItem("theme", theme);
    } catch {
      // Storage can be unavailable (private mode); the theme still applies for
      // this session, it just will not persist.
    }
  }, [theme, switchable, forced]);

  const setTheme = (next: Theme) => {
    setThemeState(normalizeTheme(next) ?? fallback);
  };

  const toggleTheme = switchable
    ? () => {
        setThemeState(prev => {
          const i = THEMES.indexOf(prev);
          return THEMES[(i + 1) % THEMES.length];
        });
      }
    : undefined;

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme, switchable }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
