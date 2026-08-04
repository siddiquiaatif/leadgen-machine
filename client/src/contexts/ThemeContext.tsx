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
export const THEMES = ["mono", "light"] as const;
export type Theme = (typeof THEMES)[number];

export const DEFAULT_THEME: Theme = "mono";

/** Human labels for the theme switcher. */
export const THEME_LABELS: Record<Theme, string> = {
  mono: "Monolith",
  light: "Light",
};

type ThemeInput = Theme | "dark";

function normalizeTheme(value: string | null | undefined): Theme | null {
  if (!value) return null;
  // "dark" was the previous name for what is now the monolith theme.
  if (value === "dark") return "mono";
  return (THEMES as readonly string[]).includes(value) ? (value as Theme) : null;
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
  root.classList.toggle("dark", theme !== "light");
}

export function ThemeProvider({
  children,
  defaultTheme = DEFAULT_THEME,
  switchable = true,
}: ThemeProviderProps) {
  const fallback = normalizeTheme(defaultTheme) ?? DEFAULT_THEME;

  const [theme, setThemeState] = useState<Theme>(() => {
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
    try {
      localStorage.setItem("theme", theme);
    } catch {
      // Storage can be unavailable (private mode); the theme still applies for
      // this session, it just will not persist.
    }
  }, [theme, switchable]);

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
