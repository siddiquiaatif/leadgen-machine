/* ------------------------------------------------------------------ *
 * SEC EDGAR Registry Adapter — United States (US)
 *
 * Data source: U.S. Securities and Exchange Commission EDGAR system
 * Coverage:    ~800,000 US public companies (SEC filers)
 * Licence:     Public Domain (U.S. Government Work)
 * API key:     NOT required — completely keyless
 * Rate limit:  10 req/sec per IP (SEC policy); we stay well under this
 *
 * Two-step lookup:
 *   1. Company search: GET https://efts.sec.gov/LATEST/search-index?q="name"&dateRange=custom&...
 *      → returns hits with CIK, company name, SIC, state
 *   2. Detail fetch:   GET https://data.sec.gov/submissions/CIK{padded}.json
 *      → returns full company profile: address, fiscal year, filings index
 *
 * Officers are NOT in the submissions API. They appear in DEF 14A proxy
 * filings (HTML). We surface the most recent DEF 14A accession number as
 * a reference URL rather than parsing the full HTML document.
 *
 * User-Agent header is REQUIRED by SEC policy:
 *   https://www.sec.gov/developer
 * ------------------------------------------------------------------ */

import type { Jurisdiction, RegistryAdapter, RegistryEntity } from "./types";
import { requireProvenance } from "./provenance";

const UA = "LeadLine/1.0 (leadg.manus.space; contact@leadg.manus.space)";
const SEARCH_BASE = "https://efts.sec.gov/LATEST/search-index";
const SUBMISSIONS_BASE = "https://data.sec.gov/submissions";
const COMPANY_SEARCH_BASE = "https://www.sec.gov/cgi-bin/browse-edgar";

/* ------------------------------------------------------------------ */

interface EdgarSearchHit {
  _id: string;
  _source: {
    entity_name: string;
    file_num?: string;
    period_of_report?: string;
    biz_location?: string;
    inc_states?: string;
  };
}

interface EdgarSearchResponse {
  hits: {
    hits: EdgarSearchHit[];
    total: { value: number };
  };
}

interface EdgarSubmissions {
  cik: string;
  name: string;
  sic?: string;
  sicDescription?: string;
  stateOfIncorporation?: string;
  stateOfIncorporationDescription?: string;
  fiscalYearEnd?: string;
  entityType?: string;
  category?: string;
  addresses?: {
    business?: {
      street1?: string;
      street2?: string;
      city?: string;
      stateOrCountry?: string;
      zipCode?: string;
    };
    mailing?: {
      street1?: string;
      street2?: string;
      city?: string;
      stateOrCountry?: string;
      zipCode?: string;
    };
  };
  filings?: {
    recent?: {
      accessionNumber: string[];
      form: string[];
      filingDate: string[];
      primaryDocument: string[];
    };
  };
}

/* ------------------------------------------------------------------ */

function padCik(cik: string | number): string {
  return String(cik).padStart(10, "0");
}

type EdgarAddress = { street1?: string; street2?: string; city?: string; stateOrCountry?: string; zipCode?: string } | undefined;
function buildAddress(addr?: EdgarAddress): string | undefined {
  if (!addr) return undefined;
  const parts = [addr.street1, addr.street2, addr.city, addr.stateOrCountry, addr.zipCode]
    .filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

/** Map EDGAR entity status from category/entityType to our EntityStatus. */
function mapStatus(sub: EdgarSubmissions): RegistryEntity["status"] {
  const cat = (sub.category || "").toLowerCase();
  const et = (sub.entityType || "").toLowerCase();
  if (cat.includes("deregistered") || et.includes("deregistered")) return "dissolved";
  if (cat.includes("inactive") || et.includes("inactive")) return "dormant";
  return "active";
}

/** Search EDGAR company search (Atom feed) for a company name. */
async function searchEdgar(query: string, limit: number): Promise<{ cik: string; name: string }[]> {
  // Use the company-search endpoint which supports name-based search
  const url = new URL(COMPANY_SEARCH_BASE);
  url.searchParams.set("company", query);
  url.searchParams.set("CIK", "");
  url.searchParams.set("type", "");
  url.searchParams.set("dateb", "");
  url.searchParams.set("owner", "include");
  url.searchParams.set("count", String(Math.min(limit, 40)));
  url.searchParams.set("search_text", "");
  url.searchParams.set("action", "getcompany");
  url.searchParams.set("output", "atom");

  const res = await fetch(url.toString(), {
    headers: { "User-Agent": UA, Accept: "application/atom+xml" },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) throw new Error(`EDGAR company search HTTP ${res.status}`);

  const xml = await res.text();

  // Parse CIK and company name from Atom XML entries
  const results: { cik: string; name: string }[] = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null) {
    const entry = match[1];
    const cikMatch = /<company-info>[\s\S]*?<cik>(\d+)<\/cik>/i.exec(entry)
      || /<cik>(\d+)<\/cik>/i.exec(entry);
    const nameMatch = /<company-name>(.*?)<\/company-name>/i.exec(entry)
      || /<title>(.*?)<\/title>/i.exec(entry);
    if (cikMatch && nameMatch) {
      results.push({ cik: cikMatch[1], name: nameMatch[1].trim() });
    }
    if (results.length >= limit) break;
  }
  return results;
}

/** Fetch full company profile from EDGAR submissions API. */
async function fetchSubmissions(cik: string): Promise<EdgarSubmissions | null> {
  const url = `${SUBMISSIONS_BASE}/CIK${padCik(cik)}.json`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  return res.json() as Promise<EdgarSubmissions>;
}

/** Convert an EDGAR submissions record to a RegistryEntity. */
function toEntity(cik: string, sub: EdgarSubmissions): RegistryEntity {
  const prov = requireProvenance("US");
  const bizAddr = sub.addresses?.business;
  const mailAddr = sub.addresses?.mailing;
  const addr = buildAddress(bizAddr) || buildAddress(mailAddr);

  // Find the most recent DEF 14A filing for officer reference
  let proxyFilingUrl: string | undefined;
  const filings = sub.filings?.recent;
  if (filings) {
    const idx = filings.form.findIndex(f => f === "DEF 14A");
    if (idx >= 0) {
      const acc = filings.accessionNumber[idx].replace(/-/g, "");
      const doc = filings.primaryDocument[idx];
      proxyFilingUrl = `https://www.sec.gov/Archives/edgar/data/${cik}/${acc}/${doc}`;
    }
  }

  // Find most recent 10-K for incorporation date approximation
  let incorporationDate: string | undefined;
  if (filings) {
    const idx10k = filings.form.findIndex(f => f === "10-K" || f === "10-K/A");
    if (idx10k >= 0) {
      incorporationDate = filings.filingDate[idx10k];
    }
  }

  const activityCodes = sub.sic ? [sub.sic] : undefined;

  return {
    jurisdiction: "US" as Jurisdiction,
    registryNumber: padCik(cik),
    legalName: sub.name,
    status: mapStatus(sub),
    statusRaw: sub.entityType,
    incorporationDate,
    registeredAddress: addr,
    region: sub.stateOfIncorporationDescription || sub.stateOfIncorporation,
    activityCodes,
    sourceRegister: prov.register,
    sourceAsOf: new Date().toISOString().slice(0, 10),
    officers: [],
    officerCurrency: "none" as RegistryEntity["officerCurrency"],
    rawPayload: {
      cik: padCik(cik),
      sicDescription: sub.sicDescription,
      stateOfIncorporation: sub.stateOfIncorporation,
      fiscalYearEnd: sub.fiscalYearEnd,
      category: sub.category,
      edgarUrl: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=&dateb=&owner=include&count=40`,
      proxyFilingUrl,
      attribution: prov.attribution,
      licence: prov.licence,
      licenceUrl: prov.licenceUrl,
      marketingStatus: prov.marketingStatus,
      marketingBasis: prov.marketingBasis,
    },
  };
}

/* ------------------------------------------------------------------ */

export const secEdgarAdapter: RegistryAdapter = {
  jurisdiction: "US" as Jurisdiction,
  sourceRegister: "SEC EDGAR",

  isAvailable(): boolean {
    // Always available — no API key required
    return true;
  },

  unavailableReason(): string | undefined {
    return undefined;
  },

  async search(query: string, opts?: { region?: string; limit?: number }): Promise<RegistryEntity[]> {
    const limit = opts?.limit ?? 10;
    const hits = await searchEdgar(query.trim(), limit);
    if (hits.length === 0) return [];

    // Fetch full submissions for each hit in parallel (cap at 5 to respect rate limit)
    const topHits = hits.slice(0, Math.min(hits.length, 5));
    const results = await Promise.allSettled(
      topHits.map(h => fetchSubmissions(h.cik))
    );

    const entities: RegistryEntity[] = [];
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (r.status === "fulfilled" && r.value) {
        entities.push(toEntity(topHits[i].cik, r.value));
      } else {
        // Fallback: build a minimal entity from the search hit
        const prov = requireProvenance("US");
        entities.push({
          jurisdiction: "US" as Jurisdiction,
          registryNumber: padCik(topHits[i].cik),
          legalName: topHits[i].name,
          status: "unknown",
          sourceRegister: prov.register,
          officers: [],
          officerCurrency: "none" as RegistryEntity["officerCurrency"],
          rawPayload: { cik: padCik(topHits[i].cik), attribution: prov.attribution },
        });
      }
    }
    return entities;
  },
};
