import * as db from "../db";
import { ADAPTERS, JURISDICTION_LABEL, inferJurisdiction, registryAvailability } from "./index";
import { pickDecisionMaker, type DecisionMakerPick, type NoDecisionMaker } from "./decisionMaker";
import { resolveEntity, type ResolutionResult, type ScoredCandidate } from "./resolve";
import {
  isRecordMarketable,
  matchWording,
  requireProvenance,
  type MarketingStatus,
  type ProvJurisdiction,
} from "./provenance";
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
  }
  if (!entity.officers.length && entity.jurisdiction !== "IN") {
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

export interface LookupResult {
  /** "matched" | "needs_review" | "no_match" | "unavailable" | "jurisdiction_unknown" */
  outcome: ResolutionResult["outcome"] | "unavailable" | "jurisdiction_unknown";
  explanation: string;
  jurisdiction?: Jurisdiction;
  jurisdictionLabel?: string;
  sourceRegister?: string;
  /** Populated on "matched". */
  profile?: CompanyProfileView;
  matchScore?: number;
  matchReasons?: string[];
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

  const jurisdiction = input.jurisdiction || inferJurisdiction(input.region) || inferJurisdiction(name);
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
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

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
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

  // Cache first, unless a refresh was explicitly requested.
  if (!input.refresh) {
    const cached = await db.findCachedEntitiesByName(jurisdiction, normalizeCompanyName(name), 10);
    const fresh = cached.filter(
      r => Date.now() - new Date(r.capturedAt).getTime() < cacheTtlDays(jurisdiction) * 86_400_000,
    );
    if (fresh.length) {
      const entities = await Promise.all(
        fresh.map(async r => fromCache(r, await db.listCompanyOfficers(r.id))),
      );
      const resolution = resolveEntity({ query: name, region: input.region, jurisdiction, candidates: entities });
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
          candidates: toCandidateViews(resolution.candidates),
          fromCache: true,
          cachedAt: new Date(fresh[0].capturedAt).getTime(),
          unavailableRegisters: unavailableList(),
        };
      }
    }
  }

  let candidates: RegistryEntity[] = [];
  try {
    candidates = await adapter.search(name, { region: input.region, limit: 10 });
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
      fromCache: false,
      unavailableRegisters: unavailableList(),
    };
  }

  const resolution = resolveEntity({ query: name, region: input.region, jurisdiction, candidates });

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
