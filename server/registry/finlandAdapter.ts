import { requireProvenance } from "./provenance";
import {
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
} from "./types";

/* ------------------------------------------------------------------ *
 * Finland — Patentti- ja rekisterihallitus (PRH) / YTJ, open data v3
 *
 * Endpoint (keyless, verified live 02 Aug 2026):
 *   GET https://avoindata.prh.fi/opendata-ytj-api/v3/companies?name=<name>
 *   GET .../v3/companies?businessId=<id>
 *
 * IMPORTANT COMPLIANCE NOTE
 * PRH's terms bar use of this service for direct marketing, so Finland is
 * declared `prohibited` in provenance.ts. This adapter therefore exists to
 * VERIFY and enrich companies the user already has — never to build a prospect
 * list. The marketable() gate enforces that; this comment records why.
 *
 * Mapping notes drawn from the real payload:
 * - Everything is coded. status "2" is registered/active, not a count.
 * - `names[]` mixes CURRENT and HISTORIC entries and several NAME TYPES:
 *   type "1" = trade name, "2" = parallel trade name, "3" = auxiliary trade name.
 *   An entry with an `endDate` in the past has lapsed. Picking names[0] blindly
 *   is how you end up displaying a defunct auxiliary name as the legal name —
 *   which is exactly what a naive integration does, so we sort explicitly.
 * - Addresses are multilingual: `postOffices[]` carries the same city in
 *   Finnish (languageCode 1) and Swedish (2). We prefer Finnish, then English.
 * ------------------------------------------------------------------ */

const BASE = "https://avoindata.prh.fi/opendata-ytj-api/v3/companies";
const SOURCE = "Patentti- ja rekisterihallitus (PRH) / YTJ (Finland)";

/** PRH `status` codes on the company record. */
const STATUS_MAP: Record<string, { status: EntityStatus; label: string }> = {
  "0": { status: "unknown", label: "Unregistered (status=0)" },
  "1": { status: "unknown", label: "Pending registration (status=1)" },
  "2": { status: "active", label: "Registered (status=2)" },
  "3": { status: "dissolved", label: "Removed from register (status=3)" },
};

/** Name-type codes, used to prefer the actual trade name. */
const NAME_TYPE_RANK: Record<string, number> = {
  "1": 0, // primary trade name
  "2": 1, // parallel trade name
  "3": 2, // auxiliary trade name
};

interface FiName {
  name?: string;
  type?: string;
  registrationDate?: string;
  endDate?: string | null;
  version?: number;
  source?: string;
}

interface FiDescription {
  languageCode?: string;
  description?: string;
}

interface FiPostOffice {
  city?: string;
  languageCode?: string;
  municipalityCode?: string;
}

interface FiAddress {
  type?: number; // 1 = visiting address, 2 = postal address
  street?: string;
  buildingNumber?: string;
  entrance?: string;
  apartmentNumber?: string;
  postCode?: string;
  postOffices?: FiPostOffice[];
  postOfficeBox?: string;
  co?: string;
  registrationDate?: string;
}

interface FiCompany {
  businessId?: { value?: string; registrationDate?: string; source?: string };
  names?: FiName[];
  companyForms?: { type?: string; descriptions?: FiDescription[]; registrationDate?: string }[];
  companySituations?: { type?: string; descriptions?: FiDescription[]; registrationDate?: string }[];
  mainBusinessLine?: { type?: string; descriptions?: FiDescription[]; typeCodeSet?: string };
  addresses?: FiAddress[];
  registrationDate?: string;
  endDate?: string | null;
  status?: string;
  tradeRegisterStatus?: string;
  lastModified?: string;
}

/** Pick a description in the caller's language preference order. */
export function pickDescription(descs?: FiDescription[], prefer: string[] = ["3", "1", "2"]): string | undefined {
  if (!descs?.length) return undefined;
  for (const code of prefer) {
    const hit = descs.find(d => d.languageCode === code && d.description?.trim());
    if (hit) return hit.description!.trim();
  }
  return descs.find(d => d.description?.trim())?.description?.trim();
}

/** True when a name entry has lapsed (endDate in the past). */
function isLapsed(n: FiName, now = new Date()): boolean {
  if (!n.endDate) return false;
  const d = new Date(n.endDate);
  return !Number.isNaN(d.getTime()) && d.getTime() < now.getTime();
}

/**
 * Choose the current legal name, and return the lapsed/secondary ones as
 * former names. See the header note on why names[0] is not safe.
 */
export function pickFinnishName(names: FiName[] = [], now = new Date()): {
  legalName?: string;
  formerNames: { name: string; from?: string; to?: string }[];
} {
  const usable = names.filter(n => n.name?.trim());
  const live = usable.filter(n => !isLapsed(n, now));

  const rank = (n: FiName) => NAME_TYPE_RANK[n.type || ""] ?? 9;
  const byPreference = [...live].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    // Newer registration wins within the same type.
    return (b.registrationDate || "").localeCompare(a.registrationDate || "");
  });

  const legalName = byPreference[0]?.name?.trim();
  const formerNames = usable
    .filter(n => n.name?.trim() !== legalName)
    .map(n => ({ name: n.name!.trim(), from: n.registrationDate, to: n.endDate || undefined }));

  return { legalName, formerNames };
}

function formatFinnishAddress(addrs: FiAddress[] = []): { address?: string; postCode?: string; city?: string } {
  // Prefer the visiting address (type 1) — a PO box is not a place of business.
  const a = addrs.find(x => x.type === 1) || addrs[0];
  if (!a) return {};
  const city =
    a.postOffices?.find(p => p.languageCode === "1")?.city ||
    a.postOffices?.find(p => p.city)?.city;
  const street = [a.street, a.buildingNumber].filter(Boolean).join(" ").trim();
  const box = a.postOfficeBox ? `PO Box ${a.postOfficeBox}` : "";
  const line = [street || box, a.postCode, city].filter(Boolean).join(", ");
  return { address: line || undefined, postCode: a.postCode || undefined, city: city || undefined };
}

export function mapFinnishCompany(c: FiCompany, now = new Date()): RegistryEntity | undefined {
  const businessId = c.businessId?.value?.trim();
  const { legalName, formerNames } = pickFinnishName(c.names, now);
  if (!businessId || !legalName) return undefined;

  const prov = requireProvenance("FI");
  const mapped = STATUS_MAP[c.status || ""] || { status: "unknown" as EntityStatus, label: `Unrecognised status code: ${c.status}` };

  // A company situation (bankruptcy, liquidation) overrides a plain "registered".
  const situation = c.companySituations?.length
    ? pickDescription(c.companySituations[0].descriptions)
    : undefined;
  let status = mapped.status;
  if (situation && /bankrupt|konkurs|liquidat|selvitys/i.test(situation)) status = "liquidation";

  const { address, postCode, city } = formatFinnishAddress(c.addresses);
  const businessLine = pickDescription(c.mainBusinessLine?.descriptions);

  return {
    jurisdiction: "FI",
    registryNumber: businessId,
    legalName,
    status,
    statusRaw: situation ? `${mapped.label}; situation: ${situation}` : mapped.label,
    incorporationDate: c.registrationDate || c.businessId?.registrationDate || undefined,
    dissolutionDate: c.endDate || undefined,
    registeredAddress: address,
    postalCode: postCode,
    region: city,
    activityCodes: c.mainBusinessLine?.type
      ? [`${c.mainBusinessLine.typeCodeSet || "TOL"} ${c.mainBusinessLine.type}${businessLine ? ` — ${businessLine}` : ""}`]
      : undefined,
    sizeCategory: c.companyForms?.length ? pickDescription(c.companyForms[0].descriptions) : undefined,
    formerNames: formerNames.length ? formerNames : undefined,
    sourceRegister: prov.register,
    sourceAsOf: c.lastModified ? c.lastModified.slice(0, 10) : undefined,
    // PRH open data does not publish officers at all — not a gap in our mapping.
    officers: [],
    officerCurrency: "current_only",
    rawPayload: c,
  };
}

export const finlandAdapter: RegistryAdapter = {
  jurisdiction: "FI",
  sourceRegister: SOURCE,
  isAvailable: () => true,
  unavailableReason: () => undefined,

  async search(query, opts) {
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 25);

    // A bare business ID (1234567-8) should do an exact lookup, not a name search.
    const isBusinessId = /^\d{7}-\d$/.test(q);
    const params = new URLSearchParams(isBusinessId ? { businessId: q } : { name: q });

    const res = await fetch(`${BASE}?${params.toString()}`, {
      headers: { accept: "application/json", "user-agent": "LEADLINE/1.0" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Finland registry search failed: HTTP ${res.status}`);

    const body = (await res.json()) as { companies?: FiCompany[]; totalResults?: number };
    return (body.companies || [])
      .slice(0, limit)
      .map(c => mapFinnishCompany(c))
      .filter((e): e is RegistryEntity => !!e);
  },
};

export const finlandHelpers = { pickFinnishName, pickDescription, formatFinnishAddress, STATUS_MAP };
