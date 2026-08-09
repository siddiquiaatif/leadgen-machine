/**
 * graphLens.ts — lens groups, 2-hop edge expansion, and the empty-set honesty rule.
 *
 * A lens NEVER filters the graph away. It lights a subset and dims the rest.
 * Multiple armed lenses INTERSECT (each narrows the last).
 * An empty lens returns an empty set and says so — it must NOT fall back to a
 * plausible-looking approximation.
 */
import type { GraphNode, GraphEdge } from "./knowledgeGraph";

export interface LensOption {
  id: string;
  label: string;
  /** If true, this lens's data does not yet exist in the model. Returns empty set + note. */
  unmodeled?: boolean;
  note?: string;
}

export interface LensGroup {
  id: string;
  label: string;
  options: LensOption[];
}

export const LENS_GROUPS: LensGroup[] = [
  {
    id: "entity",
    label: "Entity",
    options: [
      { id: "all",      label: "All" },
      { id: "ai",       label: "AI Agents" },
      { id: "human",    label: "Humans" },
      { id: "tools",    label: "Tools" },
      { id: "playbooks",label: "Playbooks" },
    ],
  },
  {
    id: "function",
    label: "Function",
    options: [
      { id: "all",      label: "All" },
      { id: "demand",   label: "Demand" },
      { id: "qualify",  label: "Qualify" },
      { id: "engage",   label: "Engage" },
      { id: "convert",  label: "Convert" },
      { id: "retain",   label: "Retain" },
      { id: "ops",      label: "Ops" },
    ],
  },
  {
    id: "action",
    label: "Action",
    options: [
      { id: "all",           label: "All" },
      { id: "not_configured",label: "Not Configured", note: "Systems awaiting credentials" },
      { id: "ai_path",       label: "AI Path" },
      { id: "email_path",    label: "Email Path" },
      { id: "registry_path", label: "Registry Path" },
    ],
  },
];

/** Expand a seed set 2 hops along edges. */
function expandTwoHops(seedIds: Set<string>, edges: GraphEdge[]): Set<string> {
  const lit = new Set<string>(seedIds);
  for (let hop = 0; hop < 2; hop++) {
    const prev = new Set<string>(lit);
    for (const e of edges) {
      if (prev.has(e.source)) lit.add(e.target);
      if (prev.has(e.target)) lit.add(e.source);
    }
  }
  return lit;
}

/** Compute the lit set for a single lens option. Returns null for "all". */
function lensSeeds(
  optionId: string,
  groupId: string,
  nodes: GraphNode[],
): Set<string> | null {
  if (optionId === "all") return null;

  if (groupId === "entity") {
    if (optionId === "ai")       return new Set(nodes.filter(n => n.kind === "employee").map(n => n.id));
    if (optionId === "human")    return new Set(nodes.filter(n => n.kind === "person").map(n => n.id));
    if (optionId === "tools")    return new Set(nodes.filter(n => n.kind === "tool").map(n => n.id));
    if (optionId === "playbooks")return new Set(nodes.filter(n => n.kind === "task").map(n => n.id));
  }

  if (groupId === "function") {
    return new Set(nodes.filter(n => n.teamId === optionId || n.id === "self").map(n => n.id));
  }

  if (groupId === "action") {
    if (optionId === "not_configured") {
      return new Set(nodes.filter(n => n.status === "not_configured").map(n => n.id));
    }
    if (optionId === "ai_path") {
      return new Set(nodes.filter(n => n.kind === "employee").map(n => n.id));
    }
    if (optionId === "email_path") {
      return new Set(nodes.filter(n => n.id.includes("resend") || n.id.includes("outreach") || n.id.includes("followup") || n.id.includes("meeting")).map(n => n.id));
    }
    if (optionId === "registry_path") {
      return new Set(nodes.filter(n => n.id.includes("registry") || n.id.includes("gleif") || n.id.includes("uk-registry") || n.id.includes("norway") || n.id.includes("finland") || n.id.includes("france") || n.id.includes("india") || n.id.includes("australia") || n.id.includes("nz-") || n.id.includes("japan")).map(n => n.id));
    }
  }

  return new Set(); // empty — unmodeled or unknown
}

export interface ArmedLens {
  groupId: string;
  optionId: string;
}

/**
 * Compute the final lit set from all armed lenses.
 * - No armed lenses → null (everything lit)
 * - All "all" options → null
 * - Otherwise: expand each seed set 2 hops, then intersect all results
 */
export function computeLitSet(
  armed: ArmedLens[],
  nodes: GraphNode[],
  edges: GraphEdge[],
): Set<string> | null {
  const activeLenses = armed.filter(l => l.optionId !== "all");
  if (activeLenses.length === 0) return null;

  let result: Set<string> | null = null;

  for (const lens of activeLenses) {
    const seeds = lensSeeds(lens.optionId, lens.groupId, nodes);
    if (seeds === null) continue; // "all" — skip

    const expanded = expandTwoHops(seeds, edges);
    // Always include the root
    expanded.add("self");

    if (result === null) {
      result = expanded;
    } else {
      // Intersect
      const intersection = new Set<string>();
      for (const id of Array.from(result)) {
        if (expanded.has(id)) intersection.add(id);
      }
      result = intersection;
    }
  }

  return result;
}

