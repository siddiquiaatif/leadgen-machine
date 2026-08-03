import {
  normalizeCompanyName,
  seniorityRank,
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
  type RegistryOfficer,
} from "./types";

/* ------------------------------------------------------------------ *
 * France — annuaire-entreprises (INSEE Sirene + RNE)
 *
 * Endpoint: https://recherche-entreprises.api.gouv.fr/search
 * No API key. Licence Ouverte v2.0. Verified live 1 Aug 2026.
 *
 * Officer currency: the RNE publishes only PRESENT officers — there is no
 * resignation-date field at all. So the list is current as of
 * date_mise_a_jour_rne and every returned officer is treated as current.
 * ------------------------------------------------------------------ */

const BASE = "https://recherche-entreprises.api.gouv.fr/search";
const SOURCE = "INSEE Sirene / RNE (France)";

/** INSEE employee-band codes → human ranges. Bands are codes, not counts. */
const EFFECTIF_BANDS: Record<string, string> = {
  NN: "Not declared",
  "00": "0 employees",
  "01": "1–2 employees",
  "02": "3–5 employees",
  "03": "6–9 employees",
  "11": "10–19 employees",
  "12": "20–49 employees",
  "21": "50–99 employees",
  "22": "100–199 employees",
  "31": "200–249 employees",
  "32": "250–499 employees",
  "41": "500–999 employees",
  "42": "1,000–1,999 employees",
  "51": "2,000–4,999 employees",
  "52": "5,000–9,999 employees",
  "53": "10,000+ employees",
};

const SIZE_CATEGORIES: Record<string, string> = {
  PME: "SME (<250 staff)",
  ETI: "Mid-cap (250–4,999 staff)",
  GE: "Large enterprise (5,000+ staff)",
};

interface FrOfficer {
  nom?: string;
  prenoms?: string;
  denomination?: string;
  qualite?: string;
  annee_de_naissance?: string;
  nationalite?: string | null;
  type_dirigeant?: string;
  siren?: string;
}

interface FrSiege {
  adresse?: string;
  code_postal?: string;
  libelle_commune?: string;
  departement?: string;
  latitude?: string;
  longitude?: string;
}

interface FrResult {
  siren?: string;
  nom_complet?: string;
  nom_raison_sociale?: string;
  etat_administratif?: string;
  date_creation?: string;
  date_fermeture?: string | null;
  date_mise_a_jour?: string;
  date_mise_a_jour_rne?: string;
  activite_principale?: string;
  categorie_entreprise?: string;
  tranche_effectif_salarie?: string;
  tva?: string[] | null;
  finances?: Record<string, { ca?: number; resultat_net?: number }> | null;
  siege?: FrSiege | null;
  dirigeants?: FrOfficer[] | null;
}

/** Map INSEE administrative state to our common vocabulary. */
function mapStatus(etat?: string): { status: EntityStatus; raw?: string } {
  if (etat === "A") return { status: "active", raw: "Active (etat_administratif=A)" };
  if (etat === "C") return { status: "dissolved", raw: "Ceased (etat_administratif=C)" };
  return { status: "unknown", raw: etat ? `Unrecognised state: ${etat}` : undefined };
}

/** Format the most recent filed revenue, when the company files accounts. */
function latestRevenue(finances?: FrResult["finances"]): string | undefined {
  if (!finances) return undefined;
  const years = Object.keys(finances).sort().reverse();
  for (const y of years) {
    const ca = finances[y]?.ca;
    if (typeof ca === "number" && ca > 0) {
      return `EUR ${ca.toLocaleString("en-US")} (FY ${y}, filed)`;
    }
  }
  return undefined;
}

function mapOfficer(o: FrOfficer): RegistryOfficer | undefined {
  const isCorporate = (o.type_dirigeant || "").toLowerCase().includes("morale") || !!o.denomination;
  const name = isCorporate
    ? (o.denomination || "").trim()
    : [o.prenoms, o.nom].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  if (!name) return undefined;
  return {
    name,
    role: (o.qualite || "").trim() || undefined,
    // The RNE lists present officers only — no resignation field exists.
    isCurrent: true,
    isCorporate,
    birthYear: o.annee_de_naissance || undefined,
    nationality: o.nationalite || undefined,
  };
}

export function mapFranceResult(r: FrResult): RegistryEntity | undefined {
  const siren = (r.siren || "").trim();
  const legalName = (r.nom_complet || r.nom_raison_sociale || "").trim();
  if (!siren || !legalName) return undefined;

  const { status, raw } = mapStatus(r.etat_administratif);
  const siege = r.siege || {};
  const officers = (r.dirigeants || [])
    .map(mapOfficer)
    .filter((o): o is RegistryOfficer => !!o);

  const region = [siege.libelle_commune, siege.departement ? `Dept ${siege.departement}` : ""]
    .filter(Boolean)
    .join(", ") || undefined;

  return {
    jurisdiction: "FR",
    registryNumber: siren,
    legalName,
    status,
    statusRaw: raw,
    incorporationDate: r.date_creation || undefined,
    dissolutionDate: r.date_fermeture || undefined,
    registeredAddress: siege.adresse || undefined,
    postalCode: siege.code_postal || undefined,
    region,
    activityCodes: r.activite_principale ? [`NAF ${r.activite_principale}`] : undefined,
    employeeBand: r.tranche_effectif_salarie
      ? EFFECTIF_BANDS[r.tranche_effectif_salarie] || `Code ${r.tranche_effectif_salarie}`
      : undefined,
    sizeCategory: r.categorie_entreprise
      ? SIZE_CATEGORIES[r.categorie_entreprise] || r.categorie_entreprise
      : undefined,
    reportedRevenue: latestRevenue(r.finances),
    vatNumber: (r.tva && r.tva[0]) || undefined,
    latitude: siege.latitude || undefined,
    longitude: siege.longitude || undefined,
    sourceRegister: SOURCE,
    // Prefer the RNE stamp for officer freshness, else the overall update stamp.
    sourceAsOf: r.date_mise_a_jour_rne || r.date_mise_a_jour || undefined,
    officers,
    officerCurrency: "current_only",
    rawPayload: r,
  };
}

export const franceAdapter: RegistryAdapter = {
  jurisdiction: "FR",
  sourceRegister: SOURCE,
  isAvailable: () => true,
  unavailableReason: () => undefined,

  async search(query, opts) {
    const q = (query || "").trim();
    if (!q) return [];
    // A bare SIREN in `q` is resolved by the API to exactly that legal unit —
    // probed 04 Aug 2026: q=552032534 returns 1 result, DANONE. So the GLEIF
    // by-number route needs no separate branch here, but it is relied upon, so
    // it is stated rather than left as an accident.
    const params = new URLSearchParams({
      q,
      per_page: String(Math.min(Math.max(opts?.limit ?? 10, 1), 25)),
    });
    if (opts?.region) params.set("departement", opts.region);

    const res = await fetch(`${BASE}?${params.toString()}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`France registry search failed: HTTP ${res.status}`);
    }
    const body = (await res.json()) as { results?: FrResult[] };
    return (body.results || [])
      .map(mapFranceResult)
      .filter((e): e is RegistryEntity => !!e);
  },
};

/** Exposed for tests and for the resolution layer. */
export const franceHelpers = { EFFECTIF_BANDS, mapStatus, latestRevenue, normalizeCompanyName, seniorityRank };
