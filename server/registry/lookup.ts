import * as db from "../db";
import { ADAPTERS, JURISDICTION_LABEL, inferJurisdiction, registryAvailability } from "./index";
import { pickDecisionMaker, type DecisionMakerPick, type NoDecisionMaker } from "./decisionMaker";
import { resolveEntity, type ResolutionResult, type ScoredCandidate } from "./resolve";
import {
  GLEIF_PROVENANCE,
  corroborationWording,
  countryLabel,
  gleifMarketingBasis,
  isRecordMarketable,
  matchWording,
  registerGapReason,
  requireProvenance,
  type CorroborationLevel,
  type MarketingStatus,
  type ProvJurisdiction,
} from "./provenance";
import { resolveViaGleif, type GleifRecord, type GleifResolution } from "./gleif";
import { isNumberSearchable, normalizeRegistryNumber, numberRouteBlockedReason } from "./registryNumber";
import {
  normalizeCompanyName,
  seniorityRank,
  type Jurisdiction,
  type RegistryEntity,
  type RegistryOfficer,
} from "./types";

/* ------------------------------------------------------------------ *
 * Registry lookup orchestration.
 *
 * This is the one place that answers "who do I contact at this company, and
 * how do I know?". Every field it returns carries provenance, and anything the
 * register did not publish is reported as not published rather than filled in.
 * ------------------------------------------------------------------ */

/** Where a single field came from. The UI must render this verbatim. */
export type Provenance =
  /** Filed with, and published by, the official government register. */
  | "registry"
  /**
   * From the GLEIF LEI index: a global identifier registry, NOT a company
   * register. Kept as its own value so a GLEIF field can never be rendered with
   * national-register authority.
   */
  | "global_id_registry"
  /** Derived from registry data by us (e.g. seniority ranking), not filed. */
  | "derived"
  /** Not published by this register at all. */
  | "not_published";

export interface ProvenancedField<T> {
  value: T | undefined;
  provenance: Provenance;
  /** Human-readable source label, e.g. "Companies House (as of 2026-07-30)". */
  source: string;
  note?: string;
}

function field<T>(value: T | undefined, provenance: Provenance, source: string, note?: string): ProvenancedField<T> {
  return { value: value === "" ? undefined : value, provenance: value === undefined || value === "" ? "not_published" : provenance, source, note };
}

/** "Companies House (as of 2026-07-30)" — always dated when the register dates itself. */
export function sourceLabel(entity: RegistryEntity): string {
  return entity.sourceAsOf ? `${entity.sourceRegister} (as of ${entity.sourceAsOf})` : entity.sourceRegister;
}

/** How stale is this data, in days, if the register dates itself? */
export function stalenessDays(asOf?: string): number | undefined {
  if (!asOf) return undefined;
  const t = Date.parse(asOf);
  if (Number.isNaN(t)) return undefined;
  return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
}

/**
 * A plain-English freshness warning, or undefined when the data is recent.
 * India's MCA snapshots are years old, and the user must see that plainly.
 */
export function freshnessWarning(entity: RegistryEntity): string | undefined {
  const days = stalenessDays(entity.sourceAsOf);
  if (days === undefined) {
    return `${entity.sourceRegister} does not publish a date for this record, so its currency cannot be established.`;
  }
  if (days <= 45) return undefined;
  const years = Math.floor(days / 365);
  if (years >= 1) {
    return `This record is from a register snapshot about ${years} year${years > 1 ? "s" : ""} old (${entity.sourceAsOf}). Details may have changed since.`;
  }
  return `This record is about ${Math.floor(days / 30)} months old (${entity.sourceAsOf}). Details may have changed since.`;
}

export interface DecisionMakerView {
  found: boolean;
  name?: string;
  role?: string;
  appointedOn?: string;
  officerNumber?: string;
  confidence?: string;
  caveat: string;
  /** Present when no decision-maker could be established, explaining why. */
  reason?: string;
  alternates: { name: string; role?: string; appointedOn?: string }[];
  /** True when the name is registry-filed rather than web-sourced. */
  registryVerified: boolean;
}

/**
 * The licence answer for a single lookup result.
 *
 * This travels WITH the record rather than being looked up separately by the
 * UI, because the whole point is that a record can never be displayed without
 * its marketing status attached.
 */
export interface MarketabilityView {
  /** Whether this specific record may be used for outbound marketing. */
  marketable: boolean;
  status: MarketingStatus;
  /** Why — in the register's own terms, shown to the user verbatim. */
  basis: string;
  licence: string;
  licenceUrl: string;
  attribution: string;
  /** Set when the register flagged THIS record as protected. */
  suppressed: boolean;
  suppressionReason?: string;
}

export interface CompanyProfileView {
  jurisdiction: Jurisdiction;
  jurisdictionLabel: string;
  registryNumber: string;
  legalName: string;
  sourceRegister: string;
  sourceAsOf?: string;
  sourceLabel: string;
  freshnessWarning?: string;
  officerCurrency: string;
  /** Defensible match wording — never the word "verified". */
  matchWording: string;
  /** Licence + suppression answer for this record. */
  marketability: MarketabilityView;
  /** Former filed names, when the register publishes them. */
  formerNames: { name: string; from?: string; to?: string }[];
  /** Set when the CSV/query name matched a FORMER name, not the current one. */
  matchedFormerName?: string;
  fields: {
    status: ProvenancedField<string>;
    incorporationDate: ProvenancedField<string>;
    registeredAddress: ProvenancedField<string>;
    region: ProvenancedField<string>;
    postalCode: ProvenancedField<string>;
    activityCodes: ProvenancedField<string[]>;
    paidUpCapital: ProvenancedField<string>;
    employeeBand: ProvenancedField<string>;
    reportedRevenue: ProvenancedField<string>;
    vatNumber: ProvenancedField<string>;
    registeredEmail: ProvenancedField<string>;
  };
  decisionMaker: DecisionMakerView;
  /** Everything this register structurally cannot tell you. */
  registerLimitations: string[];
}

/** Build the licence/suppression answer for one entity. */
export function toMarketabilityView(entity: RegistryEntity): MarketabilityView {
  const p = requireProvenance(entity.jurisdiction as ProvJurisdiction);
  const suppressed = entity.suppressed === true;
  return {
    marketable: isRecordMarketable(entity.jurisdiction as ProvJurisdiction, suppressed),
    status: p.marketingStatus,
    basis: suppressed
      ? entity.suppressionReason ||
        `${p.register} flags this record as protected from marketing use.`
      : p.marketingBasis,
    licence: p.licence,
    licenceUrl: p.licenceUrl,
    attribution: p.attribution,
    suppressed,
    suppressionReason: entity.suppressionReason,
  };
}

/** What a given register structurally does not publish — stated up front, not discovered later. */
export function registerLimitations(entity: RegistryEntity): string[] {
  const out: string[] = [];
  switch (entity.jurisdiction) {
    case "IN":
      out.push("MCA company master data publishes no director names, so no decision-maker can be registry-verified for Indian companies.");
      out.push("The data is a dated snapshot per state, not a live lookup.");
      out.push("The registered email is a company inbox filed with the register, not a named person's mailbox.");
      break;
    case "GB":
      out.push("Companies House does not publish officer email addresses or phone numbers.");
      out.push("Officer dates of birth are published as month and year only.");
      break;
    case "FR":
      out.push("The French register publishes present officers only, with no resignation history.");
      out.push("It does not publish officer email addresses or phone numbers.");
      break;
    case "NO":
      out.push("The Brønnøysund entity record publishes no contact email or phone number.");
      out.push("Roles come from a separate roles endpoint; where it returns nothing, no officer can be established.");
      break;
    case "FI":
      out.push("The Finnish PRH open data publishes no officer or director names at all, so no decision-maker can be registry-sourced.");
      out.push("It publishes no contact email or phone number.");
      break;
    case "CZ":
      out.push("The ARES economic-subjects endpoint publishes no officer names; those sit in the separate court register.");
      out.push("It publishes no contact email or phone number.");
      break;
    case "AU":
      out.push("The Australian Business Register publishes no officer or director names; those sit in ASIC's paid company extract.");
      out.push("It publishes state and postcode only, never a street address.");
      out.push("It publishes no contact email or phone number.");
      break;
    case "JP":
      out.push("The National Tax Agency corporate-number register publishes no officer or director names; those sit in the Legal Affairs Bureau commercial register.");
      out.push("It publishes a trade name and address only, with no contact email or phone number.");
      out.push("An English name and address appear only where the company filed them, so some records are Japanese-only.");
      break;
    case "NZ":
      out.push("The NZBN register publishes officer names and roles, but no officer email addresses or phone numbers.");
      break;
  }
  // IN, AU and JP publish no officers by design, so "returned no officers" would
  // read as a lookup failure when it is a structural fact already stated above.
  const noOfficersByDesign =
    entity.jurisdiction === "IN" || entity.jurisdiction === "AU" || entity.jurisdiction === "JP";
  if (!entity.officers.length && !noOfficersByDesign) {
    out.push("This particular company returned no officers from the register.");
  }
  const prov = requireProvenance(entity.jurisdiction as ProvJurisdiction);
  if (prov.supportsSuppression) {
    out.push(
      `${prov.register} lets individuals suppress their details from marketing use, so absence of a suppression flag is not proof of consent.`,
    );
  }
  return out;
}

function toDecisionMakerView(entity: RegistryEntity): DecisionMakerView {
  const pick = pickDecisionMaker(entity);
  if (!pick.officer) {
    const no = pick as NoDecisionMaker;
    return {
      found: false,
      caveat: "",
      reason: no.reason,
      alternates: [],
      registryVerified: false,
    };
  }
  const p = pick as DecisionMakerPick;
  return {
    found: true,
    name: p.officer.name,
    role: p.officer.role,
    appointedOn: p.officer.appointedOn,
    officerNumber: p.officer.officerNumber,
    confidence: p.confidence,
    caveat: p.caveat,
    alternates: p.alternates.map(a => ({ name: a.name, role: a.role, appointedOn: a.appointedOn })),
    registryVerified: true,
  };
}

export function toProfileView(entity: RegistryEntity): CompanyProfileView {
  const src = sourceLabel(entity);
  const notPublishedNote = `${entity.sourceRegister} does not publish this field.`;
  return {
    jurisdiction: entity.jurisdiction,
    jurisdictionLabel: JURISDICTION_LABEL[entity.jurisdiction],
    registryNumber: entity.registryNumber,
    legalName: entity.legalName,
    sourceRegister: entity.sourceRegister,
    sourceAsOf: entity.sourceAsOf,
    sourceLabel: src,
    freshnessWarning: freshnessWarning(entity),
    officerCurrency: entity.officerCurrency,
    matchWording: matchWording(entity.jurisdiction as ProvJurisdiction, entity.sourceAsOf),
    marketability: toMarketabilityView(entity),
    formerNames: entity.formerNames ?? [],
    matchedFormerName: entity.matchedFormerName,
    fields: {
      status: field(entity.statusRaw || entity.status, "registry", src),
      incorporationDate: field(entity.incorporationDate, "registry", src),
      registeredAddress: field(entity.registeredAddress, "registry", src),
      region: field(entity.region, "registry", src),
      postalCode: field(entity.postalCode, "registry", src),
      activityCodes: field(entity.activityCodes?.length ? entity.activityCodes : undefined, "registry", src),
      paidUpCapital: field(entity.paidUpCapital, "registry", src),
      employeeBand: field(entity.employeeBand, "registry", src, entity.employeeBand ? undefined : notPublishedNote),
      reportedRevenue: field(entity.reportedRevenue, "registry", src, entity.reportedRevenue ? undefined : notPublishedNote),
      vatNumber: field(entity.vatNumber, "registry", src, entity.vatNumber ? undefined : notPublishedNote),
      registeredEmail: field(
        entity.registeredEmail,
        "registry",
        src,
        entity.registeredEmail
          ? "Filed with the register by the company itself. It is a company inbox, not a named person's mailbox."
          : notPublishedNote,
      ),
    },
    decisionMaker: toDecisionMakerView(entity),
    registerLimitations: registerLimitations(entity),
  };
}

/* ------------------------------------------------------------------ *
 * Caching: register calls are rate-limited and snapshots barely change,
 * so cache aggressively but never hide the cache age from the user.
 * ------------------------------------------------------------------ */

/** Live registers go stale quickly; India's snapshot does not change at all. */
function cacheTtlDays(j: Jurisdiction): number {
  return j === "IN" ? 90 : 14;
}

export async function cacheEntity(entity: RegistryEntity): Promise<number | null> {
  const entityId = await db.upsertCompanyEntity({
    jurisdiction: entity.jurisdiction,
    registryNumber: entity.registryNumber,
    legalName: entity.legalName,
    normalizedName: normalizeCompanyName(entity.legalName),
    status: entity.status,
    statusRaw: entity.statusRaw,
    incorporationDate: entity.incorporationDate,
    dissolutionDate: entity.dissolutionDate,
    registeredAddress: entity.registeredAddress,
    postalCode: entity.postalCode,
    region: entity.region,
    activityCodes: entity.activityCodes?.length ? JSON.stringify(entity.activityCodes) : null,
    paidUpCapital: entity.paidUpCapital,
    employeeBand: entity.employeeBand,
    sizeCategory: entity.sizeCategory,
    reportedRevenue: entity.reportedRevenue,
    vatNumber: entity.vatNumber,
    registeredEmail: entity.registeredEmail,
    latitude: entity.latitude,
    longitude: entity.longitude,
    sourceRegister: entity.sourceRegister,
    sourceAsOf: entity.sourceAsOf,
    suppressed: entity.suppressed ? 1 : 0,
    suppressionReason: entity.suppressionReason,
    formerNames: entity.formerNames?.length ? JSON.stringify(entity.formerNames) : null,
    capturedAt: new Date(),
    rawPayload: entity.rawPayload ? JSON.stringify(entity.rawPayload).slice(0, 60_000) : null,
  });
  if (entityId) {
    await db.replaceCompanyOfficers(
      entityId,
      entity.officers.map(o => ({
        entityId,
        name: o.name,
        role: o.role,
        seniorityRank: seniorityRank(o.role),
        officerNumber: o.officerNumber,
        appointedOn: o.appointedOn,
        resignedOn: o.resignedOn,
        isCurrent: o.isCurrent ? 1 : 0,
        isCorporate: o.isCorporate ? 1 : 0,
        birthYear: o.birthYear,
        nationality: o.nationality,
        sourceRegister: entity.sourceRegister,
        sourceAsOf: entity.sourceAsOf,
      })),
    );
  }
  return entityId;
}

/** Rehydrate a cached row back into the adapter-shaped entity. */
function fromCache(
  row: NonNullable<Awaited<ReturnType<typeof db.findCachedEntity>>>,
  officers: Awaited<ReturnType<typeof db.listCompanyOfficers>>,
): RegistryEntity {
  let activityCodes: string[] | undefined;
  try {
    activityCodes = row.activityCodes ? (JSON.parse(row.activityCodes) as string[]) : undefined;
  } catch {
    activityCodes = undefined;
  }
  let formerNames: RegistryEntity["formerNames"];
  try {
    formerNames = row.formerNames ? (JSON.parse(row.formerNames) as RegistryEntity["formerNames"]) : undefined;
  } catch {
    formerNames = undefined;
  }
  // Officer currency is a property of the REGISTER, not of the row, so it is
  // restated here rather than stored — a stored copy could contradict the
  // adapter after a register changes what it publishes.
  const officerCurrency =
    row.jurisdiction === "GB"
      ? "resignations_published"
      : row.jurisdiction === "FR" || row.jurisdiction === "NO" || row.jurisdiction === "CZ" || row.jurisdiction === "FI"
        ? "current_only"
        : "snapshot";
  return {
    jurisdiction: row.jurisdiction as Jurisdiction,
    registryNumber: row.registryNumber,
    legalName: row.legalName,
    status: row.status,
    statusRaw: row.statusRaw ?? undefined,
    incorporationDate: row.incorporationDate ?? undefined,
    dissolutionDate: row.dissolutionDate ?? undefined,
    registeredAddress: row.registeredAddress ?? undefined,
    postalCode: row.postalCode ?? undefined,
    region: row.region ?? undefined,
    activityCodes,
    paidUpCapital: row.paidUpCapital ?? undefined,
    employeeBand: row.employeeBand ?? undefined,
    sizeCategory: row.sizeCategory ?? undefined,
    reportedRevenue: row.reportedRevenue ?? undefined,
    vatNumber: row.vatNumber ?? undefined,
    registeredEmail: row.registeredEmail ?? undefined,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    sourceRegister: row.sourceRegister,
    sourceAsOf: row.sourceAsOf ?? undefined,
    formerNames,
    suppressed: row.suppressed === 1,
    suppressionReason: row.suppressionReason ?? undefined,
    officers: officers.map((o): RegistryOfficer => ({
      name: o.name,
      role: o.role ?? undefined,
      officerNumber: o.officerNumber ?? undefined,
      appointedOn: o.appointedOn ?? undefined,
      resignedOn: o.resignedOn ?? undefined,
      isCurrent: o.isCurrent === 1,
      isCorporate: o.isCorporate === 1,
      birthYear: o.birthYear ?? undefined,
      nationality: o.nationality ?? undefined,
    })),
    officerCurrency: officerCurrency as RegistryEntity["officerCurrency"],
  };
}

/**
 * What GLEIF contributed to this lookup, kept strictly separate from the
 * national-register profile.
 *
 * This is its own block rather than fields merged into `profile` precisely so
 * the UI cannot accidentally present an LEI-sourced address as a filed register
 * address. Every field here is `global_id_registry` provenance.
 */
export interface GleifView {
  outcome: GleifResolution["outcome"];
  explanation: string;
  attribution: string;
  coverageCaveat: string;
  /** Licence position for the GLEIF data itself. */
  licence: string;
  licenceUrl: string;
  marketingBasis: string;
  /** Present when GLEIF resolved a single entity. */
  identity?: {
    lei: string;
    legalName: ProvenancedField<string>;
    jurisdiction: ProvenancedField<string>;
    jurisdictionLabel: string;
    localRegistryNumber: ProvenancedField<string>;
    legalAddress: ProvenancedField<string>;
    entityStatus: ProvenancedField<string>;
    lastUpdated?: string;
    corroborationLevel: CorroborationLevel;
    /** Plain-English weight of the GLEIF record, shown verbatim. */
    corroborationWording: string;
  };
  /** Present on "ambiguous" so the user can choose rather than us guessing. */
  candidates: {
    lei: string;
    legalName: string;
    country?: string;
    countryLabel: string;
    localRegistryNumber?: string;
    legalAddress?: string;
    entityStatus?: string;
    corroborationLevel: CorroborationLevel;
  }[];
  /** How the national register was then queried, in plain English. */
  routing?: {
    /** "number" when we handed the register an identifier, "name" otherwise. */
    mode: "number" | "name" | "not_attempted";
    jurisdiction?: Jurisdiction;
    /** Set when a number existed but could not be used, explaining why. */
    numberUnusableReason?: string;
    detail: string;
  };
}

const GLEIF_SOURCE_LABEL = "GLEIF LEI index";

/** Build the GLEIF block from a resolution, with every field provenance-tagged. */
function toGleifView(res: GleifResolution, routing?: GleifView["routing"]): GleifView {
  const rec = res.record;
  return {
    outcome: res.outcome,
    explanation: res.explanation,
    attribution: res.attribution,
    coverageCaveat: res.coverageCaveat,
    licence: GLEIF_PROVENANCE.licence,
    licenceUrl: GLEIF_PROVENANCE.licenceUrl,
    marketingBasis: gleifMarketingBasis(),
    identity: rec
      ? {
          lei: rec.lei,
          legalName: field(rec.legalName, "global_id_registry", GLEIF_SOURCE_LABEL),
          jurisdiction: field(rec.jurisdictionRaw || rec.country, "global_id_registry", GLEIF_SOURCE_LABEL),
          jurisdictionLabel: countryLabel(rec.country),
          localRegistryNumber: field(
            rec.registeredAs,
            "global_id_registry",
            GLEIF_SOURCE_LABEL,
            rec.registeredAs
              ? "The company's number in its own national register, as GLEIF holds it. Not itself a register record."
              : "GLEIF holds no local registry number for this entity.",
          ),
          legalAddress: field(rec.legalAddress, "global_id_registry", GLEIF_SOURCE_LABEL),
          entityStatus: field(rec.entityStatus, "global_id_registry", GLEIF_SOURCE_LABEL),
          lastUpdated: rec.lastUpdated,
          corroborationLevel: rec.corroborationLevel,
          corroborationWording: corroborationWording(rec.corroborationLevel),
        }
      : undefined,
    candidates: res.candidates.map(c => ({
      lei: c.lei,
      legalName: c.legalName,
      country: c.country,
      countryLabel: countryLabel(c.country),
      localRegistryNumber: c.registeredAs,
      legalAddress: c.legalAddress,
      entityStatus: c.entityStatus,
      corroborationLevel: c.corroborationLevel,
    })),
    routing,
  };
}

export interface LookupResult {
  /**
   * "matched" | "needs_review" | "no_match" | "unavailable" | "jurisdiction_unknown"
   * | "identified_no_register" — GLEIF told us who and where the company is, but
   *   that country's register cannot be searched from here. Reported honestly
   *   instead of quietly substituting web search.
   */
  outcome:
    | ResolutionResult["outcome"]
    | "unavailable"
    | "jurisdiction_unknown"
    | "identified_no_register";
  explanation: string;
  jurisdiction?: Jurisdiction;
  jurisdictionLabel?: string;
  sourceRegister?: string;
  /** Populated on "matched". */
  profile?: CompanyProfileView;
  matchScore?: number;
  matchReasons?: string[];
  /**
   * Whether identity rests on a registry number or on name similarity. Passed
   * through from resolution so the UI never presents a number match as a weak one.
   */
  matchBasis?: ResolutionResult["matchBasis"];
  /** Populated on "needs_review"/"no_match" so the user can choose. */
  candidates: {
    registryNumber: string;
    legalName: string;
    status: string;
    registeredAddress?: string;
    incorporationDate?: string;
    score: number;
    reasons: string[];
  }[];
  /**
   * What the global LEI index contributed, if it was consulted. Always separate
   * from `profile`: GLEIF is an identifier registry, not a company register.
   */
  gleif?: GleifView;
  /** True when the answer came from our cache rather than a live register call. */
  fromCache: boolean;
  cachedAt?: number;
  /** Registers we could not query, and why. */
  unavailableRegisters: { label: string; reason: string }[];
}

function toCandidateViews(scored: ScoredCandidate[]) {
  return scored.slice(0, 8).map(c => ({
    registryNumber: c.entity.registryNumber,
    legalName: c.entity.legalName,
    status: c.entity.statusRaw || c.entity.status,
    registeredAddress: c.entity.registeredAddress,
    incorporationDate: c.entity.incorporationDate,
    score: c.score,
    reasons: c.reasons,
  }));
}

function unavailableList() {
  return registryAvailability()
    .filter(r => !r.available)
    .map(r => ({ label: `${r.label} — ${r.sourceRegister}`, reason: r.reason || "Unavailable" }));
}

export interface LookupInput {
  companyName: string;
  /** City/state/country hint. Used both to pick the register and to score matches. */
  region?: string;
  /** Explicit override when the user knows the country. */
  jurisdiction?: Jurisdiction;
  /** Skip the cache and force a live register call. */
  refresh?: boolean;
  /**
   * Consult the GLEIF LEI index before the national register.
   *
   * Defaults to true. It is worth the extra call because it converts a fuzzy
   * name into a registry number and can establish the country when we could not
   * otherwise, but it stays switchable so a caller that already holds a registry
   * number does not pay for a lookup it does not need.
   */
  useGleif?: boolean;
}

/**
 * Everything the GLEIF step decided, in one value.
 *
 * `view` is what the UI shows; the other fields tell the register step how to
 * query. Kept as one object so the routing decision and the explanation shown to
 * the user cannot drift apart.
 */
interface GleifStep {
  view: GleifView;
  record?: GleifRecord;
  /** Country GLEIF established, when it did. */
  country?: string;
  /** The query to hand the adapter — a registry number or an exact legal name. */
  adapterQuery?: string;
  /** Set only when `adapterQuery` is a registry number. */
  expectedRegistryNumber?: string;
  /** Region hint derived from GLEIF's legal address. */
  regionHint?: string;
}

/**
 * Run the GLEIF pre-resolution step and work out how to query the register.
 *
 * Returns undefined when GLEIF contributed nothing usable, in which case the
 * caller carries on with the plain name-based path exactly as before. A GLEIF
 * failure must never make a lookup worse than not calling GLEIF at all.
 */
async function runGleifStep(
  name: string,
  countryHint: Jurisdiction | undefined,
  region: string | undefined,
): Promise<GleifStep | undefined> {
  let res: GleifResolution;
  try {
    res = await resolveViaGleif(name, { country: countryHint });
  } catch {
    // resolveViaGleif already converts failure into an "unavailable" outcome, so
    // reaching here means something unexpected. Degrade silently to the old path
    // rather than failing the whole lookup.
    return undefined;
  }

  if (res.outcome !== "resolved" || !res.record) {
    // Ambiguous / no_lei / unavailable: nothing to route by, but the reasoning is
    // still shown so the user knows GLEIF was asked and what it said.
    return {
      view: toGleifView(res, {
        mode: "not_attempted",
        detail:
          res.outcome === "ambiguous"
            ? "No identifier was taken, so the register was searched by the name you gave."
            : "The register was searched by the name you gave.",
      }),
    };
  }

  const rec = res.record;
  const country = rec.country;
  const adapterJurisdiction =
    country && Object.prototype.hasOwnProperty.call(ADAPTERS, country)
      ? (country as Jurisdiction)
      : undefined;

  // GLEIF found the company in a country we cannot query. The routing block says
  // so; the caller turns this into the `identified_no_register` outcome.
  if (!adapterJurisdiction) {
    return {
      view: toGleifView(res, {
        mode: "not_attempted",
        detail: registerGapReason(country),
      }),
      record: rec,
      country,
    };
  }

  // Prefer the registry number, but only where the adapter can really use it.
  const normalized = isNumberSearchable(adapterJurisdiction)
    ? normalizeRegistryNumber(adapterJurisdiction, rec.registeredAs)
    : undefined;
  const blocked = numberRouteBlockedReason(adapterJurisdiction, rec.registeredAs);

  if (normalized) {
    return {
      view: toGleifView(res, {
        mode: "number",
        jurisdiction: adapterJurisdiction,
        detail:
          `${ADAPTERS[adapterJurisdiction].sourceRegister} was queried by registry number ${normalized} ` +
          "rather than by name, so the match does not depend on name similarity.",
      }),
      record: rec,
      country,
      adapterQuery: normalized,
      expectedRegistryNumber: normalized,
      regionHint: region,
    };
  }

  // Fall back to GLEIF's exact FILED legal name, which is still better than raw
  // user input ("Infosys" -> "INFOSYS LIMITED"), plus its city as a region hint.
  return {
    view: toGleifView(res, {
      mode: "name",
      jurisdiction: adapterJurisdiction,
      numberUnusableReason: blocked,
      detail:
        `${ADAPTERS[adapterJurisdiction].sourceRegister} was searched using the exact legal name GLEIF holds ` +
        `("${rec.legalName}")${rec.city ? ` and its city (${rec.city})` : ""}.`,
    }),
    record: rec,
    country,
    adapterQuery: rec.legalName,
    regionHint: region || rec.city,
  };
}

/**
 * Look up one company in its official register.
 * Never guesses the country: if it cannot be established, it says so and asks.
 */
export async function lookupCompany(input: LookupInput): Promise<LookupResult> {
  const name = (input.companyName || "").trim();
  if (!name) {
    return {
      outcome: "no_match",
      explanation: "No company name was given.",
      candidates: [],
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

  const hinted = input.jurisdiction || inferJurisdiction(input.region) || inferJurisdiction(name);

  // GLEIF runs BEFORE the register, because its whole value is deciding which
  // register to ask and with what key. It is skipped only when explicitly off.
  const gleifStep =
    input.useGleif === false ? undefined : await runGleifStep(name, hinted, input.region);

  // GLEIF can establish a country we could not infer ourselves.
  const gleifCountry = gleifStep?.country;
  const gleifJurisdiction =
    gleifCountry && Object.prototype.hasOwnProperty.call(ADAPTERS, gleifCountry)
      ? (gleifCountry as Jurisdiction)
      : undefined;
  const jurisdiction = hinted || gleifJurisdiction;

  // GLEIF identified the company, but in a country whose register we cannot
  // search. Say exactly that. The one thing we must not do is quietly substitute
  // web search and let it read as though a register answered.
  if (!jurisdiction && gleifStep?.record) {
    const rec = gleifStep.record;
    return {
      outcome: "identified_no_register",
      explanation:
        `Identified via its LEI as ${rec.legalName} in ${countryLabel(rec.country)}, but its national ` +
        `register is not searchable here. ${registerGapReason(rec.country)} ` +
        "Nothing below is a register-confirmed fact about this company beyond what the LEI index itself publishes.",
      candidates: [],
      gleif: gleifStep.view,
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

  if (!jurisdiction) {
    // Derived from the adapter table so this copy can never drift out of date as
    // registers are added.
    const choices = (Object.keys(ADAPTERS) as Jurisdiction[])
      .map(j => JURISDICTION_LABEL[j])
      .join(", ");
    return {
      outcome: "jurisdiction_unknown",
      explanation:
        "The country could not be established from the name or location given, and guessing risks searching the wrong national register. " +
        `Choose one of: ${choices}.`,
      candidates: [],
      gleif: gleifStep?.view,
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

  /*
   * The GLEIF routing hints are only valid for the jurisdiction GLEIF itself
   * resolved. If the user pinned a different country, its registry number must
   * not be carried across — a UK company number means nothing to the Czech
   * register.
   */
  const routable = gleifStep && (!gleifStep.country || gleifStep.country === jurisdiction);
  const searchQuery = (routable && gleifStep?.adapterQuery) || name;
  const expectedRegistryNumber = routable ? gleifStep?.expectedRegistryNumber : undefined;
  const regionHint = (routable && gleifStep?.regionHint) || input.region;
  const gleifView = gleifStep?.view;

  const adapter = ADAPTERS[jurisdiction];
  if (!adapter.isAvailable()) {
    return {
      outcome: "unavailable",
      explanation:
        adapter.unavailableReason() ||
        `The ${JURISDICTION_LABEL[jurisdiction]} register cannot be queried right now, so nothing is reported as verified.`,
      jurisdiction,
      jurisdictionLabel: JURISDICTION_LABEL[jurisdiction],
      sourceRegister: adapter.sourceRegister,
      candidates: [],
      gleif: gleifView,
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

  // Cache first, unless a refresh was explicitly requested.
  if (!input.refresh) {
    // When GLEIF gave us a number, the cache can be hit exactly rather than by
    // name, which is both cheaper and not subject to name ambiguity.
    const cached = expectedRegistryNumber
      ? await db
          .findCachedEntity(jurisdiction, expectedRegistryNumber)
          .then(r => (r ? [r] : []))
      : await db.findCachedEntitiesByName(jurisdiction, normalizeCompanyName(searchQuery), 10);
    const fresh = cached.filter(
      r => Date.now() - new Date(r.capturedAt).getTime() < cacheTtlDays(jurisdiction) * 86_400_000,
    );
    if (fresh.length) {
      const entities = await Promise.all(
        fresh.map(async r => fromCache(r, await db.listCompanyOfficers(r.id))),
      );
      const resolution = resolveEntity({
        query: searchQuery,
        region: regionHint,
        jurisdiction,
        candidates: entities,
        expectedRegistryNumber,
      });
      if (resolution.outcome === "matched" && resolution.best) {
        return {
          outcome: "matched",
          explanation: resolution.explanation,
          jurisdiction,
          jurisdictionLabel: JURISDICTION_LABEL[jurisdiction],
          sourceRegister: adapter.sourceRegister,
          profile: toProfileView(resolution.best.entity),
          matchScore: resolution.best.score,
          matchReasons: resolution.best.reasons,
          matchBasis: resolution.matchBasis,
          candidates: toCandidateViews(resolution.candidates),
          gleif: gleifView,
          fromCache: true,
          cachedAt: new Date(fresh[0].capturedAt).getTime(),
          unavailableRegisters: unavailableList(),
        };
      }
    }
  }

  let candidates: RegistryEntity[] = [];
  try {
    candidates = await adapter.search(searchQuery, { region: regionHint, limit: 10 });
  } catch (err) {
    return {
      outcome: "unavailable",
      explanation: `The ${JURISDICTION_LABEL[jurisdiction]} register call failed (${
        err instanceof Error ? err.message : "unknown error"
      }), so no company is reported as verified.`,
      jurisdiction,
      jurisdictionLabel: JURISDICTION_LABEL[jurisdiction],
      sourceRegister: adapter.sourceRegister,
      candidates: [],
      gleif: gleifView,
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

  const resolution = resolveEntity({
    query: searchQuery,
    region: regionHint,
    jurisdiction,
    candidates,
    expectedRegistryNumber,
  });

  // Cache whatever the register returned, match or not — it is all real data.
  for (const c of candidates.slice(0, 5)) {
    try {
      await cacheEntity(c);
    } catch (e) {
      console.warn("[registry] cache write failed:", e instanceof Error ? e.message : e);
    }
  }

  const base = {
    jurisdiction,
    jurisdictionLabel: JURISDICTION_LABEL[jurisdiction],
    sourceRegister: adapter.sourceRegister,
    candidates: toCandidateViews(resolution.candidates),
    gleif: gleifView,
    fromCache: false,
    unavailableRegisters: unavailableList(),
  };

  if (resolution.outcome === "matched" && resolution.best) {
    return {
      ...base,
      outcome: "matched",
      explanation: resolution.explanation,
      profile: toProfileView(resolution.best.entity),
      matchScore: resolution.best.score,
      matchReasons: resolution.best.reasons,
      matchBasis: resolution.matchBasis,
    };
  }

  /*
   * Special case worth stating plainly: GLEIF was confident, the register was
   * then asked by NUMBER, and the register still returned nothing matching. That
   * is a real and interesting disagreement between two official sources, not a
   * simple "not found", so the explanation says which is which.
   */
  if (expectedRegistryNumber && resolution.outcome === "no_match") {
    return {
      ...base,
      outcome: "no_match",
      explanation:
        `GLEIF holds registry number ${expectedRegistryNumber} for this company, but ` +
        `${adapter.sourceRegister} returned no matching record for that number. The two official sources ` +
        "disagree, so nothing is reported as confirmed.",
    };
  }

  return { ...base, outcome: resolution.outcome, explanation: resolution.explanation };
}

/** Fetch one exact company by its register number, for confirming a review candidate. */
export async function lookupByRegistryNumber(
  jurisdiction: Jurisdiction,
  registryNumber: string,
): Promise<CompanyProfileView | undefined> {
  const adapter = ADAPTERS[jurisdiction];
  if (!adapter.isAvailable()) return undefined;

  const cached = await db.findCachedEntity(jurisdiction, registryNumber);
  if (cached) {
    const officers = await db.listCompanyOfficers(cached.id);
    return toProfileView(fromCache(cached, officers));
  }
  const results = await adapter.search(registryNumber, { limit: 5 });
  const exact = results.find(r => r.registryNumber === registryNumber) || results[0];
  if (!exact) return undefined;
  await cacheEntity(exact).catch(() => {});
  return toProfileView(exact);
}
