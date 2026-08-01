import { requireProvenance } from "./provenance";
import {
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
} from "./types";

/* ------------------------------------------------------------------ *
 * Czech Republic — ARES (Ministry of Finance) / Registr ekonomických subjektů
 *
 * Endpoint (keyless, verified live 02 Aug 2026):
 *   POST https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/vyhledat
 *   body { "obchodniJmeno": "<name>", "pocet": <n>, "start": 0 }
 *
 * NOTE ON THE PATH: the endpoint published in the original brief
 * (/ekonomicke-subjekty/rest/ekonomicke-subjekty/vyhledat) returns HTTP 404.
 * The working base is `/ekonomicke-subjekty-v-be/rest/`, confirmed against the
 * live service and its OpenAPI document. Recorded here so nobody "fixes" this
 * back to the broken path.
 *
 * Licence: CC BY 4.0 — commercial reuse permitted with attribution.
 *
 * ARES publishes no officers in this endpoint (the courts register, VR, holds
 * them separately), and it exposes no dissolution flag in the search payload,
 * so status is reported conservatively.
 * ------------------------------------------------------------------ */

const SEARCH_URL = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/vyhledat";
const SOURCE = "ARES — Registr ekonomických subjektů (Czech Republic)";

/** Czech legal-form codes (pravniForma) seen most often. */
const LEGAL_FORMS: Record<string, string> = {
  "101": "Sole trader (fyzická osoba podnikající)",
  "111": "General partnership (veřejná obchodní společnost)",
  "112": "Limited partnership (komanditní společnost)",
  "121": "Joint-stock company (akciová společnost)",
  "113": "Limited liability company (společnost s ručením omezeným)",
  "205": "Cooperative (družstvo)",
  "301": "State enterprise (státní podnik)",
  "331": "Contributory organisation (příspěvková organizace)",
  "421": "Branch of a foreign entity",
  "706": "Association (spolek)",
  "801": "Municipality (obec)",
};

interface CzSidlo {
  kodStatu?: string;
  nazevStatu?: string;
  nazevKraje?: string;
  nazevOkresu?: string;
  nazevObce?: string;
  nazevUlice?: string;
  cisloDomovni?: number;
  cisloOrientacni?: number;
  psc?: number;
  textovaAdresa?: string;
}

interface CzSubject {
  ico?: string;
  obchodniJmeno?: string;
  sidlo?: CzSidlo;
  pravniForma?: string;
  financniUrad?: string;
  datumVzniku?: string;
  datumZanik?: string;
  datumAktualizace?: string;
  dic?: string;
  czNace?: string[];
  czNace2008?: string[];
  seznamRegistraci?: Record<string, string>;
}

/**
 * ARES reports per-source registration states in `seznamRegistraci`
 * (e.g. stavZdrojeVr = "AKTIVNI" | "ZANIKLY" | "NEEXISTUJE").
 * We read the trade register (Vr) and the tax register (Rzp/Dph) states
 * rather than assuming any company returned by search is live.
 */

/**
 * Human labels for the ARES source registers we surface. Anything not listed is
 * deliberately omitted from the headline status: dumping all 16 `stavZdroje*`
 * keys is unreadable and mixes AKTIVNI with ZANIKLY, which reads as
 * self-contradictory to a user.
 */
const CZ_SOURCE_LABELS: Record<string, string> = {
  stavZdrojeVr: "commercial register",
  stavZdrojeRes: "statistical register",
  stavZdrojeRzp: "trade register",
  stavZdrojeDph: "VAT register",
  stavZdrojeRos: "register of economic subjects",
};

/** "commercial register, VAT register" — only the sources that are AKTIVNI. */
function activeSourceSummary(reg: Record<string, string>): string {
  const named = Object.entries(reg)
    .filter(([k, v]) => v === "AKTIVNI" && CZ_SOURCE_LABELS[k])
    .map(([k]) => CZ_SOURCE_LABELS[k]);
  return named.join(", ");
}

export function mapCzechStatus(s: CzSubject): { status: EntityStatus; raw?: string } {
  if (s.datumZanik) return { status: "dissolved", raw: `Ceased on ${s.datumZanik} (datumZanik)` };

  const reg = s.seznamRegistraci || {};
  const anyActive = Object.values(reg).some(v => v === "AKTIVNI");
  const anyCeased = Object.values(reg).some(v => v === "ZANIKLY");

  if (anyActive) {
    const named = activeSourceSummary(reg);
    return {
      status: "active",
      raw: named ? `Active (${named})` : "Active in at least one source register",
    };
  }
  if (anyCeased) return { status: "dissolved", raw: "Ceased in all source registers" };
  return { status: "unknown", raw: "No source-register state published" };
}

function formatCzechAddress(s?: CzSidlo): string | undefined {
  if (!s) return undefined;
  if (s.textovaAdresa?.trim()) return s.textovaAdresa.trim();
  const street = [s.nazevUlice, s.cisloDomovni].filter(Boolean).join(" ");
  return [street, s.psc ? String(s.psc) : "", s.nazevObce].filter(Boolean).join(", ") || undefined;
}

export function mapCzechSubject(s: CzSubject): RegistryEntity | undefined {
  const ico = (s.ico || "").trim();
  const legalName = (s.obchodniJmeno || "").trim();
  if (!ico || !legalName) return undefined;

  const prov = requireProvenance("CZ");
  const { status, raw } = mapCzechStatus(s);

  const nace = (s.czNace2008 || s.czNace || []).slice(0, 6).map(c => `NACE ${c}`);

  return {
    jurisdiction: "CZ",
    registryNumber: ico,
    legalName,
    status,
    statusRaw: raw,
    incorporationDate: s.datumVzniku || undefined,
    dissolutionDate: s.datumZanik || undefined,
    registeredAddress: formatCzechAddress(s.sidlo),
    postalCode: s.sidlo?.psc ? String(s.sidlo.psc) : undefined,
    region: [s.sidlo?.nazevObce, s.sidlo?.nazevKraje].filter(Boolean).join(", ") || undefined,
    activityCodes: nace.length ? nace : undefined,
    sizeCategory: s.pravniForma ? LEGAL_FORMS[s.pravniForma] || `Legal form code ${s.pravniForma}` : undefined,
    vatNumber: s.dic || undefined,
    sourceRegister: prov.register,
    sourceAsOf: s.datumAktualizace || undefined,
    // ARES search does not return officers; they live in the courts register (VR).
    officers: [],
    officerCurrency: "current_only",
    rawPayload: s,
  };
}

export const czechAdapter: RegistryAdapter = {
  jurisdiction: "CZ",
  sourceRegister: SOURCE,
  isAvailable: () => true,
  unavailableReason: () => undefined,

  async search(query, opts) {
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 25);

    // An 8-digit IČO is an identifier, so search by it directly.
    const isIco = /^\d{8}$/.test(q);
    const body: Record<string, unknown> = isIco
      ? { ico: [q], pocet: limit, start: 0 }
      : { obchodniJmeno: q, pocet: limit, start: 0 };

    const res = await fetch(SEARCH_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "user-agent": "LEADLINE/1.0",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Czech ARES search failed: HTTP ${res.status}`);

    const payload = (await res.json()) as { ekonomickeSubjekty?: CzSubject[]; pocetCelkem?: number };
    return (payload.ekonomickeSubjekty || [])
      .map(mapCzechSubject)
      .filter((e): e is RegistryEntity => !!e);
  },
};

export const czechHelpers = { mapCzechStatus, formatCzechAddress, LEGAL_FORMS };
