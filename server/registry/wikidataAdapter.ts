/**
 * wikidataAdapter.ts — Wikidata global company lookup
 *
 * Completely free, no API key required. Uses the Wikidata MediaWiki API:
 *   - wbsearchentities: fast name-based search
 *   - wbgetentities: structured claim data (country, website, HQ, industry,
 *     employees, founding date)
 *
 * Coverage: 100,000+ major companies globally across all jurisdictions.
 * Best for: well-known companies, public companies, large enterprises.
 * Not for: small/private companies, new companies, sole traders.
 *
 * Rate limits: 200 req/s per IP (very generous). No auth required.
 */

import type { RegistryAdapter, RegistryEntity } from "./types";
import { requireProvenance } from "./provenance";

const BASE = "https://www.wikidata.org/w/api.php";
const UA = "LeadLine/1.0 (leadg.manus.space; registry-lookup)";

// ─── Wikidata property IDs ─────────────────────────────────────────────────
const P_COUNTRY       = "P17";   // country
const P_WEBSITE       = "P856";  // official website
const P_HQ            = "P159";  // headquarters location
const P_INDUSTRY      = "P452";  // industry
const P_EMPLOYEES     = "P1128"; // employees
const P_FOUNDED       = "P571";  // inception date
const P_DISSOLVED     = "P576";  // dissolution date
const P_LEGAL_FORM    = "P1454"; // legal form
const P_ISIN          = "P946";  // ISIN (securities identifier)
const P_LEI           = "P1278"; // LEI code
const P_INSTANCE_OF   = "P31";   // instance of

// Q-ids for business entity types (used to filter non-company results)
const BUSINESS_TYPES = new Set([
  "Q4830453",  // business
  "Q783794",   // company
  "Q891723",   // public company
  "Q6881511",  // enterprise
  "Q167037",   // corporation
  "Q2085381",  // publisher
  "Q1616075",  // television production company
  "Q1194970",  // holding company
]);

// ─── API response types ────────────────────────────────────────────────────
interface WdSearchResult {
  id: string;
  label?: string;
  description?: string;
  match?: { type: string; language: string; text: string };
}

interface WdClaim {
  mainsnak: {
    snaktype: string;
    property: string;
    datavalue?: {
      type: string;
      value: unknown;
    };
  };
  rank: string;
}

interface WdEntity {
  id: string;
  labels?: Record<string, { language: string; value: string }>;
  descriptions?: Record<string, { language: string; value: string }>;
  claims?: Record<string, WdClaim[]>;
}

// ─── Claim extractors ──────────────────────────────────────────────────────
function getStringClaim(claims: Record<string, WdClaim[]>, prop: string): string | undefined {
  const list = claims[prop];
  if (!list?.length) return undefined;
  // Prefer preferred rank, fall back to normal
  const preferred = list.find(c => c.rank === "preferred") ?? list[0];
  const dv = preferred.mainsnak.datavalue;
  if (!dv || dv.type !== "string") return undefined;
  return dv.value as string;
}

function getEntityIdClaim(claims: Record<string, WdClaim[]>, prop: string): string | undefined {
  const list = claims[prop];
  if (!list?.length) return undefined;
  const preferred = list.find(c => c.rank === "preferred") ?? list[0];
  const dv = preferred.mainsnak.datavalue;
  if (!dv || dv.type !== "wikibase-entityid") return undefined;
  return (dv.value as { id: string }).id;
}

function getQuantityClaim(claims: Record<string, WdClaim[]>, prop: string): number | undefined {
  const list = claims[prop];
  if (!list?.length) return undefined;
  const preferred = list.find(c => c.rank === "preferred") ?? list[0];
  const dv = preferred.mainsnak.datavalue;
  if (!dv || dv.type !== "quantity") return undefined;
  const amount = (dv.value as { amount: string }).amount;
  return Math.abs(parseInt(amount, 10));
}

function getTimeClaim(claims: Record<string, WdClaim[]>, prop: string): string | undefined {
  const list = claims[prop];
  if (!list?.length) return undefined;
  const preferred = list.find(c => c.rank === "preferred") ?? list[0];
  const dv = preferred.mainsnak.datavalue;
  if (!dv || dv.type !== "time") return undefined;
  const time = (dv.value as { time: string; precision: number }).time;
  const precision = (dv.value as { time: string; precision: number }).precision;
  // precision: 9=year, 10=month, 11=day
  const iso = time.replace(/^\+/, "").replace(/T.*/, "");
  if (precision === 9) return iso.slice(0, 4);
  if (precision === 10) return iso.slice(0, 7);
  return iso.slice(0, 10);
}

function getAllEntityIdClaims(claims: Record<string, WdClaim[]>, prop: string): string[] {
  const list = claims[prop] ?? [];
  return list
    .filter(c => c.mainsnak.datavalue?.type === "wikibase-entityid")
    .map(c => ((c.mainsnak.datavalue!.value) as { id: string }).id);
}

// ─── Label resolution ──────────────────────────────────────────────────────
async function resolveLabels(qids: string[]): Promise<Record<string, string>> {
  if (!qids.length) return {};
  const unique = Array.from(new Set(qids)).slice(0, 50); // API limit
  const params = new URLSearchParams({
    action: "wbgetentities",
    ids: unique.join("|"),
    languages: "en",
    props: "labels",
    format: "json",
    origin: "*",
  });
  const res = await fetch(`${BASE}?${params}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return {};
  const body = (await res.json()) as { entities?: Record<string, WdEntity> };
  const out: Record<string, string> = {};
  for (const [qid, entity] of Object.entries(body.entities ?? {})) {
    const label = entity.labels?.en?.value;
    if (label) out[qid] = label;
  }
  return out;
}

// ─── Entity → RegistryEntity mapper ───────────────────────────────────────
async function mapWdEntity(
  entity: WdEntity,
  query = "",
): Promise<RegistryEntity | undefined> {
  const claims = entity.claims ?? {};
  const legalName = entity.labels?.en?.value;
  const description = entity.descriptions?.en?.value ?? "";
  if (!legalName) return undefined;

  // Collect all Q-ids that need label resolution
  const countryQid   = getEntityIdClaim(claims, P_COUNTRY);
  const hqQid        = getEntityIdClaim(claims, P_HQ);
  const industryQids = getAllEntityIdClaims(claims, P_INDUSTRY);
  const legalFormQid = getEntityIdClaim(claims, P_LEGAL_FORM);
  const instanceQids = getAllEntityIdClaims(claims, P_INSTANCE_OF);

  const toResolve = [countryQid, hqQid, legalFormQid, ...industryQids].filter(Boolean) as string[];
  const labels = await resolveLabels(toResolve);

  const countryLabel   = countryQid   ? (labels[countryQid]   ?? countryQid)   : undefined;
  const hqLabel        = hqQid        ? (labels[hqQid]        ?? hqQid)        : undefined;
  const industryLabels = industryQids.map(q => labels[q] ?? q).filter(Boolean);
  const legalFormLabel = legalFormQid ? (labels[legalFormQid] ?? legalFormQid) : undefined;

  // Determine if dissolved
  const dissolvedDate = getTimeClaim(claims, P_DISSOLVED);
  const status = dissolvedDate ? "dissolved" : "active";

  const website     = getStringClaim(claims, P_WEBSITE);
  const employees   = getQuantityClaim(claims, P_EMPLOYEES);
  const foundedDate = getTimeClaim(claims, P_FOUNDED);
  const isin        = getStringClaim(claims, P_ISIN);
  const lei         = getStringClaim(claims, P_LEI);

  const prov = requireProvenance("WD");

  // Build a synthetic registry number from the Wikidata QID
  const registryNumber = entity.id;

  // Build address from HQ label + country
  const addressParts = [hqLabel, countryLabel].filter(Boolean);
  const registeredAddress = addressParts.length ? addressParts.join(", ") : undefined;

  // Employee band
  let employeeBand: string | undefined;
  if (employees) {
    if (employees < 10) employeeBand = "1–9";
    else if (employees < 50) employeeBand = "10–49";
    else if (employees < 250) employeeBand = "50–249";
    else if (employees < 1000) employeeBand = "250–999";
    else if (employees < 5000) employeeBand = "1,000–4,999";
    else if (employees < 10000) employeeBand = "5,000–9,999";
    else if (employees < 50000) employeeBand = "10,000–49,999";
    else employeeBand = "50,000+";
    employeeBand += ` (${employees.toLocaleString("en-US")} filed on Wikidata)`;
  }

  // Check if this is a business entity (filter out people, places, etc.)
  const isBusinessEntity = instanceQids.some(q => BUSINESS_TYPES.has(q)) ||
    description.toLowerCase().includes("compan") ||
    description.toLowerCase().includes("corporat") ||
    description.toLowerCase().includes("enterprise") ||
    description.toLowerCase().includes("business") ||
    description.toLowerCase().includes("organization") ||
    description.toLowerCase().includes("organisation");

  if (!isBusinessEntity && !query) return undefined;

  return {
    jurisdiction: "WD",
    registryNumber,
    legalName,
    status: status as "active" | "dissolved",
    statusRaw: description || undefined,
    incorporationDate: foundedDate,
    dissolutionDate: dissolvedDate,
    registeredAddress,
    region: hqLabel,
    activityCodes: industryLabels.length ? industryLabels : undefined,
    sizeCategory: legalFormLabel,
    employeeBand,
    vatNumber: isin ? `ISIN: ${isin}` : undefined,
    sourceRegister: prov.register,
    sourceAsOf: new Date().toISOString().slice(0, 10),
    officers: [],
    officerCurrency: "unknown" as const,
    rawPayload: {
      qid: entity.id,
      description,
      website,
      lei,
      countryLabel,
      hqLabel,
      industryLabels,
      legalFormLabel,
    },
  };
}

// ─── Adapter ───────────────────────────────────────────────────────────────
export const wikidataAdapter: RegistryAdapter = {
  jurisdiction: "WD",
  sourceRegister: "Wikidata (Wikimedia Foundation)",

  isAvailable: () => true,
  unavailableReason: () => undefined,

  async search(query, opts) {
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 20);

    // Step 1: search for entity candidates
    const searchParams = new URLSearchParams({
      action: "wbsearchentities",
      search: q,
      language: "en",
      type: "item",
      limit: String(Math.min(limit * 3, 50)), // over-fetch to allow filtering
      format: "json",
      origin: "*",
    });

    const searchRes = await fetch(`${BASE}?${searchParams}`, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(15_000),
    });
    if (!searchRes.ok) throw new Error(`Wikidata search failed: HTTP ${searchRes.status}`);
    const searchBody = (await searchRes.json()) as { search: WdSearchResult[] };
    const candidates = searchBody.search ?? [];
    if (!candidates.length) return [];

    // Step 2: fetch full entity data for all candidates in one batch call
    const ids = candidates.map(c => c.id).join("|");
    const entityParams = new URLSearchParams({
      action: "wbgetentities",
      ids,
      languages: "en",
      props: "labels|descriptions|claims",
      format: "json",
      origin: "*",
    });

    const entityRes = await fetch(`${BASE}?${entityParams}`, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(20_000),
    });
    if (!entityRes.ok) throw new Error(`Wikidata entity fetch failed: HTTP ${entityRes.status}`);
    const entityBody = (await entityRes.json()) as { entities: Record<string, WdEntity> };

    // Step 3: map entities to RegistryEntity, filter non-businesses
    const results: RegistryEntity[] = [];
    for (const candidate of candidates) {
      const entity = entityBody.entities[candidate.id];
      if (!entity) continue;
      try {
        const mapped = await mapWdEntity(entity, q);
        if (mapped) results.push(mapped);
      } catch {
        // Skip malformed entities
      }
      if (results.length >= limit) break;
    }

    return results;
  },
};
