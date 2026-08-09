/**
 * knowledge-graph.ts — builds the Revenue Brain graph from LeadLine's own
 * architecture. One array of nodes, one array of edges. Neither projection
 * reads this module's source tables directly; both read the built graph.
 *
 * Ring vocabulary (outermost last):
 *   Ring 0  Operator   — the LeadLine app itself (single root)
 *   Ring 1  Pillars    — the 6 pipeline stages (demand→qualify→engage→convert→retain→ops)
 *   Ring 2  Playbooks  — the 7 AI procedures that execute within stages
 *   Ring 3  Workers    — AI providers (Built-in, Groq, OpenRouter, Self-hosted) + human owner
 *   Ring 4  Tools      — external systems (Resend, Google Places, Tavily, registries…)
 *
 * Governing rule: every figure derived at render time from this array.
 * No count may be written by hand.
 */

export type NodeKind = "self" | "team" | "task" | "person" | "employee" | "tool";
export type EdgeKind = "pillar" | "sop" | "does" | "member" | "uses" | "reports";

export interface GraphNode {
  id: string;
  kind: NodeKind;
  label: string;
  ring: number;          // 0–4
  teamId: string | null; // ring-1 sector this belongs to
  color?: string;        // explicit tint, ring-1 only
  title?: string;        // full untrimmed name for detail card
  detail?: string;       // one honest line of context
  status?: "ok" | "warn" | "err" | "not_configured"; // leaf nodes only
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
}

export interface KnowledgeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

// ─── Ring-1 sector order ───────────────────────────────────────────────────
// Declared as a constant and tested. Order follows the lead journey.
// Append unlisted ids rather than throwing, but the test asserts this matches.
export const SECTOR_ORDER = [
  "demand",
  "qualify",
  "engage",
  "convert",
  "retain",
  "ops",
] as const;
export type SectorId = (typeof SECTOR_ORDER)[number];

// Six separable hues — one per sector, independent of theme tokens so they
// stay readable in every skin (monochrome included).
export const SECTOR_COLORS: Record<SectorId, string> = {
  demand:  "#f59e0b", // amber
  qualify: "#06b6d4", // cyan
  engage:  "#8b5cf6", // violet
  convert: "#ef4444", // red
  retain:  "#22c55e", // green
  ops:     "#3b82f6", // blue
};

export const SECTOR_LABELS: Record<SectorId, string> = {
  demand:  "Demand",
  qualify: "Qualify",
  engage:  "Engage",
  convert: "Convert",
  retain:  "Retain",
  ops:     "Ops",
};

// ─── Ring-2 playbooks (procedures) ────────────────────────────────────────
// Each procedure is attached to one or more sectors. When a procedure serves
// multiple sectors it is duplicated per sector (leaf-duplication rule).
interface PlaybookDef {
  slug: string;
  label: string;
  title: string;
  detail: string;
  sectors: SectorId[];
}

const PLAYBOOKS: PlaybookDef[] = [
  {
    slug: "generate-product",
    label: "Product Setup",
    title: "Generate Product Details",
    detail: "Web-grounded AI fills ICP fields from the product name.",
    sectors: ["demand"],
  },
  {
    slug: "discover-leads",
    label: "Lead Discovery",
    title: "Discover Leads",
    detail: "Queries Google Places + web search to find matching companies.",
    sectors: ["demand"],
  },
  {
    slug: "research-score",
    label: "Research & Score",
    title: "Research and Score Lead",
    detail: "Grounds research in web search, extracts facts, scores hot/warm/cold.",
    sectors: ["qualify"],
  },
  {
    slug: "generate-outreach",
    label: "First Outreach",
    title: "Generate Outreach",
    detail: "Writes a personalised cold email from ICP + research notes.",
    sectors: ["engage"],
  },
  {
    slug: "generate-followups",
    label: "Follow-Up Sequence",
    title: "Generate Follow-Ups",
    detail: "Produces a 3-step follow-up sequence (Day 1 / Day 3 / Day 7).",
    sectors: ["convert"],
  },
  {
    slug: "generate-meeting",
    label: "Meeting Request",
    title: "Generate Meeting Request",
    detail: "Drafts a meeting-request email after a positive reply.",
    sectors: ["retain"],
  },
  {
    slug: "reply-suggestion",
    label: "Reply Suggestion",
    title: "Generate Reply Suggestion",
    detail: "Suggests a contextual reply to an inbound message.",
    sectors: ["retain"],
  },
  {
    slug: "registry-lookup",
    label: "Registry Lookup",
    title: "Company Registry Lookup",
    detail: "Resolves company identity via national business registries.",
    sectors: ["qualify"],
  },
  {
    slug: "deliverability",
    label: "Email Probe",
    title: "Email Deliverability Probe",
    detail: "SMTP probe checks mailbox existence before sending.",
    sectors: ["ops"],
  },
  {
    slug: "bulk-import",
    label: "Bulk Import",
    title: "Bulk CSV Import",
    detail: "Parses uploaded CSV files and creates leads in batch.",
    sectors: ["demand"],
  },
];

// ─── Ring-3 workers ────────────────────────────────────────────────────────
interface WorkerDef {
  slug: string;
  kind: "employee" | "person";
  label: string;
  title: string;
  detail: string;
  status: "ok" | "warn" | "err" | "not_configured";
  // Which playbook slugs this worker executes
  playbooks: string[];
}

const WORKERS: WorkerDef[] = [
  {
    slug: "builtin-llm",
    kind: "employee",
    label: "Built-in LLM",
    title: "Manus Built-in LLM",
    detail: "gpt-5-mini via Manus Forge API. First rung of the provider ladder.",
    status: "ok",
    playbooks: ["generate-product", "discover-leads", "research-score", "generate-outreach",
                "generate-followups", "generate-meeting", "reply-suggestion"],
  },
  {
    slug: "groq",
    kind: "employee",
    label: "Groq",
    title: "Groq (llama-3.1-8b-instant)",
    detail: "Second rung. Fast inference, free tier. Falls back from Built-in on quota.",
    status: "ok",
    playbooks: ["generate-product", "discover-leads", "research-score", "generate-outreach",
                "generate-followups", "generate-meeting", "reply-suggestion"],
  },
  {
    slug: "openrouter",
    kind: "employee",
    label: "OpenRouter",
    title: "OpenRouter (fallback)",
    detail: "Third rung. Paid fallback when Groq is unavailable or quota-exhausted.",
    status: "not_configured",
    playbooks: ["generate-product", "discover-leads", "research-score", "generate-outreach",
                "generate-followups", "generate-meeting", "reply-suggestion"],
  },
  {
    slug: "owner",
    kind: "person",
    label: "Owner",
    title: "Account Owner",
    detail: "Human operator — reviews leads, approves outreach, books meetings.",
    status: "ok",
    playbooks: ["generate-outreach", "generate-followups", "generate-meeting", "reply-suggestion"],
  },
];

// ─── Ring-4 tools (external systems) ──────────────────────────────────────
interface ToolDef {
  slug: string;
  label: string;
  title: string;
  detail: string;
  status: "ok" | "warn" | "err" | "not_configured";
  // Which worker slugs use this tool
  workers: string[];
  // Which sector(s) this tool is used in (for duplication)
  sectors: SectorId[];
}

const TOOLS: ToolDef[] = [
  {
    slug: "google-places",
    label: "Google Places",
    title: "Google Places API",
    detail: "Discovers local businesses matching the ICP query.",
    status: "ok",
    workers: ["builtin-llm", "groq", "openrouter"],
    sectors: ["demand"],
  },
  {
    slug: "jina-reader",
    label: "Jina Reader",
    title: "Jina Reader (Free Web Grounding)",
    detail: "Fetches company websites and public profiles for LLM grounding. Free, no API key required.",
    status: "ok",
    workers: ["builtin-llm", "groq", "openrouter"],
    sectors: ["demand", "qualify"],
  },
  {
    slug: "resend",
    label: "Resend",
    title: "Resend Email API",
    detail: "Delivers outreach and follow-up emails via api.resend.com.",
    status: "ok",
    workers: ["owner"],
    sectors: ["engage", "convert"],
  },
  {
    slug: "uk-registry",
    label: "Companies House",
    title: "UK Companies House",
    detail: "Free REST API for UK company registration data.",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "gleif",
    label: "GLEIF",
    title: "GLEIF LEI Registry",
    detail: "Global Legal Entity Identifier — cross-border company identity.",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "norway-brreg",
    label: "Norway Brønnøysund",
    title: "Norway Brønnøysund Register",
    detail: "Norwegian business registry (open, no key required).",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "finland-prh",
    label: "Finland PRH",
    title: "Finland PRH Business Registry",
    detail: "Finnish Patent and Registration Office open API.",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "france-infogreffe",
    label: "France Infogreffe",
    title: "France Infogreffe Registry",
    detail: "French commercial court registry via open data API.",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "india-mca",
    label: "India MCA",
    title: "India MCA / Data.gov.in",
    detail: "Ministry of Corporate Affairs company registry.",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "australia-abr",
    label: "Australia ABR",
    title: "Australia ABR",
    detail: "Australian Business Register — requires ABR GUID.",
    status: "not_configured",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "nz-nzbn",
    label: "New Zealand NZBN",
    title: "New Zealand NZBN",
    detail: "NZ Business Number registry — requires API key.",
    status: "not_configured",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "japan-nta",
    label: "Japan NTA",
    title: "Japan NTA Corporate Registry",
    detail: "National Tax Agency corporate number lookup — requires app ID.",
    status: "not_configured",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "smtp-probe",
    label: "SMTP Probe",
    title: "SMTP Deliverability Probe",
    detail: "Direct SMTP handshake to verify mailbox existence.",
    status: "ok",
    workers: ["owner"],
    sectors: ["ops"],
  },
  {
    slug: "sec-edgar",
    label: "SEC EDGAR",
    title: "SEC EDGAR (US Public Companies)",
    detail: "U.S. SEC EDGAR — ~800,000 US public companies. Completely keyless, public domain.",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
  {
    slug: "wikidata",
    label: "Wikidata",
    title: "Wikidata (Global — 100K+ major companies)",
    detail: "Free, keyless global company lookup via Wikidata MediaWiki API. Best for well-known public and large enterprises worldwide.",
    status: "ok",
    workers: ["builtin-llm"],
    sectors: ["qualify"],
  },
];

// ─── Graph construction ────────────────────────────────────────────────────

export function buildKnowledgeGraph(): KnowledgeGraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  // Ring 0 — operator (single root)
  nodes.push({
    id: "self",
    kind: "self",
    label: "LeadLine",
    ring: 0,
    teamId: null,
    title: "LeadLine OS",
    detail: "AI-powered B2B lead generation machine.",
  });

  // Ring 1 — pillars (pipeline stages in SECTOR_ORDER)
  for (const sectorId of SECTOR_ORDER) {
    const id = `team:${sectorId}`;
    nodes.push({
      id,
      kind: "team",
      label: SECTOR_LABELS[sectorId],
      ring: 1,
      teamId: sectorId,
      color: SECTOR_COLORS[sectorId],
      title: `${SECTOR_LABELS[sectorId]} Pillar`,
      detail: `Pipeline stage: ${sectorId}`,
    });
    edges.push({ id: `self→${id}`, source: "self", target: id, kind: "pillar" });
  }

  // Ring 2 — playbooks (procedures), duplicated per sector
  // First, count how many sectors each playbook serves
  for (const pb of PLAYBOOKS) {
    for (const sectorId of pb.sectors) {
      const nodeId = pb.sectors.length === 1
        ? `task:${pb.slug}`
        : `task:${pb.slug}@${sectorId}`;
      const teamNodeId = `team:${sectorId}`;
      nodes.push({
        id: nodeId,
        kind: "task",
        label: pb.label,
        ring: 2,
        teamId: sectorId,
        title: pb.title,
        detail: pb.detail,
      });
      edges.push({ id: `${teamNodeId}→${nodeId}`, source: teamNodeId, target: nodeId, kind: "sop" });
    }
  }

  // Ring 3 — workers, attached through their playbooks
  // Collect which task nodes each worker executes (per sector)
  for (const worker of WORKERS) {
    // Find all task node ids this worker's playbooks map to
    const taskNodeIds = new Set<string>();
    for (const pbSlug of worker.playbooks) {
      const pb = PLAYBOOKS.find(p => p.slug === pbSlug);
      if (!pb) continue;
      for (const sectorId of pb.sectors) {
        const taskId = pb.sectors.length === 1
          ? `task:${pb.slug}`
          : `task:${pb.slug}@${sectorId}`;
        taskNodeIds.add(taskId);
      }
    }

    // Determine which sectors this worker touches (for duplication)
    const workerSectors = new Set<string>();
    for (const taskId of Array.from(taskNodeIds)) {
      const taskNode = nodes.find(n => n.id === taskId);
      if (taskNode?.teamId) workerSectors.add(taskNode.teamId);
    }

    const sectorList = Array.from(workerSectors) as SectorId[];

    for (const sectorId of sectorList) {
      const workerNodeId = sectorList.length === 1
        ? `${worker.kind === "person" ? "person" : "emp"}:${worker.slug}`
        : `${worker.kind === "person" ? "person" : "emp"}:${worker.slug}@${sectorId}`;

      // Only create node once per unique id
      if (!nodes.find(n => n.id === workerNodeId)) {
        nodes.push({
          id: workerNodeId,
          kind: worker.kind,
          label: worker.label,
          ring: 3,
          teamId: sectorId,
          title: worker.title,
          detail: worker.detail,
          status: worker.status,
        });
      }

      // Connect to task nodes in this sector
      for (const taskId of Array.from(taskNodeIds)) {
        const taskNode = nodes.find(n => n.id === taskId);
        if (taskNode?.teamId === sectorId) {
          const edgeId = `${taskId}→${workerNodeId}`;
          if (!edges.find(e => e.id === edgeId)) {
            edges.push({ id: edgeId, source: taskId, target: workerNodeId, kind: "does" });
          }
        }
      }
    }
  }

  // Ring 4 — tools, duplicated per sector
  for (const tool of TOOLS) {
    for (const sectorId of tool.sectors) {
      const toolNodeId = tool.sectors.length === 1
        ? `tool:${tool.slug}`
        : `tool:${tool.slug}@${sectorId}`;

      if (!nodes.find(n => n.id === toolNodeId)) {
        nodes.push({
          id: toolNodeId,
          kind: "tool",
          label: tool.label,
          ring: 4,
          teamId: sectorId,
          title: tool.title,
          detail: tool.detail,
          status: tool.status,
        });
      }

      // Connect worker nodes in this sector that use this tool
      for (const workerSlug of tool.workers) {
        const workerDef = WORKERS.find(w => w.slug === workerSlug);
        if (!workerDef) continue;
        const kind = workerDef.kind === "person" ? "person" : "emp";
        // Find the worker node(s) in this sector
        const workerNodes = nodes.filter(n =>
          n.ring === 3 &&
          n.teamId === sectorId &&
          (n.id === `${kind}:${workerSlug}` || n.id === `${kind}:${workerSlug}@${sectorId}`)
        );
        for (const wn of workerNodes) {
          const edgeId = `${wn.id}→${toolNodeId}`;
          if (!edges.find(e => e.id === edgeId)) {
            edges.push({ id: edgeId, source: wn.id, target: toolNodeId, kind: "uses" });
          }
        }
      }
    }
  }

  return { nodes, edges };
}

// ─── Utility helpers ───────────────────────────────────────────────────────

/** Recover the underlying entity slug from a potentially-duplicated node id. */
export function slugOf(nodeId: string): string {
  return nodeId.replace(/^(tool|task|emp|person|team):/, "").split("@")[0];
}

/** Count distinct tools (by slug, not by node id). */
export function distinctToolCount(nodes: GraphNode[]): number {
  const toolNodes = nodes.filter(n => n.kind === "tool");
  return new Set(toolNodes.map(n => slugOf(n.id))).size;
}

/** Trim a label to fit a pixel budget. Derive slice from max, not a hardcoded constant. */
export function trimLabel(label: string, max = 20): string {
  if (label.length <= max) return label;
  return `${label.slice(0, Math.max(1, max - 2)).trimEnd()}\u2026`;
}
