import {
  normalizeCompanyName,
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
} from "./types";

/* ------------------------------------------------------------------ *
 * India — MCA Company Master Data, served through data.gov.in
 *
 * Why this channel: mca.gov.in rejects every server-side request with HTTP 403
 * (WAF/bot protection), the old V2 public master-data URL no longer resolves,
 * and the V3 "Master Data Services" page states it is for testing only. We do
 * not scrape it. data.gov.in is the official open-data publication of the same
 * MCA registry and is queryable with a key.
 *
 * Two limits that the UI MUST respect, both verified live on 1 Aug 2026:
 *  1. The dataset has NO director/officer columns. So `officers` is always
 *     empty for India — we never invent a decision-maker from this source.
 *  2. The data is a dated per-state SNAPSHOT (newest are 31 Mar 2021). Each
 *     entity carries its own state's snapshot date in `sourceAsOf`.
 *
 * It does publish something no other register here gives us: the contact email
 * the company itself filed (`email_addr`).
 * ------------------------------------------------------------------ */

const BASE = "https://api.data.gov.in/resource";
const SOURCE = "MCA Company Master Data via data.gov.in (India)";

/**
 * data.gov.in publishes one resource per state, each with its own cut-off date
 * parsed from the resource title. Newest resource per state, verified by listing
 * all 101 "Company Master Data of <State>" resources for publisher
 * "Ministry of Corporate Affairs".
 */
export interface StateResource {
  state: string;
  /** Snapshot cut-off date of this state's file (ISO). */
  asOf: string;
  resourceId: string;
}

export const STATE_RESOURCES: StateResource[] = [
  { state: "Andaman and Nicobar Islands", asOf: "2021-03-31", resourceId: "11f358d2-54d0-4031-b416-bf6c07f85e36" },
  { state: "Andhra Pradesh", asOf: "2021-03-31", resourceId: "33f1e3bd-ffb8-4f69-a8b3-154bbbd0b476" },
  { state: "Arunachal Pradesh", asOf: "2021-03-31", resourceId: "29e6915c-9115-496a-83a5-82f9c396bedd" },
  { state: "Assam", asOf: "2021-03-31", resourceId: "87e273ab-e378-4184-98bd-ece0802fa000" },
  { state: "Bihar", asOf: "2021-03-31", resourceId: "5946885d-05cf-44d3-bf81-ecc519a891c6" },
  { state: "Chandigarh", asOf: "2021-03-31", resourceId: "ab542734-ff45-4980-8ec0-916fe4911556" },
  { state: "Chhattisgarh", asOf: "2021-03-31", resourceId: "19a67de6-5fad-436b-93e4-d608422b7fdf" },
  { state: "Dadra and Nagar Haveli", asOf: "2021-03-31", resourceId: "95bb4dac-f9f8-4c08-8796-d410cdc8fb66" },
  { state: "Daman and Diu", asOf: "2021-03-31", resourceId: "7389012a-9fca-41ab-91b7-b52dd34103b3" },
  { state: "Delhi", asOf: "2021-03-31", resourceId: "bffbc5a2-0c7b-4c7a-be82-6da25438dd07" },
  { state: "Goa", asOf: "2021-03-31", resourceId: "648b0b30-4a17-4fde-b7ba-bd8f7d822cee" },
  { state: "Gujarat", asOf: "2021-03-31", resourceId: "0bd2c054-87d4-4b58-b134-cedd3d182d10" },
  { state: "Haryana", asOf: "2021-03-31", resourceId: "a40f69a2-e230-4c84-b44a-7a00981cb736" },
  { state: "Himachal Pradesh", asOf: "2021-03-31", resourceId: "4d075fd9-a025-42e4-b922-9ee15c4d5fdc" },
  { state: "Jammu and Kashmir", asOf: "2021-03-31", resourceId: "b95d1d2f-29cc-410f-861d-7ebe9d4b22b1" },
  { state: "Jharkhand", asOf: "2021-03-31", resourceId: "a07841e7-0753-4937-b9f7-d84362dd4543" },
  { state: "Karnataka", asOf: "2021-03-31", resourceId: "77cdb9fb-a407-432b-881d-33d02074a6eb" },
  { state: "Kerala", asOf: "2021-03-31", resourceId: "ba7eb197-5336-4d15-b35f-0a976311456e" },
  { state: "Ladakh", asOf: "2021-03-31", resourceId: "5f46a09e-7e75-4724-90e0-b5531fcfbcaf" },
  { state: "Lakshadweep", asOf: "2019-02-28", resourceId: "04431104-6db3-4324-8a8b-5db3baa0a99d" },
  { state: "Madhya Pradesh", asOf: "2021-03-31", resourceId: "480a2f7b-28a3-4b9b-beac-cdb3b33e9673" },
  { state: "Maharashtra", asOf: "2021-03-31", resourceId: "b83e1bfa-14a6-4ac1-8ce2-3f74b82a0a5d" },
  { state: "Manipur", asOf: "2021-03-31", resourceId: "77321393-8095-4a46-a5db-8dfacfe9beca" },
  { state: "Meghalaya", asOf: "2021-03-31", resourceId: "249898f0-3628-4be5-888a-b28f7c872382" },
  { state: "Mizoram", asOf: "2021-03-31", resourceId: "87f853c6-59ee-41dd-aaa2-2fbdfb660ced" },
  { state: "Nagaland", asOf: "2021-03-31", resourceId: "234a3beb-d519-4941-8263-6fbbedc6cc46" },
  { state: "Odisha", asOf: "2019-02-28", resourceId: "3e8640cd-1c1d-4368-ac36-c37a932d0ab8" },
  { state: "Puducherry", asOf: "2018-04-21", resourceId: "595039cd-edcd-47af-b4e4-d37a9d15b36b" },
  { state: "Punjab", asOf: "2021-03-31", resourceId: "b72a91d1-5dd1-4f8d-bddd-12ba5ed50fd9" },
  { state: "Rajasthan", asOf: "2021-03-31", resourceId: "53d57616-e512-48ff-9200-8298472efe47" },
  { state: "Sikkim", asOf: "2021-03-31", resourceId: "9c3b10c4-89cf-4134-929b-a0f4f9864bb9" },
  { state: "Tamil Nadu", asOf: "2021-03-31", resourceId: "ef3e8c06-9543-41a1-a46b-84055ff6c2cc" },
  { state: "Telangana", asOf: "2021-03-31", resourceId: "f82d4ab1-2af8-429a-b650-7858f79b1f16" },
  { state: "Tripura", asOf: "2019-02-28", resourceId: "a22c20cc-0bc0-44b2-a187-656dd3da3ebf" },
  { state: "Uttar Pradesh", asOf: "2021-03-31", resourceId: "7620611c-ed65-493f-8eb7-39aabcb338e1" },
  { state: "Uttarakhand", asOf: "2021-03-31", resourceId: "6747de29-2aae-48a0-8c77-b67a870229ab" },
  { state: "West Bengal", asOf: "2021-03-31", resourceId: "d1302dba-c522-415d-90f3-8f3032192f8b" },
];

/**
 * When the caller does not know the state, we cannot query 37 slow resources.
 * These are searched first, ordered by share of registered Indian companies.
 */
export const PRIORITY_STATES = [
  "Maharashtra",
  "Delhi",
  "West Bengal",
  "Tamil Nadu",
  "Karnataka",
  "Uttar Pradesh",
  "Gujarat",
  "Telangana",
  "Haryana",
  "Rajasthan",
];

/** Loose match of a user-supplied region onto a published state file. */
export function resolveState(region?: string): StateResource | undefined {
  const r = (region || "").trim().toLowerCase().replace(/&/g, "and").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!r) return undefined;
  // City-to-state shortcuts, because users type cities far more often than states.
  const CITY_STATE: Record<string, string> = {
    mumbai: "Maharashtra", pune: "Maharashtra", nagpur: "Maharashtra", thane: "Maharashtra",
    "new delhi": "Delhi", delhi: "Delhi", noida: "Uttar Pradesh", gurgaon: "Haryana", gurugram: "Haryana",
    bangalore: "Karnataka", bengaluru: "Karnataka", mysore: "Karnataka",
    chennai: "Tamil Nadu", coimbatore: "Tamil Nadu", madurai: "Tamil Nadu",
    hyderabad: "Telangana", secunderabad: "Telangana",
    kolkata: "West Bengal", calcutta: "West Bengal",
    ahmedabad: "Gujarat", surat: "Gujarat", vadodara: "Gujarat", rajkot: "Gujarat",
    jaipur: "Rajasthan", lucknow: "Uttar Pradesh", kanpur: "Uttar Pradesh",
    indore: "Madhya Pradesh", bhopal: "Madhya Pradesh",
    kochi: "Kerala", cochin: "Kerala", thiruvananthapuram: "Kerala", ernakulam: "Kerala",
    chandigarh: "Chandigarh", patna: "Bihar", bhubaneswar: "Odisha", guwahati: "Assam",
    dehradun: "Uttarakhand", raipur: "Chhattisgarh", ranchi: "Jharkhand", goa: "Goa",
    visakhapatnam: "Andhra Pradesh", vijayawada: "Andhra Pradesh",
  };
  const viaCity = CITY_STATE[r];
  if (viaCity) return STATE_RESOURCES.find(s => s.state === viaCity);

  const exact = STATE_RESOURCES.find(s => s.state.toLowerCase().replace(/&/g, "and") === r);
  if (exact) return exact;
  // Substring either direction: "state of karnataka" or "karnataka india".
  return STATE_RESOURCES.find(s => {
    const name = s.state.toLowerCase().replace(/&/g, "and");
    return r.includes(name) || name.includes(r);
  });
}

interface McaRecord {
  corporate_identification_number?: string;
  company_name?: string;
  company_status?: string;
  company_class?: string;
  company_category?: string;
  company_sub_category?: string;
  date_of_registration?: string;
  registered_state?: string;
  authorized_cap?: string | number;
  paidup_capital?: string | number;
  industrial_class?: string;
  principal_business_activity_as_per_cin?: string;
  registered_office_address?: string;
  registrar_of_companies?: string;
  email_addr?: string;
  latest_year_ar?: string;
  latest_year_bs?: string;
}

/** Map MCA's verbatim status text onto our shared vocabulary. */
export function mapIndiaStatus(raw?: string): { status: EntityStatus; raw?: string } {
  const s = (raw || "").trim();
  if (!s) return { status: "unknown" };
  const l = s.toLowerCase();
  if (l === "active") return { status: "active", raw: s };
  if (l.includes("strike") || l.includes("struck")) return { status: "struck_off", raw: s };
  if (l.includes("liquidat")) return { status: "liquidation", raw: s };
  if (l.includes("dissolved")) return { status: "dissolved", raw: s };
  if (l.includes("dormant") || l.includes("not available for e-filing")) return { status: "dormant", raw: s };
  if (l.includes("amalgamat") || l.includes("converted")) return { status: "dissolved", raw: s };
  return { status: "unknown", raw: s };
}

/** Format a capital figure as INR, ignoring blanks and zeroes. */
export function formatInr(v?: string | number): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return `INR ${n.toLocaleString("en-IN")}`;
}

/** Only keep a registry email that is actually an address (the field is often blank or junk). */
export function cleanRegisteredEmail(v?: string): string | undefined {
  const e = (v || "").trim().toLowerCase();
  if (!e || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e)) return undefined;
  // The register contains masked placeholders in a small number of rows.
  if (/x{3,}|\*{2,}/.test(e)) return undefined;
  return e;
}

/** Normalise the register's date strings (seen as YYYY-MM-DD and DD-MM-YYYY). */
export function normalizeIndiaDate(v?: string): string | undefined {
  const s = (v || "").trim();
  if (!s) return undefined;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return undefined;
}

export function mapIndiaRecord(r: McaRecord, res: StateResource): RegistryEntity | undefined {
  const cin = (r.corporate_identification_number || "").trim().toUpperCase();
  const legalName = (r.company_name || "").trim();
  if (!cin || !legalName) return undefined;

  const { status, raw } = mapIndiaStatus(r.company_status);
  const activity = [
    r.industrial_class ? `Industrial class ${String(r.industrial_class).trim()}` : "",
    (r.principal_business_activity_as_per_cin || "").trim(),
  ].filter(Boolean);

  const category = [r.company_class, r.company_category, r.company_sub_category]
    .map(v => (v || "").trim())
    .filter(Boolean)
    .join(" / ");

  return {
    jurisdiction: "IN",
    registryNumber: cin,
    legalName,
    status,
    statusRaw: raw,
    incorporationDate: normalizeIndiaDate(r.date_of_registration),
    registeredAddress: (r.registered_office_address || "").trim() || undefined,
    region: (r.registered_state || res.state).trim() || undefined,
    activityCodes: activity.length ? activity : undefined,
    paidUpCapital: formatInr(r.paidup_capital),
    // MCA files no employee counts; the closest published signal is company class.
    sizeCategory: category || undefined,
    registeredEmail: cleanRegisteredEmail(r.email_addr),
    sourceRegister: `${SOURCE} — ${res.state} file`,
    sourceAsOf: res.asOf,
    // The dataset contains no director columns at all, so we never fabricate one.
    officers: [],
    officerCurrency: "snapshot",
    rawPayload: r,
  };
}

/** Read the key at call time so a later-added secret is picked up without a rebuild. */
function apiKey(): string | undefined {
  return (process.env.DATA_GOV_IN_API_KEY || "").trim() || undefined;
}

async function queryResource(
  res: StateResource,
  name: string,
  limit: number,
): Promise<RegistryEntity[]> {
  const key = apiKey();
  if (!key) return [];
  const params = new URLSearchParams({
    "api-key": key,
    format: "json",
    limit: String(limit),
  });
  // The register stores names uppercase and the field only supports exact match.
  params.set("filters[company_name]", name.toUpperCase());

  const url = `${BASE}/${res.resourceId}?${params.toString()}`;
  // data.gov.in is slow and intermittently times out; one quick retry, then give up
  // on this state rather than hanging the whole lookup.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(attempt === 0 ? 12_000 : 20_000),
      });
      if (!r.ok) {
        if (r.status === 429 || r.status >= 500) continue;
        return [];
      }
      const body = (await r.json()) as { records?: McaRecord[] };
      return (body.records || [])
        .map(rec => mapIndiaRecord(rec, res))
        .filter((e): e is RegistryEntity => !!e);
    } catch {
      // timeout or network error — fall through to the retry
    }
  }
  return [];
}

/**
 * Candidate legal names to try, since the API matches the whole string exactly.
 * A user typing "Balaji Wafers" must still find "BALAJI WAFERS PRIVATE LIMITED".
 */
export function candidateNames(query: string): string[] {
  const q = query.trim().replace(/\s+/g, " ");
  if (!q) return [];
  const core = normalizeCompanyName(q);
  const out = new Set<string>();
  out.add(q);
  if (core) {
    for (const suffix of [
      "PRIVATE LIMITED",
      "LIMITED",
      "LLP",
      "PRIVATE LIMITED COMPANY",
    ]) {
      out.add(`${core} ${suffix}`);
    }
    out.add(core);
  }
  return Array.from(out).map(s => s.toUpperCase()).slice(0, 6);
}

export const indiaAdapter: RegistryAdapter = {
  jurisdiction: "IN",
  sourceRegister: SOURCE,
  isAvailable: () => !!apiKey(),
  unavailableReason: () =>
    apiKey()
      ? undefined
      : "India lookups need a free data.gov.in API key (DATA_GOV_IN_API_KEY). MCA's own portal blocks automated access, so this is the official queryable channel.",

  async search(query, opts) {
    if (!apiKey()) return [];
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 5, 1), 20);

    // Region narrows 37 state files down to one, which is the difference between
    // a 2-second lookup and an unusable one.
    const pinned = resolveState(opts?.region);
    const states = pinned
      ? [pinned]
      : PRIORITY_STATES.map(n => STATE_RESOURCES.find(s => s.state === n)).filter(
          (s): s is StateResource => !!s,
        );

    const names = candidateNames(q);
    const found = new Map<string, RegistryEntity>();

    for (const name of names) {
      // Query the chosen states in parallel; each has its own timeout guard.
      const batches = await Promise.all(states.map(s => queryResource(s, name, limit)));
      for (const batch of batches) {
        for (const e of batch) {
          if (!found.has(e.registryNumber)) found.set(e.registryNumber, e);
        }
      }
      // Stop at the first name variant that matches — later variants are looser.
      if (found.size > 0) break;
    }

    return Array.from(found.values()).slice(0, limit);
  },
};

export const indiaHelpers = {
  mapIndiaStatus,
  formatInr,
  cleanRegisteredEmail,
  normalizeIndiaDate,
  resolveState,
  candidateNames,
};
