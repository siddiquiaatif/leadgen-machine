import { requireProvenance } from "./provenance";
import {
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
  type RegistryOfficer,
} from "./types";

/* ------------------------------------------------------------------ *
 * New Zealand — NZBN API (MBIE), Azure API Management gateway
 *
 * Endpoints (subscription key required, probed live 04 Aug 2026):
 *   GET https://api.business.govt.nz/gateway/nzbn/v5/entities?search-term=<name>
 *   GET https://api.business.govt.nz/gateway/nzbn/v5/entities/<nzbn>
 *   Header: Ocp-Apim-Subscription-Key: <key>
 *
 * Without a key the gateway answers HTTP 401 with a clean JSON body:
 *   {"statusCode":401,"message":"Access denied due to missing subscription key..."}
 * Unlike the ABR and the NTA, this one fails honestly, so the adapter can simply
 * trust status codes.
 *
 * WHICH API: the Companies Register API is the WRONG product for this use — it
 * uses three-legged OAuth and only covers companies you already have authority
 * over. The NZBN API is the read-only public one and covers a superset of
 * entities (companies plus sole traders, partnerships and trusts that hold an
 * NZBN). Recorded so nobody "upgrades" this to the OAuth API.
 *
 * COMPLIANCE NOTE — STRICTEST IN THE PROGRAMME
 * The Bulk Data Access Agreement expressly prohibits using this data for
 * marketing or for compiling mailing lists, so NZ is `prohibited` in
 * provenance.ts. This adapter may only VERIFY and enrich a company the user
 * already has. NZBN also publishes individual suppression, which we map onto
 * `suppressed` so a protected record can never enter a prospect list even if the
 * jurisdiction gate were ever loosened.
 * ------------------------------------------------------------------ */

const BASE = "https://api.business.govt.nz/gateway/nzbn/v5";
const SOURCE = "New Zealand Companies Office / NZBN Register (MBIE)";

/** NZBN entity status codes. */
const STATUS_MAP: Record<string, { status: EntityStatus; label: string }> = {
  REGISTERED: { status: "active", label: "Registered" },
  REMOVED: { status: "dissolved", label: "Removed from the register" },
  "IN LIQUIDATION": { status: "liquidation", label: "In liquidation" },
  LIQUIDATION: { status: "liquidation", label: "In liquidation" },
  "IN RECEIVERSHIP": { status: "liquidation", label: "In receivership" },
  "IN STATUTORY MANAGEMENT": { status: "liquidation", label: "In statutory management" },
  "IN VOLUNTARY ADMINISTRATION": { status: "liquidation", label: "In voluntary administration" },
  DISSOLVED: { status: "dissolved", label: "Dissolved" },
  STRUCK_OFF: { status: "struck_off", label: "Struck off" },
};

interface NzAddress {
  addressType?: string;
  address1?: string;
  address2?: string;
  address3?: string;
  address4?: string;
  postCode?: string;
  countryCode?: string;
  startDate?: string;
  endDate?: string | null;
}

interface NzRole {
  roleType?: string;
  roleStatus?: string;
  startDate?: string;
  endDate?: string | null;
  rolePerson?: {
    firstName?: string;
    middleName?: string;
    lastName?: string;
    fullName?: string;
  };
  roleAddress?: NzAddress;
}

interface NzTradingName {
  name?: string;
  startDate?: string;
  endDate?: string | null;
}

interface NzEntity {
  nzbn?: string;
  entityName?: string;
  entityStatusCode?: string;
  entityStatusDescription?: string;
  entityTypeCode?: string;
  entityTypeDescription?: string;
  registrationDate?: string;
  sourceRegister?: string;
  sourceRegisterUniqueIdentifier?: string;
  australianBusinessNumber?: string;
  gstNumbers?: { gstNumber?: string; startDate?: string; endDate?: string | null }[];
  addresses?: { addressList?: NzAddress[] };
  tradingNames?: NzTradingName[];
  roles?: NzRole[];
  industryClassifications?: {
    classificationCode?: string;
    classificationDescription?: string;
    classificationSystemCode?: string;
  }[];
  lastUpdatedDate?: string;
  // Present when the entity or its officers have suppressed their details.
  privacyProtected?: boolean;
  suppressedFlag?: boolean;
}

function apiKey(): string | undefined {
  return (process.env.NZBN_API_KEY || "").trim() || undefined;
}

async function nzGet<T>(path: string, key: string): Promise<T | undefined> {
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      "Ocp-Apim-Subscription-Key": key,
      accept: "application/json",
      "user-agent": "LEADLINE/1.0",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404) return undefined;
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `NZBN gateway rejected the subscription key (HTTP ${res.status}). Check NZBN_API_KEY and that the NZBN product is subscribed.`,
    );
  }
  if (res.status === 429) {
    throw new Error("NZBN rate limit reached. Try again shortly.");
  }
  if (!res.ok) throw new Error(`NZBN request failed: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** True when a dated record has lapsed. */
function isEnded(endDate?: string | null, now = new Date()): boolean {
  if (!endDate) return false;
  const d = new Date(endDate);
  return !Number.isNaN(d.getTime()) && d.getTime() < now.getTime();
}

function formatNzAddress(list: NzAddress[] = [], now = new Date()): NzAddress | undefined {
  const live = list.filter(a => !isEnded(a.endDate, now));
  // Physical address beats the registered-office postal address for judging
  // where a business actually operates; fall back in a defined order.
  const order = ["PHYSICALADDRESS", "REGISTEREDADDRESS", "POSTALADDRESS", "SERVICEADDRESS"];
  for (const t of order) {
    const hit = live.find(a => (a.addressType || "").toUpperCase().replace(/[^A-Z]/g, "") === t);
    if (hit) return hit;
  }
  return live[0] || list[0];
}

function addressLine(a?: NzAddress): string | undefined {
  if (!a) return undefined;
  const line = [a.address1, a.address2, a.address3, a.address4, a.postCode]
    .map(s => (s || "").trim())
    .filter(Boolean)
    .join(", ");
  return line || undefined;
}

/** Map NZBN roles onto our officer shape, keeping resignation history. */
export function mapNzRoles(roles: NzRole[] = [], now = new Date()): RegistryOfficer[] {
  return roles
    .map(r => {
      const p = r.rolePerson;
      const name = (
        p?.fullName ||
        [p?.firstName, p?.middleName, p?.lastName].filter(Boolean).join(" ")
      )
        ?.trim();
      if (!name) return undefined;
      const ended = isEnded(r.endDate, now);
      const statusActive = (r.roleStatus || "").toUpperCase() !== "CEASED";
      const officer: RegistryOfficer = {
        name,
        role: r.roleType || undefined,
        appointedOn: r.startDate || undefined,
        resignedOn: r.endDate || undefined,
        isCurrent: !ended && statusActive,
        // NZBN role people are natural persons; corporate shareholders live in a
        // different collection, so this is not a guess.
        isCorporate: false,
      };
      return officer;
    })
    .filter((o): o is RegistryOfficer => !!o);
}

export function mapNzEntity(e: NzEntity, now = new Date()): RegistryEntity | undefined {
  const nzbn = (e.nzbn || "").trim();
  const legalName = (e.entityName || "").trim();
  if (!nzbn || !legalName) return undefined;

  const prov = requireProvenance("NZ");
  const code = (e.entityStatusCode || "").toUpperCase().trim();
  const mapped =
    STATUS_MAP[code] ||
    STATUS_MAP[(e.entityStatusDescription || "").toUpperCase().trim()] || {
      status: "unknown" as EntityStatus,
      label: e.entityStatusDescription || `Unrecognised status: ${e.entityStatusCode}`,
    };

  const addr = formatNzAddress(e.addresses?.addressList, now);
  const liveGst = (e.gstNumbers || []).find(g => g.gstNumber && !isEnded(g.endDate, now));
  const tradingNames = (e.tradingNames || [])
    .filter(t => t.name?.trim() && t.name.trim() !== legalName)
    .map(t => ({ name: t.name!.trim(), from: t.startDate, to: t.endDate || undefined }));

  const suppressed = e.privacyProtected === true || e.suppressedFlag === true;

  return {
    jurisdiction: "NZ",
    registryNumber: nzbn,
    legalName,
    status: mapped.status,
    statusRaw: mapped.label,
    incorporationDate: e.registrationDate || undefined,
    registeredAddress: addressLine(addr),
    postalCode: addr?.postCode || undefined,
    // NZBN carries no region field; address line 3/4 hold the town and region.
    region: (addr?.address3 || addr?.address4 || "").trim() || undefined,
    activityCodes: (e.industryClassifications || [])
      .filter(c => c.classificationCode)
      .map(c =>
        `${c.classificationSystemCode || "ANZSIC"} ${c.classificationCode}${
          c.classificationDescription ? ` — ${c.classificationDescription}` : ""
        }`,
      ),
    sizeCategory: e.entityTypeDescription || undefined,
    vatNumber: liveGst?.gstNumber || undefined,
    formerNames: tradingNames.length ? tradingNames : undefined,
    suppressed: suppressed || undefined,
    suppressionReason: suppressed
      ? "The NZBN register flags this record as privacy-protected, so it must not be used for marketing."
      : undefined,
    sourceRegister: prov.register,
    sourceAsOf: e.lastUpdatedDate ? e.lastUpdatedDate.slice(0, 10) : undefined,
    officers: mapNzRoles(e.roles, now),
    officerCurrency: "resignations_published",
    rawPayload: e,
  };
}

export const newZealandAdapter: RegistryAdapter = {
  jurisdiction: "NZ",
  sourceRegister: SOURCE,
  isAvailable: () => !!apiKey(),
  unavailableReason: () =>
    apiKey()
      ? undefined
      : "New Zealand lookups need a free NZBN API subscription key (NZBN_API_KEY) from portal.api.business.govt.nz.",

  async search(query, opts) {
    const key = apiKey();
    if (!key) return [];
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 25);

    // A bare 13-digit NZBN is an exact lookup. The search endpoint returns
    // summaries only, so a name search still needs one detail call per hit.
    const digits = q.replace(/\s+/g, "");
    if (/^\d{13}$/.test(digits)) {
      const e = await nzGet<NzEntity>(`/entities/${encodeURIComponent(digits)}`, key);
      const mapped = e ? mapNzEntity(e) : undefined;
      return mapped ? [mapped] : [];
    }

    const found = await nzGet<{ items?: NzEntity[]; totalItems?: number }>(
      `/entities?search-term=${encodeURIComponent(q)}&page-size=${Math.min(limit, 20)}`,
      key,
    );

    const nzbns: string[] = [];
    for (const item of found?.items || []) {
      const n = (item.nzbn || "").trim();
      if (n && !nzbns.includes(n)) nzbns.push(n);
      if (nzbns.length >= Math.min(limit, 5)) break;
    }

    const out: RegistryEntity[] = [];
    for (const n of nzbns) {
      // Sequential: the gateway throttles per subscription, and a burst of
      // detail calls is the fastest way to earn a 429 mid-lookup.
      const e = await nzGet<NzEntity>(`/entities/${encodeURIComponent(n)}`, key);
      const mapped = e ? mapNzEntity(e) : undefined;
      if (mapped) out.push(mapped);
    }
    return out;
  },
};

export const newZealandHelpers = { mapNzRoles, formatNzAddress, addressLine, STATUS_MAP };
