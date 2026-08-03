import {
  seniorityRank,
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
  type RegistryOfficer,
} from "./types";

/* ------------------------------------------------------------------ *
 * United Kingdom — Companies House public REST API
 *
 * Verified live 1 Aug 2026 with a real REST key.
 * Auth: HTTP Basic, key as username, empty password.
 *
 * This is the strongest of the three registers for our purpose, because it is
 * the only one that publishes `resigned_on`. That means a departed director is
 * identifiable rather than silently missing, so we can promise "current
 * director" honestly instead of "director as of some snapshot".
 * ------------------------------------------------------------------ */

const BASE = "https://api.company-information.service.gov.uk";
const SOURCE = "Companies House (United Kingdom)";

/**
 * Companies House search is extremely permissive: a nonsense query still returns
 * 10,000 "results" (verified — "Zzqx Nonexistent Holdings Qqzz 99871" returned
 * AAAC HOLDINGS LIMITED and friends, purely because the word "holdings" matched).
 * Returning those would be indistinguishable from a fabricated match, so we
 * require real overlap between the query and the company name.
 */
const NAME_STOPWORDS = new Set([
  "the", "and", "of", "for", "group", "holding", "holdings", "limited", "ltd",
  "plc", "llp", "uk", "company", "co", "services", "service", "international",
  "global", "trading", "solutions", "consulting", "partners", "properties",
  "property", "estates", "ventures", "capital", "management",
]);

function nameTokens(value: string): string[] {
  return (value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * True when a search hit plausibly IS the company the user asked for.
 * A hit qualifies when every distinctive query token appears in the name, or
 * when the name contains the query as a phrase.
 */
export function isRelevantUkHit(query: string, companyName: string): boolean {
  const qTokens = nameTokens(query);
  const nTokens = new Set(nameTokens(companyName));
  if (!qTokens.length || !nTokens.size) return false;

  const normalizedName = nameTokens(companyName).join(" ");
  if (normalizedName.includes(qTokens.join(" "))) return true;

  const distinctive = qTokens.filter(t => !NAME_STOPWORDS.has(t) && t.length > 1);
  // If the query is nothing but generic words, fall back to requiring all tokens.
  const required = distinctive.length ? distinctive : qTokens;
  return required.every(t => nTokens.has(t));
}

/** Companies House company_status values mapped to our shared vocabulary. */
export function mapUkStatus(raw?: string): { status: EntityStatus; raw?: string } {
  const s = (raw || "").trim();
  if (!s) return { status: "unknown" };
  const l = s.toLowerCase();
  if (l === "active") return { status: "active", raw: s };
  if (l === "dissolved") return { status: "dissolved", raw: s };
  if (l === "liquidation" || l === "insolvency-proceedings" || l === "receivership" || l === "administration")
    return { status: "liquidation", raw: s };
  if (l === "converted-closed" || l === "closed") return { status: "dissolved", raw: s };
  if (l === "dormant") return { status: "dormant", raw: s };
  if (l.includes("removed") || l.includes("voluntary-arrangement")) return { status: "struck_off", raw: s };
  return { status: "unknown", raw: s };
}

interface UkAddress {
  premises?: string;
  address_line_1?: string;
  address_line_2?: string;
  locality?: string;
  region?: string;
  postal_code?: string;
  country?: string;
}

export function formatUkAddress(a?: UkAddress): string | undefined {
  if (!a) return undefined;
  const parts = [a.premises, a.address_line_1, a.address_line_2, a.locality, a.region, a.postal_code, a.country]
    .map(v => (v || "").trim())
    .filter(Boolean);
  // Premises and address_line_1 are frequently duplicated ("Broadwalk House" twice).
  const deduped = parts.filter((p, i) => parts.findIndex(q => q.toLowerCase() === p.toLowerCase()) === i);
  return deduped.length ? deduped.join(", ") : undefined;
}

interface UkOfficerItem {
  name?: string;
  officer_role?: string;
  appointed_on?: string;
  resigned_on?: string;
  nationality?: string;
  occupation?: string;
  person_number?: string;
  date_of_birth?: { month?: number; year?: number };
  identification?: { registration_number?: string; legal_form?: string };
}

interface UkProfile {
  company_name?: string;
  company_number?: string;
  company_status?: string;
  company_status_detail?: string;
  date_of_creation?: string;
  date_of_cessation?: string;
  type?: string;
  jurisdiction?: string;
  sic_codes?: string[];
  registered_office_address?: UkAddress;
  accounts?: {
    last_accounts?: { made_up_to?: string; type?: string };
  };
  confirmation_statement?: { last_made_up_to?: string };
}

interface UkSearchItem {
  company_number?: string;
  title?: string;
  company_status?: string;
  company_type?: string;
  date_of_creation?: string;
  address?: UkAddress;
  address_snippet?: string;
}

/** Officer roles Companies House uses for corporate (non-human) appointments. */
function isCorporateRole(role?: string, item?: UkOfficerItem): boolean {
  const r = (role || "").toLowerCase();
  if (r.includes("corporate")) return true;
  // A registration_number in identification means the officer is a company.
  return !!item?.identification?.registration_number;
}

/** Companies House prints surnames in caps: "MCBAIN, Fiona Catherine". Make it readable. */
export function tidyUkOfficerName(raw?: string): string {
  const s = (raw || "").trim();
  if (!s) return "";
  if (!s.includes(",")) return s;
  const [last, first] = s.split(",", 2).map(p => p.trim());
  const titleCase = (v: string) =>
    v
      .toLowerCase()
      .replace(/\b([a-z])/g, (_m, c: string) => c.toUpperCase())
      // Restore common Gaelic/Irish patterns that plain title-case flattens.
      .replace(/\bMc([a-z])/g, (_m, c: string) => "Mc" + c.toUpperCase())
      .replace(/\bO'([a-z])/g, (_m, c: string) => "O'" + c.toUpperCase());
  return [titleCase(first || ""), titleCase(last || "")].filter(Boolean).join(" ");
}

export function mapUkOfficer(item: UkOfficerItem): RegistryOfficer | undefined {
  const name = tidyUkOfficerName(item.name);
  if (!name) return undefined;
  const role = (item.officer_role || "").replace(/[-_]/g, " ").trim() || undefined;
  return {
    name,
    role,
    officerNumber: item.person_number || undefined,
    appointedOn: item.appointed_on || undefined,
    resignedOn: item.resigned_on || undefined,
    // Companies House publishes resignations, so absence of resigned_on is meaningful.
    isCurrent: !item.resigned_on,
    isCorporate: isCorporateRole(item.officer_role, item),
    birthYear: item.date_of_birth?.year ? String(item.date_of_birth.year) : undefined,
    nationality: (item.nationality || "").trim() || undefined,
  };
}

export function mapUkProfile(
  p: UkProfile,
  officers: UkOfficerItem[],
  asOf?: string,
): RegistryEntity | undefined {
  const number = (p.company_number || "").trim();
  const legalName = (p.company_name || "").trim();
  if (!number || !legalName) return undefined;

  const { status, raw } = mapUkStatus(p.company_status);
  const addr = p.registered_office_address;

  return {
    jurisdiction: "GB",
    registryNumber: number,
    legalName,
    status,
    statusRaw: [raw, (p.company_status_detail || "").trim()].filter(Boolean).join(" — ") || raw,
    incorporationDate: p.date_of_creation || undefined,
    dissolutionDate: p.date_of_cessation || undefined,
    registeredAddress: formatUkAddress(addr),
    postalCode: (addr?.postal_code || "").trim() || undefined,
    region: [addr?.locality, addr?.region].map(v => (v || "").trim()).filter(Boolean).join(", ") || undefined,
    activityCodes: (p.sic_codes || []).length ? (p.sic_codes || []).map(c => `SIC ${c}`) : undefined,
    // Companies House does not publish capital, headcount or revenue in the API;
    // company type is the only size-ish signal, so we label it as what it is.
    sizeCategory: (p.type || "").trim() ? `Company type: ${(p.type || "").trim()}` : undefined,
    sourceRegister: SOURCE,
    /**
     * The register is live, so "as of" is the moment we fetched it. We prefer the
     * last confirmation-statement date when present because that is the date the
     * company last certified its own details were correct.
     */
    sourceAsOf: asOf || new Date().toISOString().slice(0, 10),
    officers: officers.map(mapUkOfficer).filter((o): o is RegistryOfficer => !!o),
    officerCurrency: "resignations_published",
    rawPayload: { profile: p, confirmationStatement: p.confirmation_statement, officerCount: officers.length },
  };
}

function apiKey(): string | undefined {
  return (process.env.COMPANIES_HOUSE_API_KEY || "").trim() || undefined;
}

function authHeader(key: string): string {
  return "Basic " + Buffer.from(`${key}:`).toString("base64");
}

async function chGet<T>(path: string, key: string, timeoutMs = 15_000): Promise<T | undefined> {
  const r = await fetch(`${BASE}${path}`, {
    headers: { Authorization: authHeader(key), accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (r.status === 404) return undefined;
  if (r.status === 401 || r.status === 403) {
    throw new Error(`Companies House rejected the API key (HTTP ${r.status})`);
  }
  if (r.status === 429) {
    throw new Error("Companies House rate limit reached (600 requests / 5 min). Try again shortly.");
  }
  if (!r.ok) throw new Error(`Companies House request failed: HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** Fetch officers, following pagination so a long board does not truncate. */
async function fetchOfficers(number: string, key: string): Promise<UkOfficerItem[]> {
  const collected: UkOfficerItem[] = [];
  const pageSize = 50;
  for (let start = 0; start < 200; start += pageSize) {
    const page = await chGet<{ items?: UkOfficerItem[]; total_results?: number }>(
      `/company/${encodeURIComponent(number)}/officers?items_per_page=${pageSize}&start_index=${start}`,
      key,
    );
    const items = page?.items || [];
    collected.push(...items);
    const total = page?.total_results ?? collected.length;
    if (items.length < pageSize || collected.length >= total) break;
  }
  return collected;
}

export const ukAdapter: RegistryAdapter = {
  jurisdiction: "GB",
  sourceRegister: SOURCE,
  isAvailable: () => !!apiKey(),
  unavailableReason: () =>
    apiKey() ? undefined : "UK lookups need a free Companies House REST API key (COMPANIES_HOUSE_API_KEY).",

  async search(query, opts) {
    const key = apiKey();
    if (!key) return [];
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 5, 1), 20);

    const search = await chGet<{ items?: UkSearchItem[] }>(
      `/search/companies?q=${encodeURIComponent(q)}&items_per_page=${limit}`,
      key,
    );
    const hits = (search?.items || []).filter(i => (i.company_number || "").trim());
    // When the query IS a company number, the register has already resolved it
    // to exactly one company, so filtering those hits by NAME tokens would
    // wrongly discard the right answer. Probed 04 Aug 2026: q=01026167 returns
    // exactly BARCLAYS BANK PLC. Only name queries need the relevance filter.
    const isNumberQuery = /^(?:[0-9]{8}|[A-Z]{2}[0-9]{6})$/.test(q.replace(/\s+/g, "").toUpperCase());
    const relevant = isNumberQuery
      ? hits.filter(i => (i.company_number || "").trim().toUpperCase() === q.replace(/\s+/g, "").toUpperCase())
      : // Drop hits that merely share a generic word with the query.
        hits.filter(i => isRelevantUkHit(q, i.title || ""));
    if (!relevant.length) return [];

    // Officer lists are the expensive part, so only hydrate the top candidates.
    const hydrateCount = Math.min(relevant.length, 5);
    const entities: RegistryEntity[] = [];

    for (const hit of relevant.slice(0, hydrateCount)) {
      const number = (hit.company_number || "").trim();
      try {
        const profile = await chGet<UkProfile>(`/company/${encodeURIComponent(number)}`, key);
        if (!profile) continue;
        const officers = await fetchOfficers(number, key);
        const asOf = profile.confirmation_statement?.last_made_up_to;
        // The register is live, so sourceAsOf stays "today" (set inside mapUkProfile).
        // last_made_up_to is a separate fact — the date the company last certified
        // its own details — so we carry it alongside rather than overwriting.
        const mapped = mapUkProfile(profile, officers);
        if (mapped) {
          if (asOf) mapped.rawPayload = { ...(mapped.rawPayload as object), confirmedOn: asOf };
          entities.push(mapped);
        }
      } catch (e) {
        // A single failing company must not lose the whole result set.
        if (/rejected the API key/.test((e as Error).message)) throw e;
      }
    }

    // Shallow-map any remaining hits so the user still sees them as candidates,
    // clearly without officer data rather than with a wrong officer.
    for (const hit of relevant.slice(hydrateCount)) {
      const { status, raw } = mapUkStatus(hit.company_status);
      entities.push({
        jurisdiction: "GB",
        registryNumber: (hit.company_number || "").trim(),
        legalName: (hit.title || "").trim(),
        status,
        statusRaw: raw,
        incorporationDate: hit.date_of_creation || undefined,
        registeredAddress: hit.address_snippet || formatUkAddress(hit.address),
        postalCode: (hit.address?.postal_code || "").trim() || undefined,
        sourceRegister: SOURCE,
        sourceAsOf: new Date().toISOString().slice(0, 10),
        officers: [],
        officerCurrency: "resignations_published",
        rawPayload: hit,
      });
    }

    return entities;
  },
};

export const ukHelpers = {
  mapUkStatus,
  formatUkAddress,
  tidyUkOfficerName,
  mapUkOfficer,
  isRelevantUkHit,
  seniorityRank,
};
