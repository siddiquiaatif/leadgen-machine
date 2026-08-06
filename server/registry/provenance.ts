/* ==================================================================== *
 * Registry provenance & licence metadata — all 19 target jurisdictions.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The number that decides whether this product is sellable is not how many
 * companies we can find — it is how many we may LAWFULLY use for outbound,
 * and whether we can prove, per field, where each one came from.
 *
 * So every jurisdiction declares its licence and its marketing status here,
 * in ONE place, as data. Nothing downstream is allowed to infer these values.
 * If a register is not listed here, it cannot be queried at all (see
 * `requireProvenance`), which makes "we forgot the licence" a startup-time
 * failure rather than a silent compliance breach.
 *
 * Sources: each entry's `licenceUrl` is the licence the register itself
 * publishes its open data under. Endpoint reachability was probed with plain
 * curl from this sandbox on 02 Aug 2026 — see
 * docs/registry-probe-results-2026-08-02.md for the raw evidence.
 * ==================================================================== */

/** Every jurisdiction in the 19-registry programme, live or not yet built. */
export type ProvJurisdiction =
  | "BR" | "FR" | "AU" | "CZ" | "JP" | "GB" | "ES" | "IN" | "NL"
  | "DK" | "CA" | "SG" | "SE" | "NO" | "BE" | "NZ" | "FI" | "LV" | "EE"
  | "WD"
  | "US";

/**
 * Whether the licence permits using these records for outbound marketing.
 * - `ok`         — licence permits commercial reuse including direct marketing.
 * - `prohibited` — the register or its licence explicitly bars marketing use.
 * - `partial`    — permitted except for records the register flags as protected.
 * - `unclear`    — licence is silent; treated as NOT marketable until confirmed in writing.
 *
 * `unclear` deliberately behaves like `prohibited` at the gate. Ambiguity is
 * not permission.
 */
export type MarketingStatus = "ok" | "prohibited" | "partial" | "unclear";

/**
 * What the register's published entity count actually counts.
 * `active` = live entities only. `cumulative` = includes dissolved/historic.
 * Mixing these up is how vendors overstate coverage by 2–3x.
 */
export type CountBasis = "active" | "cumulative";

/**
 * Whether the open dataset carries enough to identify and contact a company.
 * `low_utility` means the register publishes the row but anonymises the parts
 * that make it useful (the Netherlands KVK open set is the canonical example:
 * no company name, no full address).
 */
export type DataUtility = "full" | "low_utility";

/** How this jurisdiction can be queried from THIS application. */
export type AccessMode =
  /** Live keyless name search, verified working. */
  | "live_name_search"
  /** Live lookup, but only by registry number — no name search exists. */
  | "live_number_only"
  /** Only a bulk file download exists; needs a warehouse, not a web request. */
  | "bulk_only"
  /** An API exists but requires credentials we do not hold. */
  | "credentials_required"
  /** Reachable in principle but actively blocked from this environment. */
  | "blocked";

export interface RegistryProvenance {
  jurisdiction: ProvJurisdiction;
  country: string;
  /** The official register's name, as it should appear in attribution. */
  register: string;
  licence: string;
  licenceUrl: string;
  /** Verbatim attribution string to display wherever this data is shown. */
  attribution: string;
  marketingStatus: MarketingStatus;
  /** Why the marketing status is what it is — shown to the user, not just logged. */
  marketingBasis: string;
  countBasis: CountBasis;
  dataUtility: DataUtility;
  /** Whether the register publishes officer/director names in its open data. */
  publishesOfficers: boolean;
  /** Whether the register lets a person suppress their details from publication. */
  supportsSuppression: boolean;
  accessMode: AccessMode;
  /** Human explanation when accessMode is not live_name_search. */
  accessNote?: string;
  /** Published entity count on the stated basis, for honest coverage claims. */
  entityCount: number;
  refreshCadence: "daily" | "weekly" | "monthly" | "quarterly";
}

/* ------------------------------------------------------------------ *
 * The register.
 *
 * Ordered by entity count, descending, matching the build prompt's table.
 * ------------------------------------------------------------------ */
export const REGISTRY_PROVENANCE: Record<ProvJurisdiction, RegistryProvenance> = {
  BR: {
    jurisdiction: "BR",
    country: "Brazil",
    register: "Receita Federal do Brasil — CNPJ",
    licence: "Creative Commons Attribution",
    licenceUrl: "https://dados.gov.br/dados/conjuntos-dados/cadastro-nacional-da-pessoa-juridica---cnpj",
    attribution: "Source: Receita Federal do Brasil, CNPJ open data (CC BY).",
    marketingStatus: "ok",
    marketingBasis: "CC BY permits commercial reuse; RFB imposes no marketing restriction on the open CNPJ set.",
    countBasis: "active",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: false,
    accessMode: "live_number_only",
    accessNote:
      "Only lookup by CNPJ number is available keyless (via the BrasilAPI mirror). " +
      "There is no keyless name search, and the official dados.gov.br API returns 401 without a registered key.",
    entityCount: 25_200_000,
    refreshCadence: "monthly",
  },

  FR: {
    jurisdiction: "FR",
    country: "France",
    register: "INSEE Sirene / Registre National des Entreprises (RNE)",
    licence: "Licence Ouverte v2.0 / Licence INPI",
    licenceUrl: "https://www.etalab.gouv.fr/licence-ouverte-open-licence/",
    attribution: "Source: INSEE Sirene / RNE (France), Licence Ouverte v2.0.",
    marketingStatus: "prohibited",
    marketingBasis:
      "INSEE requires that Sirene data not be used for commercial prospecting directed at the " +
      "entities themselves, and honours the opposition register. Use for verification only.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: true,
    accessMode: "live_name_search",
    entityCount: 25_000_000,
    refreshCadence: "daily",
  },

  AU: {
    jurisdiction: "AU",
    country: "Australia",
    register: "ASIC Companies Register / Australian Business Register (ABR)",
    licence: "CC BY 3.0 AU",
    licenceUrl: "https://creativecommons.org/licenses/by/3.0/au/",
    attribution: "Source: Australian Business Register / ASIC, CC BY 3.0 AU.",
    marketingStatus: "unclear",
    marketingBasis:
      "CC BY 3.0 AU permits commercial reuse, but the ABR web-services terms restrict use to " +
      "verifying business details. Written clarification requested; treated as not marketable meanwhile.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "credentials_required",
    accessNote:
      "ABR name search requires a free registered GUID. Probed without one: returns " +
      '"The GUID entered is not recognised as a Registered Party" — with HTTP 200, so the adapter ' +
      "must inspect the payload's Message field rather than the status code. Responses are JSONP.",
    entityCount: 11_700_000,
    refreshCadence: "weekly",
  },

  CZ: {
    jurisdiction: "CZ",
    country: "Czech Republic",
    register: "ARES / Registr ekonomických subjektů (CZSO)",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "Source: ARES, Ministry of Finance of the Czech Republic, CC BY 4.0.",
    marketingStatus: "ok",
    marketingBasis: "CC BY 4.0 permits commercial reuse with attribution; no marketing carve-out.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "live_name_search",
    entityCount: 8_107_242,
    refreshCadence: "monthly",
  },

  JP: {
    jurisdiction: "JP",
    country: "Japan",
    register: "National Tax Agency — Corporate Number Publication Site",
    licence: "Japan Public Data License 1.0",
    licenceUrl: "https://www.houjin-bangou.nta.go.jp/",
    attribution: "Source: National Tax Agency Corporate Number Publication Site (Japan).",
    marketingStatus: "ok",
    marketingBasis: "Public Data License 1.0 permits commercial reuse including redistribution.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "credentials_required",
    accessNote:
      "The NTA Web-API requires a free application ID. Probed without one: HTTP 404 on both " +
      "/4/name and /4/num. Bulk ZIP download is available but is warehouse work, not a live lookup.",
    entityCount: 8_000_000,
    refreshCadence: "monthly",
  },

  GB: {
    jurisdiction: "GB",
    country: "United Kingdom",
    register: "Companies House",
    licence: "Open Government Licence v3.0",
    licenceUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    attribution: "Source: Companies House, contains public sector information licensed under the OGL v3.0.",
    marketingStatus: "unclear",
    marketingBasis:
      "OGL v3.0 permits commercial reuse, but Companies House states its data should not be taken " +
      "as verified or validated, and its API terms discourage bulk marketing use. Clarification requested.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: true,
    accessMode: "live_name_search",
    entityCount: 5_479_045,
    refreshCadence: "monthly",
  },

  ES: {
    jurisdiction: "ES",
    country: "Spain",
    register: "Registro Mercantil (Colegio de Registradores)",
    licence: "ODbL 1.0",
    licenceUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
    attribution: "Source: Colegio de Registradores de España, Registro Mercantil (ODbL 1.0).",
    marketingStatus: "unclear",
    marketingBasis: "ODbL permits reuse with share-alike, but the Registro Mercantil's own terms are unclear on marketing.",
    countBasis: "active",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: true,
    accessMode: "blocked",
    accessNote:
      "opendata.registradores.org rejects requests from this environment at the WAF " +
      '("Request Rejected" with a support ID). Datacentre IPs appear to be blocked.',
    entityCount: 3_250_000,
    refreshCadence: "quarterly",
  },

  IN: {
    jurisdiction: "IN",
    country: "India",
    register: "Ministry of Corporate Affairs (MCA)",
    licence: "Government Open Data License – India (GODL)",
    licenceUrl: "https://data.gov.in/government-open-data-license-india",
    attribution: "Source: Ministry of Corporate Affairs, Government of India (GODL-India).",
    marketingStatus: "unclear",
    marketingBasis:
      "GODL-India permits commercial reuse, but MCA publishes registered email addresses without " +
      "consent to marketing, and India's DPDP Act 2023 constrains use of personal contact data.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "live_name_search",
    accessNote:
      "Implemented against the MCA master-data snapshot dated 2021-03-31, not a live register. " +
      "Entities incorporated or renamed after that date will not be found.",
    entityCount: 3_146_557,
    refreshCadence: "monthly",
  },

  NL: {
    jurisdiction: "NL",
    country: "Netherlands",
    register: "KVK Handelsregister (open data set)",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "Source: KVK Handelsregister open data set (CC BY 4.0).",
    marketingStatus: "ok",
    marketingBasis: "CC BY 4.0 permits commercial reuse of the open set with attribution.",
    countBasis: "active",
    dataUtility: "low_utility",
    publishesOfficers: false,
    supportsSuppression: true,
    accessMode: "bulk_only",
    accessNote:
      "The KVK open set is heavily anonymised: no company name, no full address — only registration " +
      "date, legal form, activity codes and the first two postcode digits. Legally clean but " +
      "commercially near-useless, hence dataUtility = low_utility.",
    entityCount: 2_599_668,
    refreshCadence: "daily",
  },

  DK: {
    jurisdiction: "DK",
    country: "Denmark",
    register: "Det Centrale Virksomhedsregister (CVR)",
    licence: "CC BY 4.0",
    licenceUrl: "https://datafordeler.dk/",
    attribution: "Source: Det Centrale Virksomhedsregister (CVR), Denmark (CC BY 4.0).",
    marketingStatus: "partial",
    marketingBasis:
      "CVR permits reuse, but company owners may set advertising protection (Reklamebeskyttelse). " +
      "Protected records carry a `protected` flag and must be excluded from outbound.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: true,
    accessMode: "bulk_only",
    accessNote:
      "Official Datafordeler CVR access requires registration. A keyless third-party mirror " +
      "(cvrapi.dk) responds and exposes the `protected` suppression flag, but its terms of service " +
      "must be cleared before production use, so it is not wired in as an official source.",
    entityCount: 2_154_103,
    refreshCadence: "daily",
  },

  CA: {
    jurisdiction: "CA",
    country: "Canada",
    register: "Corporations Canada (ISED)",
    licence: "Open Government Licence – Canada",
    licenceUrl: "https://open.canada.ca/en/open-government-licence-canada",
    attribution: "Source: Corporations Canada, Innovation, Science and Economic Development Canada (OGL-Canada).",
    marketingStatus: "ok",
    marketingBasis: "OGL-Canada permits commercial reuse with attribution; no marketing restriction.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: false,
    accessMode: "live_number_only",
    accessNote:
      "The keyless endpoint /cc/lgcy/api/corporations/{number} returns full records including name " +
      "history and status. No name-search path exists: /api/search, /api/fedCorpSearch and " +
      "/api/corporations/search all 302 or report 'could not find corporation search'.",
    entityCount: 1_555_442,
    refreshCadence: "daily",
  },

  SG: {
    jurisdiction: "SG",
    country: "Singapore",
    register: "ACRA — Accounting and Corporate Regulatory Authority",
    licence: "Singapore Open Data Licence v1.0",
    licenceUrl: "https://data.gov.sg/open-data-licence",
    attribution: "Source: ACRA via data.gov.sg, Singapore Open Data Licence v1.0.",
    marketingStatus: "ok",
    marketingBasis: "The Singapore Open Data Licence permits commercial reuse with attribution.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "bulk_only",
    accessNote:
      "data.gov.sg datastore_search responds keyless, but its `q` parameter is full-text across " +
      "every column, so a company-name query returns unrelated entities (searching 'DBS BANK' " +
      "returned 'WOH HENG OIL MILLS'). Entities are split across six child datasets. Usable only " +
      "with client-side name filtering across all six — treated as bulk work, not a live lookup.",
    entityCount: 1_500_000,
    refreshCadence: "monthly",
  },

  SE: {
    jurisdiction: "SE",
    country: "Sweden",
    register: "Bolagsverket",
    licence: "CC0 1.0",
    licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    attribution: "Source: Bolagsverket (Sweden), CC0 1.0 — no rights reserved.",
    marketingStatus: "ok",
    marketingBasis: "CC0 1.0 waives all rights; there is no licence restriction of any kind.",
    countBasis: "active",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: false,
    accessMode: "bulk_only",
    accessNote:
      "Legally the cleanest source in the programme, but Bolagsverket publishes only downloadable " +
      "files — the download page returns HTML that must be scraped for the current file link. " +
      "No per-company search API, so it cannot be a live adapter in this app.",
    entityCount: 1_219_681,
    refreshCadence: "weekly",
  },

  NO: {
    jurisdiction: "NO",
    country: "Norway",
    register: "Brønnøysundregistrene — Enhetsregisteret",
    licence: "NLOD 2.0 (Norwegian Licence for Open Government Data)",
    licenceUrl: "https://data.norge.no/nlod/en/2.0",
    attribution: "Source: Brønnøysundregistrene, Enhetsregisteret (Norway), NLOD 2.0.",
    marketingStatus: "partial",
    marketingBasis:
      "NLOD 2.0 permits commercial reuse. However officer personal identifiers require " +
      "Maskinporten authorisation, so only the openly published role data is taken, and " +
      "sole proprietorships may be marketing-restricted under Norwegian rules.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: false,
    accessMode: "live_name_search",
    entityCount: 1_200_000,
    refreshCadence: "daily",
  },

  BE: {
    jurisdiction: "BE",
    country: "Belgium",
    register: "Crossroads Bank for Enterprises (CBE / KBO)",
    licence: "CBE Open Data Licence",
    licenceUrl:
      "https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse",
    attribution: "Source: Crossroads Bank for Enterprises (KBO/BCE), Belgium.",
    marketingStatus: "prohibited",
    marketingBasis: "The CBE open data licence explicitly forbids use of the data for direct marketing.",
    countBasis: "active",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: true,
    accessMode: "credentials_required",
    accessNote: "CBE open data requires a free registration before the bulk files can be downloaded.",
    entityCount: 1_170_000,
    refreshCadence: "daily",
  },

  NZ: {
    jurisdiction: "NZ",
    country: "New Zealand",
    register: "New Zealand Companies Office / NZBN Register (MBIE)",
    licence: "Bulk Data Access Agreement",
    licenceUrl: "https://www.companiesoffice.govt.nz/data-services/ways-to-get-our-data/",
    attribution: "Source: New Zealand Companies Office (MBIE), under Bulk Data Access Agreement.",
    marketingStatus: "prohibited",
    marketingBasis:
      "The Bulk Data Access Agreement expressly prohibits using the data for marketing or " +
      "for compiling mailing lists.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: true,
    accessMode: "credentials_required",
    accessNote:
      "The NZBN API gateway (api.business.govt.nz/gateway/nzbn/v5) returns HTTP 401 with a JSON " +
      '"missing subscription key" body when unauthenticated — re-probed 04 Aug 2026, correcting an ' +
      "earlier note that recorded 404. The separate Companies Register API needs three-legged OAuth " +
      "and covers only companies you already control, so it is not used.",
    entityCount: 745_169,
    refreshCadence: "monthly",
  },

  FI: {
    jurisdiction: "FI",
    country: "Finland",
    register: "Patentti- ja rekisterihallitus (PRH) / YTJ",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    attribution: "Source: Finnish Patent and Registration Office (PRH) / YTJ, CC BY 4.0.",
    marketingStatus: "prohibited",
    marketingBasis:
      "PRH's open-data terms bar use of the business information service for direct marketing, " +
      "notwithstanding the CC BY licence on the dataset itself. Verification and enrichment only.",
    countBasis: "active",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "live_name_search",
    entityCount: 702_435,
    refreshCadence: "daily",
  },

  LV: {
    jurisdiction: "LV",
    country: "Latvia",
    register: "Uzņēmumu reģistrs",
    licence: "CC0 1.0",
    licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    attribution: "Source: Latvian Register of Enterprises (Uzņēmumu reģistrs), CC0 1.0.",
    marketingStatus: "ok",
    marketingBasis: "CC0 1.0 waives all rights; no restriction on commercial or marketing use.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "bulk_only",
    accessNote:
      "Published only as a single 34 MB CSV (register.csv) with no search API. Downloading and " +
      "scanning it per lookup does not fit this app's 512 MiB / 180 s request budget.",
    entityCount: 428_000,
    refreshCadence: "daily",
  },

  EE: {
    jurisdiction: "EE",
    country: "Estonia",
    register: "e-Äriregister (Registrite ja Infosüsteemide Keskus)",
    licence: "CC BY 4.0",
    licenceUrl: "https://avaandmed.ariregister.rik.ee/en",
    attribution: "Source: Estonian e-Business Register (RIK), CC BY 4.0.",
    marketingStatus: "prohibited",
    marketingBasis:
      "RIK's terms of use for the open e-Business Register data prohibit use for direct marketing.",
    countBasis: "active",
    dataUtility: "full",
    publishesOfficers: true,
    supportsSuppression: true,
    accessMode: "bulk_only",
    accessNote:
      "Only a CSV/ZIP bulk download is published; the live search endpoint at ariregister.rik.ee " +
      "returned HTTP 500 when probed.",
    entityCount: 350_000,
    refreshCadence: "daily",
  },
  US: {
    jurisdiction: "US",
    country: "United States",
    register: "SEC EDGAR — U.S. Securities and Exchange Commission",
    licence: "Public Domain (U.S. Government Work)",
    licenceUrl: "https://www.sec.gov/privacy.htm#data",
    attribution: "Source: SEC EDGAR, U.S. Securities and Exchange Commission. Public domain.",
    marketingStatus: "ok",
    marketingBasis:
      "SEC EDGAR data is a U.S. government work and is in the public domain. No marketing restriction applies.",
    countBasis: "cumulative",
    dataUtility: "full",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "live_name_search",
    entityCount: 800_000,
    refreshCadence: "daily",
  },
  WD: {
    jurisdiction: "WD",
    country: "Global",
    register: "Wikidata (Wikimedia Foundation)",
    licence: "CC0 1.0 Universal",
    licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    attribution: "Source: Wikidata (wikidata.org), CC0 1.0. Community-maintained global knowledge base.",
    marketingStatus: "ok",
    marketingBasis:
      "Wikidata data is released under CC0 (public domain dedication). No marketing restriction applies from the licence itself. " +
      "Marketing legality for individual companies depends on applicable national law.",
    countBasis: "active",
    dataUtility: "low_utility",
    publishesOfficers: false,
    supportsSuppression: false,
    accessMode: "live_name_search",
    accessNote:
      "Free, keyless access via the Wikidata MediaWiki API (wbsearchentities + wbgetentities). " +
      "Best for well-known public companies and large enterprises. Coverage is community-maintained.",
    entityCount: 100_000,
    refreshCadence: "daily",
  },
};

/* ------------------------------------------------------------------ *
 * Accessors and gates.
 * ------------------------------------------------------------------ */

/**
 * Fetch provenance, throwing if a jurisdiction has none.
 *
 * This is the invariant that makes "every record carries its licence"
 * structurally true rather than aspirational: an adapter cannot return data
 * for a jurisdiction that has no declared licence, because it cannot even
 * construct its provenance block.
 */
export function requireProvenance(j: ProvJurisdiction): RegistryProvenance {
  const p = REGISTRY_PROVENANCE[j];
  if (!p) {
    throw new Error(
      `No registry provenance declared for jurisdiction "${j}". ` +
        `Declare its licence in server/registry/provenance.ts before querying it.`,
    );
  }
  if (!p.licence.trim() || !p.licenceUrl.trim() || !p.attribution.trim()) {
    throw new Error(`Registry provenance for "${j}" is incomplete: licence, licenceUrl and attribution are all required.`);
  }
  return p;
}

/**
 * THE GATE. True only when records from this jurisdiction may be used for
 * outbound marketing.
 *
 * Note that `partial` returns false at the jurisdiction level: a partial
 * register needs a per-record suppression check, which is `isRecordMarketable`.
 * `unclear` also returns false — ambiguity is not permission.
 */
export function isMarketable(j: ProvJurisdiction): boolean {
  return requireProvenance(j).marketingStatus === "ok";
}

/**
 * Per-record marketing gate. Use this on any path that builds a prospect list.
 *
 * @param suppressed whether THIS record is flagged suppressed/protected by the register.
 */
export function isRecordMarketable(j: ProvJurisdiction, suppressed: boolean): boolean {
  if (suppressed) return false;
  const status = requireProvenance(j).marketingStatus;
  if (status === "ok") return true;
  // `partial` means marketable unless the register flagged the record — which
  // the `suppressed` check above has already excluded.
  if (status === "partial") return true;
  return false;
}

/** Jurisdictions whose records may be used for outbound, with reasons. */
export function marketableJurisdictions(): RegistryProvenance[] {
  return Object.values(REGISTRY_PROVENANCE).filter(p => p.marketingStatus === "ok" || p.marketingStatus === "partial");
}

/** Jurisdictions barred from prospect lists — the list we must be able to prove. */
export function nonMarketableJurisdictions(): RegistryProvenance[] {
  return Object.values(REGISTRY_PROVENANCE).filter(p => p.marketingStatus === "prohibited" || p.marketingStatus === "unclear");
}

/** Total entities across jurisdictions that pass the jurisdiction-level gate. */
export function marketableEntityCount(): number {
  return marketableJurisdictions().reduce((n, p) => n + p.entityCount, 0);
}

/** Total published entities across all 19 registers, on their stated bases. */
export function totalEntityCount(): number {
  return Object.values(REGISTRY_PROVENANCE).reduce((n, p) => n + p.entityCount, 0);
}

/**
 * Defensible wording for a match. Never the word "verified" — Companies House
 * itself warns its data "should not be taken to indicate that Companies House
 * has verified or validated it in any way".
 */
export function matchWording(j: ProvJurisdiction, asOf?: string): string {
  const p = requireProvenance(j);
  const when = asOf ? ` as at ${asOf}` : "";
  return `Matches the ${p.register} record${when}.`;
}

/* ------------------------------------------------------------------ *
 * GLEIF — the one GLOBAL source, deliberately kept outside
 * REGISTRY_PROVENANCE.
 *
 * GLEIF is not a national register and has no ProvJurisdiction, so it cannot
 * live in the table above without lying about which country's register a field
 * came from. It is declared separately, and its provenance value downstream is
 * `global_id_registry` rather than `registry`, so a GLEIF-sourced field can
 * never be presented with national-register authority.
 *
 * Endpoint reachability and response shape probed with curl from this sandbox
 * on 04 Aug 2026 — see notes/gleif-integration-plan.md for the raw evidence.
 * ------------------------------------------------------------------ */

/**
 * How well GLEIF itself claims the entity's reference data has been checked
 * against the local register. GLEIF publishes this per record, and it is the
 * honest measure of how much weight a GLEIF answer deserves.
 */
export type CorroborationLevel =
  /** GLEIF validated the data against the local authoritative register. */
  | "FULLY_CORROBORATED"
  /** Partially validated against the local register. */
  | "PARTIALLY_CORROBORATED"
  /** Supplied by the entity, never checked against a register. */
  | "ENTITY_SUPPLIED_ONLY"
  /** GLEIF returned a level we do not recognise. */
  | "UNKNOWN";

export interface GlobalIdProvenance {
  source: "GLEIF";
  register: string;
  licence: string;
  licenceUrl: string;
  attribution: string;
  /** Published LEI count, active issuance. Large/mid-cap skewed, NOT SMB coverage. */
  entityCount: number;
  /** Stated plainly because GLEIF is easy to mistake for a global company register. */
  coverageCaveat: string;
  publishesOfficers: false;
  publishesContact: false;
  refreshCadence: "daily";
}

export const GLEIF_PROVENANCE: GlobalIdProvenance = {
  source: "GLEIF",
  register: "GLEIF Legal Entity Identifier (LEI) index",
  licence: "CC0 1.0 Universal (public domain dedication)",
  licenceUrl: "https://www.gleif.org/en/meta/lei-data-terms-of-use",
  attribution: "Contains information from the GLEIF LEI index, used under CC0 1.0.",
  entityCount: 2_700_000,
  coverageCaveat:
    "The LEI index covers entities that needed an identifier for financial-market reporting, " +
    "so it skews to large and mid-sized companies. Most small businesses have no LEI, and " +
    "absence of an LEI says nothing about whether a company exists.",
  publishesOfficers: false,
  publishesContact: false,
  refreshCadence: "daily",
};

/** How much weight a GLEIF record deserves, in plain English, for the UI. */
export function corroborationWording(level: CorroborationLevel): string {
  switch (level) {
    case "FULLY_CORROBORATED":
      return "GLEIF reports this record as fully corroborated against the local business register.";
    case "PARTIALLY_CORROBORATED":
      return "GLEIF reports this record as only partially corroborated against the local business register.";
    case "ENTITY_SUPPLIED_ONLY":
      return "GLEIF reports this record as supplied by the entity itself and not checked against any register.";
    default:
      return "GLEIF did not state how far this record has been corroborated, so treat it as unconfirmed.";
  }
}

/**
 * GLEIF's CC0 dedication places no restriction on reuse, including outbound.
 * That is a statement about the LICENCE only: it does not make the underlying
 * national register's own marketing restrictions go away, which is why routing
 * through to the national adapter re-applies that register's gate.
 */
export function gleifMarketingBasis(): string {
  return (
    "GLEIF publishes the LEI index under CC0, which places no licence restriction on reuse. " +
    "The originating national register may still restrict marketing use of the same company's record."
  );
}

/* ------------------------------------------------------------------ *
 * Honest reporting for jurisdictions GLEIF can reach but we cannot.
 *
 * GLEIF is global; our live adapters are not. When GLEIF identifies a company
 * in, say, Germany or Japan, the temptation is to quietly fall back to web
 * search and present the result as if a register had answered. That is the
 * exact failure this product exists to avoid, so the gap is stated instead.
 * ------------------------------------------------------------------ */

/** True when we hold declared provenance for an ISO country code. */
export function isProvJurisdiction(code?: string): code is ProvJurisdiction {
  return !!code && Object.prototype.hasOwnProperty.call(REGISTRY_PROVENANCE, code);
}

/**
 * Plain-English reason a country's register cannot be searched from here.
 *
 * Two cases, deliberately worded differently:
 *  - we have declared provenance but no live access (bulk-only, credential-gated,
 *    blocked) — we can name the register and say precisely what is missing;
 *  - we have nothing at all for that country — we say only that, with no
 *    invented register name.
 */
export function registerGapReason(code?: string): string {
  if (!code) {
    return "GLEIF did not state a jurisdiction for this entity, so no national register can be identified.";
  }
  if (!isProvJurisdiction(code)) {
    return (
      `No official register is connected for ${code}, so nothing about this company can be ` +
      "confirmed against a government source here."
    );
  }
  const p = REGISTRY_PROVENANCE[code];
  switch (p.accessMode) {
    case "live_name_search":
      return `${p.register} is connected but was not searched for this company.`;
    case "live_number_only":
      return `${p.register} can only be queried by registry number, not by name.`;
    case "bulk_only":
      return `${p.register} publishes a bulk download only — there is no live lookup to query.`;
    case "credentials_required":
      return `${p.register} requires credentials we do not yet hold${p.accessNote ? `: ${p.accessNote}` : "."}`;
    case "blocked":
      return `${p.register} is not reachable from this service${p.accessNote ? `: ${p.accessNote}` : "."}`;
    default:
      return `${p.register} cannot be queried from this service.`;
  }
}

/** Country label for any ISO code, falling back to the code itself. */
export function countryLabel(code?: string): string {
  if (!code) return "an unstated jurisdiction";
  if (isProvJurisdiction(code)) return REGISTRY_PROVENANCE[code].country;
  return EXTRA_COUNTRY_NAMES[code] || code;
}

/**
 * Country names for codes outside the 19-register programme.
 *
 * Only needed so a GLEIF answer can be reported in words rather than as a bare
 * code. It is not a claim that any of these registers is queryable.
 */
const EXTRA_COUNTRY_NAMES: Record<string, string> = {
  AE: "United Arab Emirates", AR: "Argentina", AT: "Austria", BG: "Bulgaria",
  CH: "Switzerland", CL: "Chile", CN: "China", CO: "Colombia", CY: "Cyprus",
  DE: "Germany", GR: "Greece", HK: "Hong Kong", HR: "Croatia", HU: "Hungary",
  ID: "Indonesia", IE: "Ireland", IL: "Israel", IS: "Iceland", IT: "Italy",
  KR: "South Korea", KY: "Cayman Islands", LI: "Liechtenstein", LT: "Lithuania",
  LU: "Luxembourg", MA: "Morocco", MT: "Malta", MU: "Mauritius", MX: "Mexico",
  MY: "Malaysia", NG: "Nigeria", PE: "Peru", PH: "Philippines", PK: "Pakistan",
  PL: "Poland", PT: "Portugal", RO: "Romania", RS: "Serbia", SA: "Saudi Arabia",
  SI: "Slovenia", SK: "Slovakia", TH: "Thailand", TR: "Türkiye", TW: "Taiwan",
  UA: "Ukraine", US: "United States", VN: "Vietnam", ZA: "South Africa",

};
