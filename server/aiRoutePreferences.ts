/**
 * Persisted per-task routing preferences.
 *
 * The registry in `aiProviders.ts` ships sensible defaults, but the operator may
 * legitimately disagree: they might have a paid Groq tier, or want to keep the
 * Manus balance untouched, or find one model consistently better on their own
 * leads. Preferences are therefore stored in `app_settings` under a single JSON
 * key and layered over the defaults at call time.
 *
 * Two design choices worth stating:
 *  - Overrides are *validated against the registry* on read. A stale preference
 *    naming a model that no longer exists is dropped rather than allowed to
 *    poison the chain with an "unknown model" attempt on every request.
 *  - The resolved chain always keeps the remaining default routes appended
 *    behind the operator's picks. A preference expresses priority, not
 *    exclusivity, so choosing a free model never removes the safety net that
 *    kept the pipeline running when that free quota runs out.
 */

import { getSetting, setSetting } from "./db";
import {
  DEFAULT_ROUTES,
  PROVIDERS,
  getModel,
  type AiTask,
  type Route,
} from "./aiProviders";

export const AI_ROUTE_SETTING_KEY = "ai_route_preferences";

export const AI_TASKS: AiTask[] = ["research", "extraction", "scoring", "outreach"];

/** Operator-chosen priority routes per task. Absent task = use defaults. */
export type RoutePreferences = Partial<Record<AiTask, Route[]>>;

const isKnownRoute = (route: Route): boolean =>
  Boolean(getModel(route.provider, route.model));

const dedupe = (routes: Route[]): Route[] => {
  const seen = new Set<string>();
  const out: Route[] = [];
  for (const r of routes) {
    const key = `${r.provider}:${r.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
};

/** Parse and sanitise the stored JSON blob. Never throws on bad data. */
export const parseRoutePreferences = (raw: string | null | undefined): RoutePreferences => {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object") return {};

  const result: RoutePreferences = {};
  for (const task of AI_TASKS) {
    const value = (parsed as Record<string, unknown>)[task];
    if (!Array.isArray(value)) continue;
    const routes = value
      .filter((r): r is Route =>
        Boolean(r) &&
        typeof r === "object" &&
        typeof (r as Route).provider === "string" &&
        typeof (r as Route).model === "string"
      )
      .filter(isKnownRoute);
    if (routes.length > 0) result[task] = dedupe(routes);
  }
  return result;
};

/**
 * Merge one task's preference with its defaults: operator picks first, then the
 * defaults they did not mention, so failover depth is preserved.
 */
export const mergeWithDefaults = (task: AiTask, preferred: Route[] | undefined): Route[] =>
  dedupe([...(preferred ?? []), ...DEFAULT_ROUTES[task]]);

export const resolvePreferredRoutes = (
  prefs: RoutePreferences
): Record<AiTask, Route[]> => {
  const out = {} as Record<AiTask, Route[]>;
  for (const task of AI_TASKS) out[task] = mergeWithDefaults(task, prefs[task]);
  return out;
};

/* ---------- persistence ---------- */

export async function loadRoutePreferences(): Promise<RoutePreferences> {
  try {
    const row = await getSetting(AI_ROUTE_SETTING_KEY);
    return parseRoutePreferences(row?.settingValue ?? null);
  } catch {
    // A settings-table read failure must not take the AI pipeline down; the
    // registry defaults are a complete, working configuration on their own.
    return {};
  }
}

export async function saveRoutePreferences(prefs: RoutePreferences): Promise<RoutePreferences> {
  const clean: RoutePreferences = {};
  for (const task of AI_TASKS) {
    const routes = (prefs[task] ?? []).filter(isKnownRoute);
    if (routes.length > 0) clean[task] = dedupe(routes);
  }
  await setSetting(AI_ROUTE_SETTING_KEY, JSON.stringify(clean));
  invalidateRouteCache();
  return clean;
}

/**
 * Short-lived cache.
 *
 * Bulk research walks hundreds of leads and every pass resolves a chain, so an
 * uncached read would add a database round trip to each one. Five seconds is
 * long enough to absorb a burst and short enough that a settings change takes
 * effect while the operator is still looking at the page; saving also busts it
 * explicitly, so the delay only ever applies to writes from another process.
 */
const CACHE_TTL_MS = 5_000;
let cache: { at: number; value: RoutePreferences } | null = null;

export const invalidateRouteCache = (): void => {
  cache = null;
};

export async function currentRoutes(task: AiTask): Promise<Route[]> {
  if (!cache || Date.now() - cache.at > CACHE_TTL_MS) {
    cache = { at: Date.now(), value: await loadRoutePreferences() };
  }
  return mergeWithDefaults(task, cache.value[task]);
}

/** Every selectable route, for populating the settings UI dropdowns. */
export const selectableRoutes = (): { route: Route; label: string }[] =>
  PROVIDERS.flatMap(p =>
    p.models.map(m => ({
      route: { provider: p.id, model: m.id },
      label: `${p.label} — ${m.label}`,
    }))
  );
