/**
 * knowledgeGraph.test.ts — contract tests for the Revenue Brain data layer.
 *
 * These tests verify that the static machine graph:
 *  1. Has a root operator node
 *  2. Has exactly 6 pillar nodes (one per pipeline stage)
 *  3. Has at least 5 playbook nodes (one per AI procedure)
 *  4. Has at least 3 worker nodes (AI providers + owner)
 *  5. Has at least 8 tool nodes (registries + email + search)
 *  6. Every edge references existing node IDs
 *  7. Every node has a non-empty label
 *  8. Every node has a ring in [0, 4]
 *  9. Lens groups cover all expected filter dimensions
 * 10. computeLitSet returns all nodes when no lenses are armed
 */
import { describe, it, expect } from "vitest";
import { buildKnowledgeGraph, distinctToolCount } from "./knowledgeGraph";
import { LENS_GROUPS, computeLitSet } from "./graphLens";

const graph = buildKnowledgeGraph();

describe("knowledgeGraph — structural contracts", () => {
  it("has exactly one root operator node at ring 0", () => {
    const roots = graph.nodes.filter(n => n.ring === 0);
    expect(roots).toHaveLength(1);
    // The root node uses kind "self" (the Operator/self node)
    expect(roots[0].kind).toBe("self");
  });

  it("has exactly 6 pillar nodes at ring 1", () => {
    const pillars = graph.nodes.filter(n => n.ring === 1);
    expect(pillars).toHaveLength(6);
    pillars.forEach(p => expect(p.kind).toBe("team"));
  });

  it("has at least 5 playbook nodes at ring 2", () => {
    const playbooks = graph.nodes.filter(n => n.ring === 2);
    expect(playbooks.length).toBeGreaterThanOrEqual(5);
    // Ring 2 nodes are AI procedures — they use kind "task" in the graph
    playbooks.forEach(p => expect(["task", "playbook"]).toContain(p.kind));
  });

  it("has at least 3 worker nodes at ring 3", () => {
    const workers = graph.nodes.filter(n => n.ring === 3);
    expect(workers.length).toBeGreaterThanOrEqual(3);
  });

  it("has at least 8 tool nodes at ring 4", () => {
    const tools = graph.nodes.filter(n => n.ring === 4);
    expect(tools.length).toBeGreaterThanOrEqual(8);
    tools.forEach(t => expect(t.kind).toBe("tool"));
  });

  it("every edge references existing node IDs", () => {
    const ids = new Set(graph.nodes.map(n => n.id));
    for (const edge of graph.edges) {
      expect(ids.has(edge.source), `edge source ${edge.source} not found`).toBe(true);
      expect(ids.has(edge.target), `edge target ${edge.target} not found`).toBe(true);
    }
  });

  it("every node has a non-empty label", () => {
    for (const node of graph.nodes) {
      expect(node.label.trim().length).toBeGreaterThan(0);
    }
  });

  it("every node has a ring in [0, 4]", () => {
    for (const node of graph.nodes) {
      expect(node.ring).toBeGreaterThanOrEqual(0);
      expect(node.ring).toBeLessThanOrEqual(4);
    }
  });

  it("every edge has a unique id", () => {
    const edgeIds = graph.edges.map(e => e.id);
    const unique = new Set(edgeIds);
    expect(unique.size).toBe(edgeIds.length);
  });

  it("distinctToolCount returns the number of tool nodes", () => {
    const count = distinctToolCount(graph.nodes);
    const toolNodes = graph.nodes.filter(n => n.kind === "tool");
    // distinctToolCount deduplicates by slug (tools shared across pillars count once)
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(toolNodes.length);
  });
});

describe("graphLens — filter contracts", () => {
  it("LENS_GROUPS has at least 2 groups", () => {
    expect(LENS_GROUPS.length).toBeGreaterThanOrEqual(2);
  });

  it("every lens group has at least 2 options (including 'all')", () => {
    for (const group of LENS_GROUPS) {
      expect(group.options.length).toBeGreaterThanOrEqual(2);
      const hasAll = group.options.some(o => o.id === "all");
      expect(hasAll).toBe(true);
    }
  });

  it("computeLitSet returns null (all lit) when no lenses are armed", () => {
    const result = computeLitSet([], graph.nodes, graph.edges);
    expect(result).toBeNull();
  });

  it("computeLitSet returns a non-empty set when a lens is armed", () => {
    const firstGroup = LENS_GROUPS[0];
    const firstNonAll = firstGroup.options.find(o => o.id !== "all");
    if (!firstNonAll) return; // skip if only "all" option
    const result = computeLitSet(
      [{ groupId: firstGroup.id, optionId: firstNonAll.id }],
      graph.nodes,
      graph.edges,
    );
    // Should return a set (not null) with at least 1 node
    expect(result).not.toBeNull();
    expect(result!.size).toBeGreaterThan(0);
  });
});
