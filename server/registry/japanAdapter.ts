import { requireProvenance } from "./provenance";
import {
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
} from "./types";

/* ------------------------------------------------------------------ *
 * Japan — National Tax Agency, Corporate Number (法人番号) Web-API v4
 *
 * Endpoints (free application ID required, probed live 04 Aug 2026):
 *   GET https://api.houjin-bangou.nta.go.jp/4/num?id=<APP_ID>&number=<13 digits>&type=12
 *   GET https://api.houjin-bangou.nta.go.jp/4/name?id=<APP_ID>&name=<name>&type=12
 *
 * `type=12` selects JSON (UTF-8). Without it the service answers CSV, which is
 * how a working integration silently starts returning unparseable text.
 *
 * TRAP: with no/invalid application ID every path answers **HTTP 404 with an
 * HTML body** — not a JSON error. Verified on /4/num, /4/name and /2/num. So the
 * adapter must never assume a 404 means "no such company"; when we hold no
 * credential we do not call at all, and a 404 while credentialled is reported as
 * a service/credential problem rather than an empty result.
 *
 * We target v4 because it is the first version carrying English name and address
 * (v2) plus furigana (v3) plus excluded-entity flags (v4). See
 * notes/registry-au-jp-nz-api-shapes.md.
 *
 * Limits from the NTA specification: at most 10 corporate numbers per request,
 * and the period-diff function spans at most 50 days. A full-database pull is
 * explicitly not offered over the API.
 *
 * MANDATORY ATTRIBUTION (法人番号システム wording, carried in provenance.ts):
 *   このサービスは、国税庁法人番号システムのWeb-API機能を利用して取得した情報を
 *   もとに作成しているが、サービスの内容は国税庁によって保証されたものではない
 *
 * The NTA publishes no officers or directors — that is the Legal Affairs Bureau's
 * commercial register — so officers is always [].
 * ------------------------------------------------------------------ */

const BASE = "https://api.houjin-bangou.nta.go.jp/4";
const SOURCE = "National Tax Agency — Corporate Number Publication Site (Japan)";

/**
 * `closeCause` explains why a registry record was closed. Mapping it matters:
 * a merger is not a failure, and telling them apart is the difference between
 * "acquired" and "gone".
 */
const CLOSE_CAUSE: Record<string, { status: EntityStatus; label: string }> = {
  "01": { status: "dissolved", label: "Registry record closed — liquidation completed" },
  "11": { status: "dissolved", label: "Registry record closed — merged into another company" },
  "21": { status: "dissolved", label: "Registry record closed — dissolved by order" },
  "31": { status: "dissolved", label: "Registry record closed — other" },
};

/** `process` codes describing the latest change to the record. */
const PROCESS_LABEL: Record<string, string> = {
  "01": "New corporate number assigned",
  "11": "Trade name or address changed",
  "12": "Trade name or address changed (correction)",
  "21": "Registry record closed",
  "22": "Registry record closed (correction)",
  "71": "Absorbed by merger",
  "72": "Dissolved",
  "81": "Record restored",
  "99": "Other",
};

interface NtaCorporation {
  sequenceNumber?: string;
  corporateNumber?: string;
  process?: string;
  correct?: string;
  updateDate?: string;
  changeDate?: string;
  name?: string;
  nameImageId?: string;
  kind?: string;
  prefectureName?: string;
  cityName?: string;
  streetNumber?: string;
  addressImageId?: string;
  prefectureCode?: string;
  cityCode?: string;
  postCode?: string;
  addressOutside?: string;
  addressOutsideImageId?: string;
  closeDate?: string;
  closeCause?: string;
  successorCorporateNumber?: string;
  changeCause?: string;
  assignmentDate?: string;
  latest?: string;
  enName?: string;
  enPrefectureName?: string;
  enCityName?: string;
  enAddressOutside?: string;
  furigana?: string;
  hihyoji?: string;
}

/** Corporation kind codes (法人種別). */
const KIND_LABEL: Record<string, string> = {
  "101": "Government body",
  "201": "Local government body",
  "301": "Kabushiki-kaisha (stock company)",
  "302": "Yugen-kaisha (limited company)",
  "303": "Gomei-kaisha (general partnership company)",
  "304": "Goshi-kaisha (limited partnership company)",
  "305": "Godo-kaisha (LLC)",
  "399": "Other company type",
  "401": "Foreign company or other",
  "499": "Other corporation",
};

function appId(): string | undefined {
  return (process.env.NTA_APP_ID || "").trim() || undefined;
}

async function ntaGet(path: string): Promise<NtaCorporation[]> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { accept: "application/json", "user-agent": "LEADLINE/1.0" },
    signal: AbortSignal.timeout(20_000),
  });
  // A 404 here is NOT "no such company" — see the header note. Report it as a
  // service problem so the UI never implies the register was consulted cleanly.
  if (res.status === 404) {
    throw new Error(
      "The NTA corporate-number API returned HTTP 404. This normally means the application ID (NTA_APP_ID) is missing or not yet active, not that the company is absent.",
    );
  }
  if (res.status === 403) {
    throw new Error("The NTA corporate-number API rejected the application ID (HTTP 403).");
  }
  if (res.status === 429) {
    throw new Error("NTA corporate-number API rate limit reached. Try again shortly.");
  }
  if (!res.ok) throw new Error(`NTA corporate-number request failed: HTTP ${res.status}`);

  const text = await res.text();
  // Defensive: the service answers CSV when `type` is wrong, and HTML on error.
  const head = text.trim().slice(0, 1);
  if (head !== "{" && head !== "[") {
    throw new Error(
      "The NTA corporate-number API did not return JSON. Confirm the request used type=12.",
    );
  }
  const body = JSON.parse(text) as {
    corporations?: NtaCorporation[] | NtaCorporation;
    count?: string;
  };
  const c = body.corporations;
  if (!c) return [];
  return Array.isArray(c) ? c : [c];
}

/**
 * Prefer the English name and address when the NTA has them, because the rest of
 * the app (and the user) works in English — but never fabricate a romanisation
 * when the register has not filed one.
 */
export function mapNtaCorporation(c: NtaCorporation): RegistryEntity | undefined {
  const corporateNumber = (c.corporateNumber || "").trim();
  const japaneseName = (c.name || "").trim();
  const englishName = (c.enName || "").trim();
  const legalName = englishName || japaneseName;
  if (!corporateNumber || !legalName) return undefined;

  const prov = requireProvenance("JP");

  let status: EntityStatus = "active";
  let statusRaw = "Corporate number active";
  if (c.closeDate) {
    const cause = CLOSE_CAUSE[(c.closeCause || "").trim()];
    status = cause?.status || "dissolved";
    statusRaw = `${cause?.label || "Registry record closed"} (${c.closeDate})`;
    if (c.successorCorporateNumber) {
      statusRaw += `; successor corporate number ${c.successorCorporateNumber}`;
    }
  } else if (c.process && PROCESS_LABEL[c.process]) {
    statusRaw = `Corporate number active; last change: ${PROCESS_LABEL[c.process]}`;
  }

  const jpAddress = [c.prefectureName, c.cityName, c.streetNumber]
    .map(s => (s || "").trim())
    .filter(Boolean)
    .join("");
  const enAddress = [c.enCityName, c.enPrefectureName]
    .map(s => (s || "").trim())
    .filter(Boolean)
    .join(", ");
  const outside = (c.enAddressOutside || c.addressOutside || "").trim();

  // If we showed the English name, keep the Japanese one discoverable rather
  // than dropping it — it is what a CSV from a Japanese source will contain.
  const alternates: { name: string }[] = [];
  if (englishName && japaneseName && japaneseName !== englishName) {
    alternates.push({ name: japaneseName });
  }
  if (c.furigana?.trim()) alternates.push({ name: c.furigana.trim() });

  return {
    jurisdiction: "JP",
    registryNumber: corporateNumber,
    legalName,
    status,
    statusRaw,
    incorporationDate: c.assignmentDate || undefined,
    dissolutionDate: c.closeDate || undefined,
    registeredAddress: outside || enAddress || jpAddress || undefined,
    postalCode: c.postCode || undefined,
    region: (c.enPrefectureName || c.prefectureName || "").trim() || undefined,
    sizeCategory: KIND_LABEL[(c.kind || "").trim()] || undefined,
    formerNames: alternates.length ? alternates : undefined,
    sourceRegister: prov.register,
    sourceAsOf: (c.updateDate || c.changeDate || "").trim() || undefined,
    officers: [],
    officerCurrency: "current_only",
    rawPayload: c,
  };
}

export const japanAdapter: RegistryAdapter = {
  jurisdiction: "JP",
  sourceRegister: SOURCE,
  isAvailable: () => !!appId(),
  unavailableReason: () =>
    appId()
      ? undefined
      : "Japanese lookups need a free NTA corporate-number application ID (NTA_APP_ID). Issuance takes 2 weeks to about a month.",

  async search(query, opts) {
    const id = appId();
    if (!id) return [];
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 25);

    const digits = q.replace(/[\s-]/g, "");
    const isCorporateNumber = /^\d{13}$/.test(digits);

    const path = isCorporateNumber
      ? `/num?id=${encodeURIComponent(id)}&number=${encodeURIComponent(digits)}&type=12`
      : // mode=2 is partial match; `target=1` keeps it to the primary trade name.
        `/name?id=${encodeURIComponent(id)}&name=${encodeURIComponent(q)}&type=12&mode=2&target=1`;

    const rows = await ntaGet(path);

    // The NTA returns one row per historical revision. `latest=1` is the current
    // one; without this filter a renamed company appears several times and an old
    // name can win. Fall back to all rows when the flag is absent.
    const latest = rows.filter(r => (r.latest || "").trim() === "1");
    const chosen = latest.length ? latest : rows;

    const seen = new Set<string>();
    const out: RegistryEntity[] = [];
    for (const row of chosen) {
      const mapped = mapNtaCorporation(row);
      if (!mapped || seen.has(mapped.registryNumber)) continue;
      seen.add(mapped.registryNumber);
      out.push(mapped);
      if (out.length >= limit) break;
    }
    return out;
  },
};

export const japanHelpers = { mapNtaCorporation, CLOSE_CAUSE, PROCESS_LABEL, KIND_LABEL };

