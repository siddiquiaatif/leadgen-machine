import { requireProvenance } from "./provenance";
import {
  type EntityStatus,
  type OfficerCurrency,
  type RegistryAdapter,
  type RegistryEntity,
  type RegistryOfficer,
} from "./types";

/* ------------------------------------------------------------------ *
 * Norway — Brønnøysundregistrene, Enhetsregisteret
 *
 * Endpoints (both keyless, verified live 02 Aug 2026):
 *   search  GET /enhetsregisteret/api/enheter?navn=<name>&size=<n>
 *   roles   GET /enhetsregisteret/api/enheter/<orgnr>/roller
 *
 * Licence: NLOD 2.0. Attribution required.
 *
 * Two things make Norway unusually good and one makes it unusual:
 *
 * 1. `historiskeNavn` gives the full former-name chain with from/to dates, so a
 *    stale CSV name can still be matched — and we can say WHICH old name hit.
 * 2. `/roller` publishes real officer roles (DAGL = Daglig leder / MD,
 *    LEDE = board chair, MEDL = board member) with first/last names.
 * 3. It publishes each officer's full DATE of birth, not just the year. That is
 *    more personal data than we need, so we deliberately reduce it to the birth
 *    year before it ever leaves this adapter. Collecting less is the point.
 * ------------------------------------------------------------------ */

const BASE = "https://data.brreg.no/enhetsregisteret/api/enheter";
const SOURCE = "Brønnøysundregistrene — Enhetsregisteret (Norway)";

/** Role group codes we ask for by name; anything else is passed through verbatim. */
interface NoRoleType {
  kode?: string;
  beskrivelse?: string;
}

interface NoRolePerson {
  fodselsdato?: string;
  navn?: { fornavn?: string; mellomnavn?: string; etternavn?: string };
  erDoed?: boolean;
}

interface NoRole {
  type?: NoRoleType;
  person?: NoRolePerson;
  enhet?: { organisasjonsnummer?: string; navn?: string[] };
  fratraadt?: boolean;
  avregistrert?: boolean;
  rekkefolge?: number;
}

interface NoRoleGroup {
  type?: NoRoleType;
  sistEndret?: string;
  roller?: NoRole[];
}

interface NoAddress {
  land?: string;
  landkode?: string;
  postnummer?: string;
  poststed?: string;
  adresse?: string[];
  kommune?: string;
  kommunenummer?: string;
}

interface NoUnit {
  organisasjonsnummer?: string;
  navn?: string;
  organisasjonsform?: { kode?: string; beskrivelse?: string };
  historiskeNavn?: { navn?: string; fraDato?: string; tilDato?: string }[];
  hjemmeside?: string;
  postadresse?: NoAddress;
  forretningsadresse?: NoAddress;
  registreringsdatoEnhetsregisteret?: string;
  stiftelsesdato?: string;
  naeringskode1?: { kode?: string; beskrivelse?: string };
  naeringskode2?: { kode?: string; beskrivelse?: string };
  naeringskode3?: { kode?: string; beskrivelse?: string };
  antallAnsatte?: number;
  harRegistrertAntallAnsatte?: boolean;
  registrertIMvaregisteret?: boolean;
  konkurs?: boolean;
  underAvvikling?: boolean;
  underTvangsavviklingEllerTvangsopplosning?: boolean;
  slettedato?: string;
  telefon?: string;
}

/**
 * Map Norway's several independent boolean flags to one status.
 *
 * Order matters: a deleted unit is dissolved regardless of the other flags,
 * and bankruptcy outranks voluntary winding-up. We keep the verbatim flag in
 * `statusRaw` so the UI never has to trust this mapping blindly.
 */
export function mapNorwayStatus(u: NoUnit): { status: EntityStatus; raw?: string } {
  if (u.slettedato) return { status: "dissolved", raw: `Deleted from register on ${u.slettedato} (slettedato)` };
  if (u.konkurs) return { status: "liquidation", raw: "Bankruptcy registered (konkurs=true)" };
  if (u.underTvangsavviklingEllerTvangsopplosning) {
    return { status: "liquidation", raw: "Compulsory liquidation or dissolution (underTvangsavviklingEllerTvangsopplosning=true)" };
  }
  if (u.underAvvikling) return { status: "liquidation", raw: "Under voluntary winding-up (underAvvikling=true)" };
  return { status: "active", raw: "No bankruptcy, liquidation or deletion flag set" };
}

/** Reduce a full date of birth to a year — see the data-minimisation note above. */
export function birthYearOnly(fodselsdato?: string): string | undefined {
  if (!fodselsdato) return undefined;
  const m = /^(\d{4})/.exec(fodselsdato.trim());
  return m ? m[1] : undefined;
}

function formatAddress(a?: NoAddress): string | undefined {
  if (!a) return undefined;
  const lines = (a.adresse || []).filter(Boolean).join(", ");
  const parts = [lines, a.postnummer, a.poststed].filter(Boolean);
  return parts.length ? parts.join(" ").replace(/\s+/g, " ").trim() : undefined;
}

function mapRole(r: NoRole, groupLabel?: string): RegistryOfficer | undefined {
  // Corporate role-holders appear as `enhet` rather than `person`.
  if (r.enhet) {
    const name = (r.enhet.navn || []).filter(Boolean).join(" ").trim();
    if (!name) return undefined;
    return {
      name,
      role: r.type?.beskrivelse || groupLabel || undefined,
      isCurrent: !r.fratraadt && !r.avregistrert,
      isCorporate: true,
      officerNumber: r.enhet.organisasjonsnummer || undefined,
    };
  }
  const n = r.person?.navn;
  const name = [n?.fornavn, n?.mellomnavn, n?.etternavn].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  if (!name) return undefined;
  return {
    name,
    role: r.type?.beskrivelse || groupLabel || undefined,
    isCurrent: !r.fratraadt && !r.avregistrert,
    isCorporate: false,
    // Deliberately year-only; the register publishes the full date.
    birthYear: birthYearOnly(r.person?.fodselsdato),
  };
}

export function mapNorwayRoles(groups: NoRoleGroup[]): RegistryOfficer[] {
  const out: RegistryOfficer[] = [];
  for (const g of groups || []) {
    for (const r of g.roller || []) {
      const mapped = mapRole(r, g.type?.beskrivelse);
      if (mapped) out.push(mapped);
    }
  }
  return out;
}

/**
 * Find whether the query matched a former name rather than the current one,
 * so the UI can say "matched former name X (used until 2018)".
 */
export function matchedFormerName(u: NoUnit, query: string): string | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  const current = (u.navn || "").toLowerCase();
  if (current.includes(q)) return undefined;
  for (const h of u.historiskeNavn || []) {
    if ((h.navn || "").toLowerCase().includes(q)) return h.navn;
  }
  return undefined;
}

export function mapNorwayUnit(u: NoUnit, query = ""): RegistryEntity | undefined {
  const orgnr = (u.organisasjonsnummer || "").trim();
  const legalName = (u.navn || "").trim();
  if (!orgnr || !legalName) return undefined;

  const { status, raw } = mapNorwayStatus(u);
  const prov = requireProvenance("NO");

  const codes = [u.naeringskode1, u.naeringskode2, u.naeringskode3]
    .filter(c => c?.kode)
    .map(c => `NACE ${c!.kode}${c!.beskrivelse ? ` — ${c!.beskrivelse}` : ""}`);

  const biz = u.forretningsadresse || u.postadresse;

  return {
    jurisdiction: "NO",
    registryNumber: orgnr,
    legalName,
    status,
    statusRaw: raw,
    incorporationDate: u.stiftelsesdato || u.registreringsdatoEnhetsregisteret || undefined,
    dissolutionDate: u.slettedato || undefined,
    registeredAddress: formatAddress(biz),
    postalCode: biz?.postnummer || undefined,
    region: biz?.kommune || undefined,
    activityCodes: codes.length ? codes : undefined,
    // Norway publishes an exact headcount, not a band — label it as filed.
    employeeBand: u.harRegistrertAntallAnsatte && typeof u.antallAnsatte === "number"
      ? `${u.antallAnsatte.toLocaleString("en-US")} employees (filed)`
      : undefined,
    sizeCategory: u.organisasjonsform?.beskrivelse || undefined,
    vatNumber: u.registrertIMvaregisteret ? `NO${orgnr}MVA` : undefined,
    formerNames: (u.historiskeNavn || [])
      .filter(h => h.navn)
      .map(h => ({ name: h.navn!, from: h.fraDato, to: h.tilDato })),
    matchedFormerName: matchedFormerName(u, query),
    // NLOD is `partial`: sole proprietorships may be marketing-restricted.
    suppressed: u.organisasjonsform?.kode === "ENK",
    suppressionReason:
      u.organisasjonsform?.kode === "ENK"
        ? "Sole proprietorship (ENK): the proprietor is a natural person, so outbound is treated as restricted."
        : undefined,
    sourceRegister: prov.register,
    officers: [],
    // Roles carry `fratraadt`, so departed officers are identifiable.
    officerCurrency: "resignations_published" as OfficerCurrency,
    rawPayload: u,
  };
}

async function fetchRoles(orgnr: string): Promise<RegistryOfficer[]> {
  try {
    const res = await fetch(`${BASE}/${encodeURIComponent(orgnr)}/roller`, {
      headers: { accept: "application/json", "user-agent": "LEADLINE/1.0" },
      signal: AbortSignal.timeout(15_000),
    });
    // A missing role document is normal for some unit types — not an error.
    if (!res.ok) return [];
    const body = (await res.json()) as { rollegrupper?: NoRoleGroup[] };
    return mapNorwayRoles(body.rollegrupper || []);
  } catch {
    // Never let an officer-lookup failure lose an otherwise good company match.
    return [];
  }
}

export const norwayAdapter: RegistryAdapter = {
  jurisdiction: "NO",
  sourceRegister: SOURCE,
  isAvailable: () => true,
  unavailableReason: () => undefined,

  async search(query, opts) {
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 25);

    const params = new URLSearchParams({ navn: q, size: String(limit) });
    if (opts?.region) {
      /*
       * `kommune` is NOT a supported parameter — Brreg answers HTTP 400 with
       * "'kommune' er ikke et støttet parameter". The supported filters are the
       * numeric municipality code and the dotted address paths, so branch on
       * whatever the caller actually gave us (city name vs. code).
       */
      const region = opts.region.trim();
      if (/^\d{3,4}$/.test(region)) {
        params.set("kommunenummer", region);
      } else {
        params.set("forretningsadresse.kommune", region.toUpperCase());
      }
    }

    const res = await fetch(`${BASE}?${params.toString()}`, {
      headers: { accept: "application/json", "user-agent": "LEADLINE/1.0" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Norway registry search failed: HTTP ${res.status}`);

    const body = (await res.json()) as { _embedded?: { enheter?: NoUnit[] } };
    const units = body._embedded?.enheter || [];
    const entities = units
      .map(u => mapNorwayUnit(u, q))
      .filter((e): e is RegistryEntity => !!e);

    /*
     * Officers need one extra request per company. Fetching them for a whole
     * result page would mean 25 sequential calls inside a 180 s budget, so we
     * enrich only the top few matches — which is all the UI shows expanded.
     */
    const ENRICH = 3;
    await Promise.all(
      entities.slice(0, ENRICH).map(async e => {
        e.officers = await fetchRoles(e.registryNumber);
      }),
    );

    return entities;
  },
};

export const norwayHelpers = { mapNorwayStatus, mapNorwayRoles, birthYearOnly, matchedFormerName, formatAddress };
