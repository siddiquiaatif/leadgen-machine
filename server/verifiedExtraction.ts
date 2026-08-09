import type { Lead } from "../drizzle/schema";
import { isValidEmail, isValidName, isValidPhone, type EnrichedContact } from "./contactEnrichment";
import { verifyEmailDeep, verifyPhone, type EmailConfidence, type VerificationStatus } from "./contactVerification";
import type { DeliverabilityGrade } from "./deliverability";
import { getOrAssess } from "./deliverabilityStore";
import { providerJsonCall } from "./aiProvider";
import { asArray, asString, asValueSource, groundWithPages } from "./localAiJson";
import { harvestContacts } from "./contactHarvest";
import { harvestOfficers } from "./officerHarvest";
import { findPersonKey } from "./personNameMatch";
import { fetchToflerByCin, isValidCin, type ToflerOfficer } from "./toflerAdapter";
import { EXTRACTION_TIMEOUT_MS } from "./selfHostedAi";
import { resolveViaGleif } from "./registry/gleif";
import { displayLegalForm } from "./registry/elfCodes";
import { candidateNamesFromDomain, domainAgreesWithName } from "./registry/nameFromDomain";
import { getCachedIdentity, putCachedIdentity } from "./registry/identityCache";
import { findCorporateHostMove } from "./corporateHostRedirect";

/**
 * Free-text location to ISO 3166-1 alpha-2, for registry filters.
 *
 * GLEIF's country filter matches ISO codes ONLY, and an unmatched value is not an
 * error — it returns zero records with HTTP 200. So passing a lead's free-text
 * `location` straight through turns a hint intended to disambiguate into a silent
 * filter that hides the correct record. Measured: `country=India` returned 0 results
 * for FSN E-Commerce Ventures Limited while `country=IN` returned the right entity.
 *
 * Returning `undefined` is therefore the safe outcome for anything unrecognised —
 * an unfiltered search still finds the entity, whereas a wrong filter guarantees a miss.
 */
export function isoCountryHint(location?: string): string | undefined {
  const raw = (location || "").trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  /**
   * Two-letter strings that look like ISO codes but are not. "UK" is the important
   * one: it is the everyday abbreviation for the United Kingdom, whose actual ISO
   * code is GB, and `UK` is assigned to no country at all — so treating it as
   * already-ISO sends a filter that can never match.
   */
  const NON_ISO_ABBREV: Record<string, string> = { uk: "GB", en: "GB", uae: "AE" };
  if (NON_ISO_ABBREV[lower]) return NON_ISO_ABBREV[lower];

  // Already an ISO code, possibly a subdivision such as "US-DE".
  const codeMatch = raw.match(/^([A-Za-z]{2})(?:-[A-Za-z0-9]{1,3})?$/);
  if (codeMatch) return codeMatch[1].toUpperCase();

  const NAMES: Record<string, string> = {
    india: "IN", bharat: "IN",
    "united states": "US", usa: "US", "u.s.": "US", "u.s.a.": "US", america: "US",
    "united kingdom": "GB", uk: "GB", "great britain": "GB", england: "GB",
    scotland: "GB", wales: "GB", "northern ireland": "GB",
    germany: "DE", deutschland: "DE", france: "FR", spain: "ES", italy: "IT",
    netherlands: "NL", holland: "NL", belgium: "BE", ireland: "IE", portugal: "PT",
    switzerland: "CH", austria: "AT", sweden: "SE", norway: "NO", denmark: "DK",
    finland: "FI", poland: "PL", canada: "CA", australia: "AU", "new zealand": "NZ",
    singapore: "SG", japan: "JP", china: "CN", "hong kong": "HK", taiwan: "TW",
    "south korea": "KR", korea: "KR", brazil: "BR", mexico: "MX", argentina: "AR",
    "south africa": "ZA", nigeria: "NG", kenya: "KE", egypt: "EG", israel: "IL",
    "united arab emirates": "AE", uae: "AE", "saudi arabia": "SA", qatar: "QA",
    indonesia: "ID", malaysia: "MY", thailand: "TH", vietnam: "VN",
    philippines: "PH", bangladesh: "BD", pakistan: "PK", "sri lanka": "LK",
  };
  if (NAMES[lower]) return NAMES[lower];

  // "Mumbai, India" / "Austin, United States" — the country is conventionally last.
  const parts = raw.split(",").map(p => p.trim().toLowerCase()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (NON_ISO_ABBREV[part]) return NON_ISO_ABBREV[part];
    if (NAMES[part]) return NAMES[part];
    const iso = part.match(/^([A-Za-z]{2})$/);
    if (iso) return iso[1].toUpperCase();
  }
  return undefined;
}

/**
 * Resolve a company's legal identity against GLEIF.
 *
 * GLEIF is called rather than a national register because it is the only free,
 * keyless source that works across jurisdictions and returns the entity's number in
 * its OWN register — so one lookup yields both the global LEI and, for an Indian
 * company, the CIN that the MCA-specific path would need. Verified live on Imagine
 * Marketing Limited (boAt), which returned the LEI, ACTIVE status, registered office
 * and a FULLY_CORROBORATED record in a single call.
 *
 * Never throws and never blocks extraction: a registry outcome is an enhancement to
 * the extract, so an unreachable or silent register leaves `registry` undefined and
 * the rest of the pipeline unchanged. `ambiguous` is deliberately NOT resolved by
 * picking the best candidate — guessing between two legal entities is exactly the
 * error this block exists to prevent.
 */
/**
 * What a registry lookup actually concluded.
 *
 * Exists because `RegistryIdentity | undefined` cannot express the difference between
 * "no register holds this company" and "we could not reach the register in time" — and
 * those demand opposite responses. The first is a finding worth displaying; the second
 * must set `degraded` so the UI stops presenting an incomplete extract as complete.
 */
export type RegistryOutcome =
  | { status: "resolved"; identity: RegistryIdentity; fromCache?: boolean }
  /** The register answered and held nothing matching. A genuine fact about the company. */
  | { status: "no_record" }
  /** Several entities matched and none was clearly right. We refuse to guess between legal entities. */
  | { status: "ambiguous" }
  /** The register could not be reached or timed out. A fact about the network, NOT the company. */
  | { status: "unavailable"; reason: string };

export async function resolveRegistryIdentityOutcome(
  companyName: string,
  countryHint?: string,
  harvestedCin?: string,
  /**
   * Registrable domain the company's own corporate paths permanently redirect to, when
   * that differs from the stored website. Supplied by `findCorporateHostMove`, so it is
   * the company's self-declared current home rather than anything inferred.
   *
   * Used ONLY after a name search fails to resolve, as a second entry point for a
   * renamed entity. Optional, so every existing call site keeps its current behaviour.
   */
  corporateDomain?: string,
): Promise<RegistryOutcome> {
  const name = (companyName || "").trim();
  if (!name && !harvestedCin) return { status: "no_record" };
  const hintForCache = isoCountryHint(countryHint);

  /**
   * Cache first. A resolved identity is stable for months, and re-deriving it inside a
   * live extraction is what made the registry leg intermittent: the chain competed for
   * wall-clock with page grounding and lost. A hit removes every third-party call below.
   */
  const cached = await getCachedIdentity(name, hintForCache);
  if (cached) return { status: "resolved", identity: cached, fromCache: true };

  try {
    // Trim before testing: a whitespace-only `location` is truthy, and passing it
    // through would send a blank country filter to the register.
    // Normalised to ISO because GLEIF's filter matches codes only and answers an
    // unmatched name with an empty 200 rather than an error.
    const hint = isoCountryHint(countryHint);
    let res = name
      ? await resolveViaGleif(name, hint ? { country: hint } : {})
      : undefined;

    /**
     * Renaming recovery. A name search can fail in two ways that look different but mean
     * the same thing here: `no_lei` (nothing holds this name) and `ambiguous` (several
     * entities hold something like it, none clearly right). Measured on this lead, the
     * stored name "Zomato Limited" returns `ambiguous` with four SUBSIDIARIES —
     * Entertainment, Payments, Hyperpure, Foods — and no parent, because the parent is
     * now filed as Eternal Limited.
     *
     * The company's own 301 states where its corporate identity lives, so the domain is
     * evidence we already hold. Candidates derived from it are searched as ordinary name
     * queries, which means GLEIF still adjudicates and `ambiguous` still refuses to
     * guess. Nothing here picks a candidate out of the earlier ambiguous set: attaching a
     * subsidiary's CIN to the parent would fabricate an identity, which is exactly the
     * failure `ambiguous` exists to prevent.
     */
    if (
      corporateDomain &&
      res?.outcome !== "resolved" &&
      !domainAgreesWithName(corporateDomain, name)
    ) {
      /**
       * Candidates are raced CONCURRENTLY, not tried in sequence.
       *
       * Measured: each GLEIF search takes 5-8s, and the generator proposes up to three
       * spellings ("Eternal", "Eternal Limited", "Eternal Ltd"). Sequentially that is up
       * to 24s added to a chain already carrying a 8-14s host probe — which is how the
       * whole resolution came to exceed its budget under live load and return nothing.
       * Concurrently it costs the slowest single search.
       *
       * Ordering is still respected on the result: `candidateNamesFromDomain` returns
       * most-likely-first, so the earliest resolving candidate wins regardless of which
       * request happened to return first. Racing must not change WHICH answer is chosen,
       * only how long it takes to get it.
       */
      const candidates = candidateNamesFromDomain(corporateDomain);
      const settled = await Promise.all(
        candidates.map(async candidate => {
          try {
            return await resolveViaGleif(candidate, hint ? { country: hint } : {});
          } catch {
            return undefined;
          }
        }),
      );
      const winner = settled.find(alt => alt?.outcome === "resolved" && alt.record);
      if (winner) res = winner;
    }

    /**
     * GLEIF is name-keyed, so it misses whenever the register holds a different legal
     * name than the one we searched — measured on Zomato Limited, which was renamed to
     * Eternal Limited in 2025 and returns no GLEIF match under its old name.
     *
     * A CIN harvested from the company's own pages is a valid entry point in its own
     * right: it is the register's primary key, so it needs no name agreement at all.
     * Falling back to it turns a total miss into filed officers plus a registered
     * address, which is most of what the identity block exists to supply.
     */
    if (res?.outcome !== "resolved" || !res.record) {
      if (harvestedCin && isValidCin(harvestedCin)) {
        const fromCin = await identityFromCin(harvestedCin);
        if (fromCin) {
          await putCachedIdentity(name, fromCin);
          return { status: "resolved", identity: fromCin };
        }
        return { status: "no_record" };
      }
      /**
       * `ambiguous` is reported distinctly from `no_record`. They look the same to a
       * caller that only wants an identity, but they mean opposite things about the
       * register: `ambiguous` means the entity is almost certainly there and we refused
       * to guess which row it is, while `no_record` means nothing matched. Collapsing
       * them would make a deliberate refusal indistinguishable from an absence.
       */
      return { status: res?.outcome === "ambiguous" ? "ambiguous" : "no_record" };
    }
    const r = res.record;
    const identity: RegistryIdentity = {
      lei: r.lei,
      legalName: r.legalName,
      country: r.country,
      registeredAs: r.registeredAs,
      legalAddress: r.legalAddress,
      entityStatus: r.entityStatus,
      registrationStatus: r.registrationStatus,
      // Mapped here, at the single point where a GLEIF record becomes a
      // RegistryIdentity, so every downstream consumer — the extract, the lead
      // detail card, the clipboard export — receives the label rather than each
      // having to know that GLEIF speaks in ELF codes.
      legalForm: displayLegalForm(r.legalForm),
      corroborationLevel: r.corroborationLevel,
      lastUpdated: r.lastUpdated,
      source: "GLEIF",
      attribution: res.attribution,
    };

    /**
     * Second hop: GLEIF gives the CIN but not the board. MCA filing data does, keyed
     * by exactly that CIN — so the two chain into a deterministic name-to-officers
     * path with no search engine and no model involved.
     *
     * Deliberately sequential rather than parallel: the CIN is the input, so there is
     * nothing to look up until GLEIF answers. Guarded so an unreachable source leaves
     * the GLEIF identity intact instead of losing it.
     */
    if (identity.registeredAs && isValidCin(identity.registeredAs)) {
      /**
       * Retried, because this hop failing silently is what produced the reported bug.
       *
       * Measured (09 Aug 2026): Infosys and Reliance resolved to valid CINs but reached the
       * merge with zero officers, while a direct probe of the SAME CINs returned 9 and 14
       * officers in under 1.2s. The single attempt was losing to transient contention from
       * the ~140s of concurrent page grounding, and the bare catch made that loss invisible.
       *
       * Two attempts with a short pause, because the observed failure is transient
       * contention rather than a rejection — a source that genuinely has no record answers
       * the same way twice, so a second try costs ~1s and only ever helps.
       */
      let officerHopFailed = false;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const filed = await fetchToflerByCin(identity.registeredAs);
          if (filed.status === "ok" && filed.record.officers.length > 0) {
            identity.filedOfficers = filed.record.officers.map((o: ToflerOfficer) => ({
              name: o.name,
              designation: o.designation,
              din: o.din,
              tenure: o.tenure,
            }));
            identity.filedOfficersSource = filed.record.sourceUrl;
            identity.filedOfficersRetrievedAt = filed.record.retrievedAt;
            officerHopFailed = false;
            break;
          }
          // Answered, but with no officers. For a CIN-bearing entity that is not a
          // credible finding (every registered company files at least one director),
          // so treat it as a failed hop worth one retry.
          officerHopFailed = true;
        } catch {
          officerHopFailed = true;
        }
        if (attempt === 1 && officerHopFailed) await new Promise(r => setTimeout(r, 800));
      }
      /**
       * Recorded on the identity so the caller can tell "board not retrieved" from
       * "board retrieved and empty". Without this the cache guard and the UI would both
       * have to re-derive the same inference from an absence.
       */
      if (officerHopFailed) identity.filedOfficersUnavailable = true;
    }

    // Cached under the name we SEARCHED, so a renamed entity skips the recovery chain on
    // its next extraction rather than re-deriving the same rename.
    await putCachedIdentity(name, identity);
    return { status: "resolved", identity };
  } catch (err) {
    /**
     * The fault this whole restructure exists to fix.
     *
     * Previously this catch returned `undefined`, which the caller could only read as
     * "this company has no registry record". A timeout and a genuine absence produced
     * byte-identical results, so an extraction that dropped 9 filed directors reported
     * clean success. A transport failure is a fact about the NETWORK, not the company,
     * and it must be able to say so.
     */
    return {
      status: "unavailable",
      reason: err instanceof Error ? err.message : "registry lookup failed",
    };
  }
}

/**
 * Identity-or-undefined wrapper, for the call sites that genuinely only want the record.
 *
 * Kept so `unavailable` cannot be silently ignored by NEW code: a caller that wants to
 * distinguish a timeout from an absence must reach for the outcome function and is
 * therefore forced to handle it, rather than receiving `undefined` and assuming.
 */
export async function resolveRegistryIdentity(
  companyName: string,
  countryHint?: string,
  harvestedCin?: string,
  corporateDomain?: string,
): Promise<RegistryIdentity | undefined> {
  const outcome = await resolveRegistryIdentityOutcome(
    companyName,
    countryHint,
    harvestedCin,
    corporateDomain,
  );
  return outcome.status === "resolved" ? outcome.identity : undefined;
}

/**
 * How many addresses to verify at once.
 *
 * Verification is network-bound (DNS, and an SMTP conversation where port 25 is
 * actually usable), so a small pool cuts wall-clock time substantially without
 * looking like abuse to any single mail host. Kept modest deliberately: the
 * point is to remove idle waiting, not to hammer anyone.
 */
export const EMAIL_VERIFY_CONCURRENCY = 6;

/**
 * Run `fn` over `items` with a bounded worker pool, returning results in the
 * SAME order as the input. Order matters here because downstream code picks
 * "the first verified address" — reordering would silently change which
 * contact gets promoted onto the lead.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const width = Math.max(1, Math.min(limit, items.length));
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (true) {
        const i = next++;
        if (i >= items.length) return;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

/* ------------------------------------------------------------------ *
 * "Extract verified info": distills the raw research findings into the
 * decision-maker picture — who founded the company, who currently runs
 * it (deduplicated when the same person) — plus only those emails and
 * phones that pass live verification.
 * ------------------------------------------------------------------ */

export interface VerifiedPerson {
  name: string;
  title: string;
  /** "founder" = established the company, "current" = currently in charge, "both" = same person */
  role: "founder" | "current" | "both";
  /** Appointment/incorporation year when known */
  since: string;
  emails: VerifiedEmail[];
  phones: VerifiedPhone[];
  linkedinUrl: string;
  source: string;
  /**
   * How this person's name and title were obtained.
   *
   * This distinction is the whole basis for trusting the record:
   *   "registry_filing" — filed with the national register, carrying a DIN. The
   *                        strongest tier: a statutory filing, not a web page. Only
   *                        source that can support a currency claim, because the
   *                        register records cessation as well as appointment.
   *   "first_party_page" — read verbatim off a page on the company's own domain
   *                        (a board or leadership page). Self-updating: a company
   *                        removes a departed director from its own board page.
   *   "page_text"        — read verbatim off some other fetched page (About, news,
   *                        aggregator). Literally present, but the page may be old.
   *   "model"            — asserted by the LLM. May be correct, may be from an
   *                        unrelated company on a contaminated aggregator page.
   */
  evidence?: "registry_filing" | "first_party_page" | "page_text" | "model";
  /**
   * Director Identification Number, present only for `registry_filing` people.
   *
   * This is what makes a filed officer verifiable independently of us: a DIN
   * resolves to one natural person in the register, so two directors sharing a
   * common name remain distinguishable.
   */
  din?: string;
  /**
   * URL the name/title pair was literally read from. Absent for `evidence: "model"`,
   * which is exactly the point — an unciteable person is visibly unciteable.
   */
  evidenceUrl?: string;
  /**
   * When the evidence page was retrieved (epoch ms).
   *
   * Officer data has no expiry we can observe: a board page fetched today reflects
   * the board today, but nothing tells us when it will next change. Recording the
   * retrieval time lets the UI say "as published on <date>" instead of implying a
   * live registry check that never happened.
   */
  retrievedAt?: number;
}

export interface VerifiedEmail {
  value: string;
  status: VerificationStatus;
  reason: string;
  method: string;
  /**
   * What was actually proven. "domain_only" means the domain accepts mail but
   * this mailbox was never confirmed — the UI must not call that verified.
   */
  confidence: EmailConfidence;
  /** true when the address sits on the company's own domain */
  onCompanyDomain: boolean;
  isRoleAddress: boolean;
  source: string;
  /**
   * Deliverability grade from the free signal stack merged with any real send
   * outcome. `confirmed_*` values can only come from an actual delivery or
   * bounce, never from DNS.
   */
  grade?: DeliverabilityGrade;
  /** Where the grade came from, so the UI can state it plainly. */
  evidenceBasis?: "real_send" | "dns_assessment" | "none";
  /** One sentence describing exactly what was proven. */
  provenStatement?: string;
  /** True when this address hard-bounced or drew a complaint — never email it. */
  suppressed?: boolean;
}

export interface VerifiedPhone {
  value: string;
  normalized: string;
  status: VerificationStatus;
  reason: string;
  kind: "mobile" | "landline" | "unknown";
  source: string;
}

export interface VerifiedExtract {
  companyDomain: string;
  /** Legal/registered company name if the research clarified it */
  legalName: string;
  /**
   * Authoritative legal-entity identity, when a register could confirm it.
   *
   * Distinct from every other field here: these values come from a registry API,
   * not from a model reading a web page, so they carry a different grade of evidence
   * and the UI must be able to say so. `undefined` means no register was reachable
   * for this entity — never "the company has no identifiers".
   */
  registry?: RegistryIdentity;
  /**
   * Why this extract is thinner than a full run, when a model pass could not execute.
   *
   * The LLM passes classify and summarise data that has already been retrieved, so a
   * rate-limited provider should not discard registry filings and harvested contacts
   * that needed no model at all. When set, the deterministic legs succeeded and the
   * model legs did not — the UI must say so rather than presenting the result as
   * complete, because absence of people here means "not classified", not "none exist".
   */
  degraded?: string;
  /**
   * Company profile facts the leads table renders as columns. Collected here
   * because a lead added manually or by CSV usually arrives with these blank,
   * which left the Industry/Location columns empty forever.
   */
  profile: {
    /** Primary line of business, e.g. "Road freight & logistics" */
    industry: string;
    /** Head-office city, plus region/country when the notes state it */
    location: string;
    /** Employee-count band or company class, e.g. "11-50 employees" */
    companySize: string;
  };
  people: VerifiedPerson[];
  /** Company-level (non person-specific) verified emails */
  companyEmails: VerifiedEmail[];
  /** Company-level verified phones */
  companyPhones: VerifiedPhone[];
  summary: string;
  /**
   * Counts for quick UI display. `confirmedMailboxes` is the only count that
   * means a specific mailbox was proven to exist; `domainOnlyEmails` are
   * addresses whose domain accepts mail but whose mailbox is unproven.
   */
  stats: {
    verifiedEmails: number;
    riskyEmails: number;
    confirmedMailboxes: number;
    domainOnlyEmails: number;
    verifiedPhones: number;
    people: number;
  };
  extractedAt: number;
}

interface RawPerson {
  name: string;
  title: string;
  role: string;
  since: string;
  emails: string[];
  phones: string[];
  linkedinUrl: string;
  source: string;
}

/**
 * Legal-entity identity as held by an official register.
 *
 * Why its own block rather than more loose fields: a CIN read off a web page by a
 * language model and a CIN returned by GLEIF are not the same claim, and flattening
 * them together makes the stronger claim unverifiable. Keeping registry data separate
 * also lets harvested identifiers act as corroboration instead of competing with the
 * authoritative value.
 */
export interface RegistryIdentity {
  /** Legal Entity Identifier, the globally unique 20-character code. */
  lei?: string;
  /** Registered legal name exactly as the register holds it. */
  legalName?: string;
  /** ISO 2-letter country of the legal jurisdiction. */
  country?: string;
  /** The entity's number in its own national register, e.g. an Indian CIN. */
  registeredAs?: string;
  /** Registered office address as held by the register. */
  legalAddress?: string;
  /** Entity status per the register: ACTIVE / INACTIVE. */
  entityStatus?: string;
  /** LEI registration status: ISSUED / LAPSED / RETIRED. */
  registrationStatus?: string;
  /** Legal form, e.g. "Public Limited Company". */
  legalForm?: string;
  /** How well the register corroborated the record. */
  corroborationLevel?: string;
  /** ISO date the register last updated the record. */
  lastUpdated?: string;
  /** Which register answered, for display and audit. */
  source: string;
  /** Verbatim attribution text the register requires us to show. */
  attribution?: string;
  /**
   * Identifiers found in page text by the deterministic harvester.
   *
   * Kept even when `lei`/`registeredAs` are populated: agreement between an
   * independently harvested CIN and the registry value is real corroboration, and
   * disagreement is a signal worth surfacing rather than hiding. These were already
   * being extracted by `harvestContacts` and then silently discarded.
   */
  harvestedIds?: { value: string; source: string }[];
  /**
   * Officers as filed with the national register, sourced from MCA filing data.
   *
   * Separate from the `people` list because this is a filing-derived claim with a
   * DIN behind each name, not a name a model read off a web page. Populated only
   * for Indian companies, and only when a CIN is known.
   */
  filedOfficers?: {
    name: string;
    designation: string;
    din?: string;
    tenure?: string;
  }[];
  /** Which source supplied `filedOfficers`, for display and audit. */
  filedOfficersSource?: string;
  /** When `filedOfficers` was retrieved, so staleness is visible rather than assumed. */
  filedOfficersRetrievedAt?: string;
  /**
   * True when the officer hop was attempted and did not yield a board, so the absence of
   * `filedOfficers` is a retrieval failure rather than a fact about the company. Keeps the
   * cache guard and the UI from having to infer intent from an empty array.
   */
  filedOfficersUnavailable?: boolean;
}

interface RawExtract {
  companyDomain: string;
  legalName: string;
  industry: string;
  location: string;
  companySize: string;
  people: RawPerson[];
  companyEmails: { value: string; source: string }[];
  companyPhones: { value: string; source: string }[];
  summary: string;
}

function normalizeRole(role: string): "founder" | "current" | "both" {
  const r = (role || "").toLowerCase();
  if (r.includes("both")) return "both";
  if (r.includes("found") || r.includes("establish") || r.includes("promoter") || r.includes("original")) return "founder";
  return "current";
}

/**
 * Placeholder answers a model reaches for when it does not actually know.
 * These must become empty so the column keeps showing an honest "—" instead of
 * the word "Unknown" pretending to be data.
 */
const PROFILE_NON_ANSWERS = new Set([
  "unknown", "n/a", "na", "none", "not available", "not found", "not specified",
  "not stated", "not disclosed", "not applicable", "unspecified", "undisclosed",
  "-", "--", "—", "?", "tbd", "null", "nil", "no data", "no information",
]);

/** Trim an LLM profile string, dropping non-answers and over-long noise. */
export function cleanProfileValue(value: string | undefined | null, maxLength: number): string {
  const s = (value || "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  if (PROFILE_NON_ANSWERS.has(s.toLowerCase().replace(/[.]+$/, ""))) return "";
  return s.slice(0, maxLength);
}

/**
 * The model sometimes ignores the "2-5 words" instruction and returns a full
 * list of activities (e.g. "Road transportation, parcel services, household
 * shifting, and mini truck rentals"). The Industry column is narrow, so keep the
 * leading (primary) activity and drop the trailing list rather than letting the
 * cell truncate mid-word. The full text stays available in the stored extract.
 */
const INDUSTRY_MAX_WORDS = 6;

export function condenseIndustry(value: string): string {
  const s = cleanProfileValue(value, 255);
  if (!s) return "";
  if (s.split(" ").length <= INDUSTRY_MAX_WORDS) return s;
  // Prefer a natural break: the first comma / slash / semicolon / "and" segment.
  const firstSegment = (s.split(/\s*[,;/]\s*|\s+and\s+/i)[0] ?? s).trim();
  if (firstSegment && firstSegment.split(" ").length <= INDUSTRY_MAX_WORDS) return firstSegment;
  // No usable break — hard-cap the words so the cell never truncates mid-word.
  return (firstSegment || s).split(" ").slice(0, INDUSTRY_MAX_WORDS).join(" ");
}

function domainOf(url: string): string {
  const cleaned = (url || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
  return cleaned.split(/[/?#]/)[0] ?? "";
}

/** Verify one email and shape it for storage. */
async function toVerifiedEmail(value: string, source: string, companyDomain: string): Promise<VerifiedEmail | null> {
  if (!isValidEmail(value)) return null;
  const v = await verifyEmailDeep(value);
  if (v.status === "invalid") return null; // only working addresses are kept

  // Merge in the deliverability verdict: free DNS signals plus, when this
  // address has been emailed before, the ground truth from that send. A prior
  // hard bounce means we drop the address entirely rather than offer it again.
  let grade: DeliverabilityGrade | undefined;
  let evidenceBasis: "real_send" | "dns_assessment" | "none" | undefined;
  let provenStatement: string | undefined;
  let suppressed: boolean | undefined;
  try {
    const d = await getOrAssess(v.email);
    if (d.grade === "confirmed_invalid" || d.grade === "hard_invalid") return null;
    grade = d.grade;
    evidenceBasis = d.evidenceBasis;
    provenStatement = d.provenStatement;
    suppressed = d.suppressed;
  } catch {
    // Assessment is an enhancement, not a gate — fall back to the DNS-level result.
  }

  return {
    value: v.email,
    status: v.status,
    reason: v.reason,
    method: v.method,
    confidence: v.confidence,
    onCompanyDomain: !!companyDomain && v.domain === companyDomain,
    isRoleAddress: v.isRoleAddress,
    source: (source || "web research").slice(0, 300),
    grade,
    evidenceBasis,
    provenStatement,
    suppressed,
  };
}

function toVerifiedPhone(value: string, source: string): VerifiedPhone | null {
  if (!isValidPhone(value)) return null;
  const v = verifyPhone(value);
  if (v.status === "invalid") return null;
  return {
    value: v.phone,
    normalized: v.normalized,
    status: v.status,
    reason: v.reason,
    kind: v.kind,
    source: (source || "web research").slice(0, 300),
  };
}

/**
 * Merge duplicate people: the same human appearing as both founder and current
 * director collapses into a single entry with role "both" (no redundant rows).
 */
export function dedupePeople(people: VerifiedPerson[]): VerifiedPerson[] {
  const byName = new Map<string, VerifiedPerson>();
  for (const p of people) {
    // Variant-aware so "Tarun Mehta" and the filed "Tarun Sanjay Mehta" collapse into
    // one row. Exact-string keying left the same director listed twice at two evidence
    // tiers, which a reader can only interpret as two different people.
    const exact = p.name.trim().toLowerCase().replace(/\s+/g, " ").replace(/^(mr|mrs|ms|dr)\.?\s+/i, "");
    const key =
      findPersonKey(p.name, Array.from(byName, ([k, v]) => [k, v.name] as [string, string])) ?? exact;
    const existing = byName.get(key);
    if (!existing) {
      byName.set(exact, p);
      continue;
    }
    // Same person found in both capacities → single entry, role "both"
    existing.role = existing.role === p.role ? existing.role : "both";
    // Keep the more complete spelling: a middle name present in one source and absent
    // in the other is the same person, and the fuller form is the legal one.
    if (p.name.trim().split(/\s+/).length > existing.name.trim().split(/\s+/).length) {
      existing.name = p.name.trim();
    }
    existing.title = [existing.title, p.title]
      .map(t => t.trim()).filter(Boolean)
      .filter((t, i, arr) => arr.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i)
      .join(" / ").slice(0, 200);
    existing.since = existing.since || p.since;
    existing.linkedinUrl = existing.linkedinUrl || p.linkedinUrl;
    /**
     * A DIN is issued to a PERSON, not to a capacity, so whichever of the merged rows
     * carries one, the surviving row must keep it. Measured on Eternal Limited: MCA
     * files Deepinder Goyal twice, as Managing Director (DIN 02613583) and as CEO
     * (no DIN, since the CEO capacity is not a directorship). The CEO row merged last
     * and silently dropped the DIN, so the person rendered without the single
     * strongest identifier the register provides — while less senior directors kept
     * theirs, which reads as though his was never filed.
     */
    existing.din = existing.din || p.din;
    /**
     * Evidence must ratchet toward the strongest claim, never away from it. Both rows
     * here are registry-filed, but a page-harvested or model row merging into a filed
     * one previously overwrote the tier in arrival order, downgrading a statutory
     * record to a guess purely because of loop position.
     */
    const tierRank = (e: VerifiedPerson["evidence"]): number =>
      e === "registry_filing" ? 0 : e === "first_party_page" ? 1 : e === "page_text" ? 2 : 3;
    if (tierRank(p.evidence) < tierRank(existing.evidence)) {
      existing.evidence = p.evidence;
      existing.evidenceUrl = p.evidenceUrl ?? existing.evidenceUrl;
      existing.retrievedAt = p.retrievedAt ?? existing.retrievedAt;
    }
    const seenE = new Set(existing.emails.map(e => e.value));
    for (const e of p.emails) if (!seenE.has(e.value)) { existing.emails.push(e); seenE.add(e.value); }
    const seenP = new Set(existing.phones.map(x => x.normalized || x.value));
    for (const ph of p.phones) if (!seenP.has(ph.normalized || ph.value)) { existing.phones.push(ph); seenP.add(ph.normalized || ph.value); }
    if (p.source && !existing.source.includes(p.source)) {
      existing.source = `${existing.source}; ${p.source}`.slice(0, 300);
    }
  }
  return Array.from(byName.values());
}

/** Order: people who both founded and still run the company first, then current, then founders. */
function rolePriority(role: VerifiedPerson["role"]): number {
  return role === "both" ? 0 : role === "current" ? 1 : 2;
}

/**
 * Query set for the leadership/verification pass.
 *
 * Registry aggregators are named explicitly because they are the only sources
 * that distinguish an *active* director from a resigned one, which is the whole
 * point of this pass — the previous built-in prompt could ask the model to check
 * that; now the queries have to reach those pages directly.
 */
export function verifiedResearchQueries(lead: Lead): string[] {
  const name = lead.companyName.trim();
  const where = (lead.location || "").trim();
  const site = (lead.website || "").trim();
  const domain = site ? site.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] : "";
  return [
    `${name} ${where} directors founder incorporated`.trim(),
    `${name} zaubacorp tofler mca directors`,
    `${name} ${where} about us team leadership`.trim(),
    domain ? `${domain} contact email phone` : `${name} contact email phone`,
    `${name} ${where} company profile employees industry`.trim(),
    `${name} linkedin`,
  ].filter(Boolean);
}

/** Same reasoning as enrichment: leadership evidence is spread thin across pages. */
export const VERIFIED_SNIPPET_LIMIT = 12;

/**
 * JSON schema handed to the built-in provider for the extraction call.
 *
 * The prompt already describes every field, so this is not documentation — it is
 * the shape *guarantee* that the local path cannot give us. The local model's
 * recurring failure mode is returning `people` as a joined string, or dropping a
 * key entirely when it has no value for it; `additionalProperties: false` plus a
 * complete `required` list makes both impossible on the built-in path.
 *
 * `required` deliberately lists every key rather than only the indispensable ones:
 * the OpenAI-style strict-schema dialect the built-in gateway uses treats absent
 * keys as a violation, and callers downstream index into all nine. An empty string
 * or empty array is a valid, meaningful answer here ("we found nothing"), so
 * requiring presence costs no accuracy.
 */
export const VERIFIED_EXTRACT_SCHEMA = {
  name: "verified_extract",
  schema: {
    type: "object",
    additionalProperties: false,
    required: [
      "companyDomain",
      "legalName",
      "industry",
      "location",
      "companySize",
      "people",
      "companyEmails",
      "companyPhones",
      "summary",
    ],
    properties: {
      companyDomain: { type: "string" },
      legalName: { type: "string" },
      industry: { type: "string" },
      location: { type: "string" },
      companySize: { type: "string" },
      people: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "title", "role", "since", "emails", "phones", "linkedinUrl", "source"],
          properties: {
            name: { type: "string" },
            title: { type: "string" },
            role: { type: "string", enum: ["founder", "current", "both"] },
            since: { type: "string" },
            emails: { type: "array", items: { type: "string" } },
            phones: { type: "array", items: { type: "string" } },
            linkedinUrl: { type: "string" },
            source: { type: "string" },
          },
        },
      },
      companyEmails: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["value", "source"],
          properties: { value: { type: "string" }, source: { type: "string" } },
        },
      },
      companyPhones: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["value", "source"],
          properties: { value: { type: "string" }, source: { type: "string" } },
        },
      },
      summary: { type: "string" },
    },
  },
} as const satisfies { name: string; schema: Record<string, unknown> };

/**
 * Schema for pass 1 — people only.
 *
 * The nine-field single call was the wrong unit of work. Measured on the user's
 * box, the shipped field-by-field prompt exceeded 316s while identical snippets
 * under a short prompt finished in 27.9s, and the model still ignored parts of
 * the contract (`people` as a semicolon string in 2 of 3 probes). Two focused
 * calls each fit comfortably inside the ceiling and each has a contract short
 * enough to be followed.
 */
export const PEOPLE_PASS_SCHEMA = {
  name: "people_pass",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["people"],
    properties: {
      people: VERIFIED_EXTRACT_SCHEMA.schema.properties.people,
    },
  },
} as const satisfies { name: string; schema: Record<string, unknown> };

/** Schema for pass 2 — company profile and company-level channels. */
export const PROFILE_PASS_SCHEMA = {
  name: "profile_pass",
  schema: {
    type: "object",
    additionalProperties: false,
    required: [
      "companyDomain",
      "legalName",
      "industry",
      "location",
      "companySize",
      "companyEmails",
      "companyPhones",
      "summary",
    ],
    properties: {
      companyDomain: { type: "string" },
      legalName: { type: "string" },
      industry: { type: "string" },
      location: { type: "string" },
      companySize: { type: "string" },
      companyEmails: VERIFIED_EXTRACT_SCHEMA.schema.properties.companyEmails,
      companyPhones: VERIFIED_EXTRACT_SCHEMA.schema.properties.companyPhones,
      summary: { type: "string" },
    },
  },
} as const satisfies { name: string; schema: Record<string, unknown> };

/**
 * Shared warning about numbers that sit beside director names on registry pages.
 *
 * Not hypothetical: reading Tofler's body text, a regex for phone numbers matched
 * `00525200`, `00533173`, `00944105` — these are DINs (Director Identification
 * Numbers), not phones. Without this line the model emits them as phone numbers
 * with total confidence, and the verification layer cannot catch it because they
 * are structurally plausible digit runs.
 */
const DIN_WARNING =
  `Registry pages list an 8-digit DIN (Director Identification Number) next to each director, and a CIN like "U15400GJ1995PTC027555" for the company. These are identifiers, NEVER phone numbers or emails. Never emit a DIN or CIN as a phone number.`;

/** Snippets kept for each focused pass. */
export const VERIFIED_PAGE_LIMIT = 5;

/**
 * Hard cap on the total evidence block sent to the AI.
 * 5 pages × 4000 chars + 12 snippets can exceed 25,000 chars for large companies
 * like Zoho, causing 300s+ extraction times. 12,000 chars is enough to hold all
 * contact data (emails, phones, directors) while keeping the AI call under ~30s.
 */
const MAX_EVIDENCE_CHARS = 12_000;

/**
 * Runs a focused research pass on leadership history, then verifies every
 * email/phone through the free verification layer. Existing enrichment
 * findings are used as input context so nothing already discovered is lost.
 *
 * Now entirely on the self-hosted stack. The AI portion shrank from three
 * built-in calls (two web-search research passes plus a distill) to one Jina Reader
 * query set and one local extraction call. Everything after the model — domain
 * normalisation, live email/phone verification, dedupe, merge with prior
 * enrichment, and the confirmed-first prioritisation — is unchanged, because
 * that layer is what actually establishes truth here; the model only proposes
 * candidates for it to test.
 */
export async function extractVerifiedInfo(lead: Lead, enrichment: EnrichedContact | null): Promise<VerifiedExtract> {
  const stageStart = Date.now();
  const stageTimings: Record<string, number> = {};
  const mark = (name: string, from: number) => {
    stageTimings[name] = Date.now() - from;
  };

  const identity = [
    `Company: ${lead.companyName}`,
    lead.location ? `Location: ${lead.location}` : "",
    lead.industry ? `Industry: ${lead.industry}` : "",
    lead.website ? `Website: ${lead.website}` : "",
  ].filter(Boolean).join("\n");

  const priorFindings = enrichment
    ? [
        enrichment.summary ? `Summary: ${enrichment.summary}` : "",
        enrichment.emails.length ? `Emails already found:\n${enrichment.emails.map(e => `- ${e.value} (${e.source})`).join("\n")}` : "",
        enrichment.phones.length ? `Phones already found:\n${enrichment.phones.map(p => `- ${p.value} (${p.source})`).join("\n")}` : "",
        enrichment.management.length ? `People already found:\n${enrichment.management.map(m => `- ${m.name} — ${m.title} (${m.source})`).join("\n")}` : "",
      ].filter(Boolean).join("\n\n")
    : "";

  // Leadership-history research: who established the company, who runs it now.
  const researchStart = Date.now();
  // Registry identity, started NOW rather than awaited later: it is an independent
  // network call against GLEIF, so overlapping it with page grounding costs no extra
  // wall-clock time. Deliberately not awaited here — see the settle below.
  //
  // The corporate-host probe runs FIRST and is awaited, because its result is an input
  // to registry resolution rather than a parallel enhancement: a renamed parent can only
  // be found under the name its current domain implies. It costs a few concurrent
  // requests against the company's own site, never throws, and returns null for the
  // common case of a company that has not moved — measured: zomato.com -> eternal.com,
  // nykaa.com -> null.
  /**
   * The host probe is NOT awaited here any more.
   *
   * Measured at 8-14s, it was blocking the start of both the registry chain AND page
   * grounding, so its cost was paid in full before any other work began. It is only
   * needed to propose candidate names, and only when the plain name search fails — which
   * is the uncommon case. Awaiting it up front bought nothing and spent the part of the
   * latency budget that the registry chain later ran out of.
   *
   * Now it runs concurrently and is awaited INSIDE the resolution, at the exact point
   * its answer is first required.
   */
  const corporateMovePromise = lead.website
    ? findCorporateHostMove(lead.website).catch(() => null)
    : Promise.resolve(null);
  const registryOutcomePromise = (async (): Promise<RegistryOutcome> => {
    const hintedName = lead.companyName;
    const hint = (lead.location || "").trim() || undefined;
    // Try the stored name with no host probe at all. For a company that has not been
    // renamed — the overwhelming majority — this resolves and the probe is never awaited.
    const first = await resolveRegistryIdentityOutcome(hintedName, hint, undefined, undefined);
    if (first.status === "resolved") return first;
    // Only a name miss justifies waiting for the probe.
    const move = await corporateMovePromise;
    if (!move?.domain) return first;
    return resolveRegistryIdentityOutcome(hintedName, hint, undefined, move.domain);
  })();
  const registryPromise = registryOutcomePromise.then(o =>
    o.status === "resolved" ? o.identity : undefined,
  );
  // Page bodies, not just snippets. Snippet-only grounding was the actual cause of
  // the thin output the user compared against the reference run: on the reference
  // company the snippets contained no emails and no phone numbers at all, while
  // the page bodies contained 3 emails, 12 phones and 9 director names.
  let grounding: Awaited<ReturnType<typeof groundWithPages>> | null = null;
  try {
    grounding = await groundWithPages(
      verifiedResearchQueries(lead),
      lead.companyName,
      VERIFIED_SNIPPET_LIMIT,
      VERIFIED_PAGE_LIMIT,
    );
  } catch {
    // Jina Reader search is unavailable.
    // Fall through with null grounding — if prior enrichment data exists we can
    // still run the distillation pass; otherwise we return an empty result.
    grounding = null;
  }
  mark("research", researchStart);

  // Page text first: it is the higher-quality evidence, and if generation is cut
  // short the model will have read the good material already.
  const notes = [
    grounding?.pageText ? `PAGE CONTENT (read directly from the sources):\n\n${grounding.pageText}` : "",
    grounding?.snippets ? `SEARCH SNIPPETS:\n\n${grounding.snippets}` : "",
  ].filter(Boolean);

  if (notes.length === 0 && !priorFindings) {
    // No web evidence and nothing carried over from enrichment.
    // Return an empty-but-valid result so the lead does not stay in "failed" state.
    // The register is still consulted: identity does not depend on page retrieval, and
    // an LEI plus registered address is a materially better answer than nothing.
    const registryOnly = await registryPromise;
    const emptyResult: VerifiedExtract = {
      companyDomain: domainOf(lead.website ?? ""),
      legalName: registryOnly?.legalName ?? "",
      registry: registryOnly,
      profile: { industry: lead.industry ?? "", location: lead.location ?? "", companySize: lead.companySize ?? "" },
      people: [],
      companyEmails: [],
      companyPhones: [],
      summary: registryOnly
        ? "Web pages could not be retrieved, so no contact details were found. Legal identity below was confirmed against the GLEIF register."
        : "Web search unavailable — verified extraction could not be completed at this time.",
      stats: { verifiedEmails: 0, riskyEmails: 0, confirmedMailboxes: 0, domainOnlyEmails: 0, verifiedPhones: 0, people: 0 },
      extractedAt: Date.now(),
    };
    return emptyResult;
  }

  const rawEvidence = [...notes, priorFindings].filter(Boolean).join("\n\n---\n\n");
  const evidence = rawEvidence.length > MAX_EVIDENCE_CHARS
    ? rawEvidence.slice(0, MAX_EVIDENCE_CHARS) + "\n\n[Evidence truncated to fit model context]"
    : rawEvidence;
  const userPrompt = `TARGET COMPANY:
${identity}

RESEARCH NOTES:

${evidence}`;

  const distillStart = Date.now();

  /**
   * Both LLM passes below are classification/judgement layers over data that has
   * ALREADY been retrieved and, in the registry case, already verified. When a
   * provider is rate-limited, letting the call throw discards work that never needed
   * a model: Ather's seven directors came from an MCA filing with DINs attached, and
   * a 429 on the people pass threw all of them away along with the harvested emails,
   * phones and CIN.
   *
   * So a provider failure degrades the result instead of failing it. The extraction
   * continues with empty model output, and everything deterministic — registry
   * identity, filed officers, harvested contacts — still reaches the user. The reason
   * is recorded on the extract so the UI can say "AI classification unavailable"
   * rather than silently presenting a thinner result as complete.
   */
  let degraded: string | undefined;
  const softJsonCall = async <T,>(fn: () => Promise<T>, fallback: T, label: string): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`[verifiedExtraction] ${label} unavailable, continuing with deterministic data only: ${msg}`);
      degraded = degraded ? `${degraded}; ${msg}` : msg;
      return fallback;
    }
  };

  /* ----------------------------------------------------------------- *
   * Pass 1 — people.
   *
   * Split from the profile pass because a single nine-field call was both too
   * slow (>316s measured, against a prompt that finished in 27.9s when short)
   * and too unreliable (the contract was partly ignored). The two passes run
   * SEQUENTIALLY: the user's box serves one request at a time, so parallelism
   * here would only queue and push both toward their timeouts.
   * ----------------------------------------------------------------- */
  const peopleRaw = await softJsonCall(() => providerJsonCall<{ people: RawPerson[] }>({
    label: "verifiedExtraction.people",
    userId: lead.userId,
    maxTokens: 4000,
    timeoutMs: EXTRACTION_TIMEOUT_MS,
    schema: PEOPLE_PASS_SCHEMA,
    system: `List the people who founded or currently run the TARGET company. Return one key: "people".

"people" is an array of {"name","title","role","since","emails","phones","linkedinUrl","source"}.
- Only REAL named individuals. No committees, departments, or company names.
- role is exactly "founder" (established it, no longer in charge), "current" (currently in charge), or "both" (established it AND still in charge). One entry per person — if someone founded and still runs it, that is a single "both" entry, never two.
- EXCLUDE anyone the notes describe as resigned, former, ex-, or inactive.
- since = 4-digit year as a string when the notes state it, else "".
- emails/phones: arrays of plain strings, only values the notes attribute to THAT named person. Copy them exactly. If none, use [].
- source: the URL the person was found on.
- ${DIN_WARNING}
- Only the TARGET company. Notes often mention similarly-named businesses and group companies — ignore them.`,
    user: userPrompt,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      const people: RawPerson[] = asArray(rec.people)
        .map(item => {
          if (!item || typeof item !== "object") return null;
          const p = item as Record<string, unknown>;
          const name = asString(p.name ?? p.person, 120);
          if (!name) return null;
          return {
            name,
            title: asString(p.title ?? p.role_title ?? p.designation, 200),
            // `role` is validated rather than trusted: normalizeRole() below is the
            // real gate, but keeping a string here preserves the RawPerson shape.
            role: asString(p.role, 20),
            since: asString(p.since ?? p.year, 10),
            emails: asArray(p.emails).map(e => asString(e, 320)).filter(Boolean),
            phones: asArray(p.phones).map(v => asString(v, 40)).filter(Boolean),
            linkedinUrl: asString(p.linkedinUrl ?? p.linkedin, 300),
            source: asString(p.source ?? p.url, 300),
          };
        })
        .filter((x): x is RawPerson => !!x);
      return { people };
    },
  }), { people: [] as RawPerson[] }, "people pass");

  /* ----------------------------------------------------------------- *
   * Pass 2 — company profile and company-level channels.
   *
   * Conditionally skipped. This is the second-biggest per-lead LLM cost, and on a
   * registered company most of what it returns is already known from stronger
   * sources: GLEIF supplies the legal name, registered address and legal form,
   * and the regex harvester supplies the company's emails and phones from the
   * pages we already fetched. Asking a model to restate a registry filing is
   * paying tokens for a worse copy of data we already hold.
   *
   * It is NOT skipped unconditionally, because three fields have no deterministic
   * source at all — `industry`, `companyDomain` and `summary`. Deleting the call
   * outright would have quietly degraded every lead to save quota, so the gate
   * below requires that those three are independently covered too: the domain
   * from the lead's own website, the industry from the lead record, and the
   * summary reconstructed from the registry facts rather than invented.
   * ----------------------------------------------------------------- */
  /**
   * Settled here rather than after the passes. The promise was STARTED before
   * grounding began (see `registryPromise` above), so by this point it has almost
   * always already resolved and awaiting it costs no measurable wall-clock time —
   * but its result is what decides whether the profile call is needed at all.
   */
  const registryOutcome = await registryOutcomePromise;
  const registryEarly = registryOutcome.status === "resolved" ? registryOutcome.identity : undefined;
  /**
   * A register we could not REACH is recorded as degradation; a register that answered
   * and held nothing is not.
   *
   * This is the distinction whose absence caused the reported bug. On 09 Aug the Zomato
   * lead resolved to 9 filed directors on one run and zero on the next, and both runs
   * reported clean success — because a timed-out lookup and a genuine absence were the
   * same `undefined`. Without this the UI can only say "no named person found", which
   * reads as a finding about the company when it is actually a fact about our network.
   */
  if (registryOutcome.status === "unavailable") {
    const msg = `registry lookup unavailable (${registryOutcome.reason})`;
    console.log(`[verifiedExtraction] ${lead.companyName}: ${msg}`);
    degraded = degraded ? `${degraded}; ${msg}` : msg;
  }
  /**
   * Identifier-only harvest over the already-fetched pages. No network: the same
   * regex pass the full harvest runs later, used here only to answer "do we
   * already have company contact channels?".
   */
  const preHarvest = harvestContacts(
    (grounding?.pages ?? []).map(pb => ({ url: pb.url, content: pb.fullText || pb.text })),
    { ownDomain: domainOf(lead.website ?? "") },
  );
  const leadDomain = domainOf(lead.website ?? "");
  /**
   * Every field the profile pass would fill must already have a source. A partial
   * match is not enough — one missing field means the call still earns its tokens.
   */
  const profileCoveredByRegistry = Boolean(
    registryEarly?.legalName &&
    registryEarly?.legalAddress &&
    registryEarly?.legalForm &&
    (preHarvest.emails.length > 0 || preHarvest.phones.length > 0) &&
    leadDomain &&
    (lead.industry || "").trim()
  );
  /**
   * The gate must short-circuit the CALL, not filter its result. Awaiting the
   * provider and then discarding the answer would spend exactly the tokens this
   * change exists to save, so the conditional wraps the await itself.
   */
  const profileRawResult = profileCoveredByRegistry ? null : await softJsonCall(() => providerJsonCall<Omit<RawExtract, "people">>({
    label: "verifiedExtraction.profile",
    userId: lead.userId,
    maxTokens: 4000,
    timeoutMs: EXTRACTION_TIMEOUT_MS,
    schema: PROFILE_PASS_SCHEMA,
    system: `Summarise the TARGET company's profile and its general contact channels. Use exactly these keys: "companyDomain", "legalName", "industry", "location", "companySize", "companyEmails", "companyPhones", "summary".

- companyDomain: the company's own official domain, lowercase, no protocol or www (e.g. "acme.co.in"). This is a DOMAIN NAME — never an industry, category, or description. If the notes show no domain, return "".
- legalName: the registered legal name if the notes state it, else "".
- industry: primary line of business in 2-5 words as a person would say it (e.g. "Snack foods manufacturing"). Base it on what the notes say the company DOES. "" only if the notes say nothing about that.
- location: head-office city, plus state/region and country when stated (e.g. "Rajkot, Gujarat, India"). Not a branch or mailing address.
- companySize: employee-count band if stated (e.g. "11-50 employees"), otherwise the registry company class (e.g. "Private limited company"). "" if neither appears.
- companyEmails / companyPhones: arrays of {"value","source"} for GENERAL company channels only — not values belonging to a named individual. Copy each value exactly as written. Omit masked, partial, or placeholder values.
- ${DIN_WARNING}
- summary: 2-4 sentences on what the company does, who runs it, and which sources confirmed it.
- Only the TARGET company — ignore similarly-named businesses in the notes.`,
    user: userPrompt,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      const profileRec = (rec.profile && typeof rec.profile === "object" ? rec.profile : {}) as Record<string, unknown>;
      return {
        companyDomain: asString(rec.companyDomain ?? rec.domain, 253),
        legalName: asString(rec.legalName, 300),
        // Accept either the flat keys asked for or a nested `profile` object —
        // the model drifts between the two and both carry the same facts.
        industry: asString(rec.industry ?? profileRec.industry, 200),
        location: asString(rec.location ?? profileRec.location, 200),
        companySize: asString(rec.companySize ?? profileRec.companySize, 150),
        companyEmails: asArray(rec.companyEmails)
          .map(i => asValueSource(i, "web research"))
          .filter((x): x is { value: string; source: string } => !!x),
        companyPhones: asArray(rec.companyPhones)
          .map(i => asValueSource(i, "web research"))
          .filter((x): x is { value: string; source: string } => !!x),
        summary: asString(rec.summary, 2000),
      };
    },
  }), {
    // Degradation must not be a regression. An empty fallback here overwrote fields
    // the lead already carried — a rate-limited model turned a populated "E-retail /
    // India" into blanks, which is worse than the pre-extraction state. Fall back to
    // what is already known: registry first (citable), then the lead's own stored
    // values, then the deterministic harvest for contacts.
    companyDomain: leadDomain,
    legalName: registryEarly?.legalName ?? "",
    industry: (lead.industry || "").trim(),
    location: registryEarly?.legalAddress ?? (lead.location || "").trim(),
    companySize: displayLegalForm(registryEarly?.legalForm) || (lead.companySize || "").trim(),
    companyEmails: preHarvest.emails.map(e => ({ value: e.value, source: e.source })),
    companyPhones: preHarvest.phones.map(p => ({ value: p.value, source: p.source })),
    summary: "",
  }, "profile pass");

  /**
   * When the gate is satisfied the model output is replaced by the deterministic
   * equivalents. Note the direction of substitution: registry values were already
   * given precedence over model values further down, so this loses nothing that
   * would have survived anyway — it just avoids generating it first.
   */
  const profileRaw = profileRawResult === null
    ? {
        companyDomain: leadDomain,
        legalName: registryEarly?.legalName ?? "",
        industry: (lead.industry || "").trim(),
        // The registered office, stated as such. Not relabelled as a head office:
        // for most registered companies they coincide, but where they differ the
        // register is the address we can actually cite.
        location: registryEarly?.legalAddress ?? (lead.location || "").trim(),
        // GLEIF gives the legal form as an ISO 20275 ELF *code* ("DDKQ"), not a name.
        // Substituting it raw put a four-letter code in the company-size field —
        // worse than the model paraphrase it replaced. Map it to its published label.
        companySize: displayLegalForm(registryEarly?.legalForm) || (lead.companySize || "").trim(),
        // The gate is satisfied by having harvested contacts, so those contacts must
        // be carried through. An earlier revision substituted empty arrays here,
        // discarding the very email/phone that authorised the skip.
        companyEmails: preHarvest.emails.map(e => ({ value: e.value, source: e.source })),
        companyPhones: preHarvest.phones.map(p => ({ value: p.value, source: p.source })),
        summary: `Legal identity confirmed against the ${registryEarly?.source ?? "registry"} register (${registryEarly?.legalName}${registryEarly?.registeredAs ? `, ${registryEarly.registeredAs}` : ""}). Contact channels below were read directly from the company's own pages. AI summarisation was skipped because every field it would fill was already available from the register and the fetched pages.`,
      }
    : profileRawResult;

  const raw: RawExtract = { ...profileRaw, people: peopleRaw.people };
  mark("distill", distillStart);

  const companyDomain = domainOf(raw.companyDomain || lead.website || "");

  // Verify people's contacts
  const verifyStart = Date.now();
  const people: VerifiedPerson[] = [];
  for (const p of (raw.people || []).slice(0, 15)) {
    if (!isValidName(p.name)) continue;
    const emails = (await Promise.all(
      (p.emails || []).slice(0, 6).map(e => toVerifiedEmail(e, p.source || "leadership research", companyDomain)),
    )).filter((e): e is VerifiedEmail => !!e);
    const phones = (p.phones || []).slice(0, 6)
      .map(ph => toVerifiedPhone(ph, p.source || "leadership research"))
      .filter((x): x is VerifiedPhone => !!x);
    people.push({
      name: p.name.trim(),
      title: (p.title || "").trim().slice(0, 200),
      role: normalizeRole(p.role),
      since: /^\d{4}$/.test((p.since || "").trim()) ? p.since.trim() : "",
      emails,
      phones,
      linkedinUrl: /^https?:\/\/(www\.)?linkedin\.com\//i.test((p.linkedinUrl || "").trim()) ? p.linkedinUrl.trim() : "",
      source: (p.source || "leadership research").slice(0, 300),
      // Everything from the LLM pass is marked `model` up front. Anything the
      // deterministic harvester can corroborate is upgraded below.
      evidence: "model",
    });
  }

  // ---------------------------------------------------------------------------
  // Deterministic officer harvest.
  //
  // Same rationale as the contact harvester: the model is a recall bottleneck. On a
  // board page listing eleven directors it typically names three or four. Regex has
  // perfect recall over literal text, so every (name, title) pair visibly present on
  // a fetched page reaches the list.
  //
  // It also supplies the provenance the model cannot: each harvested pair carries the
  // URL it was read from. That is what separates "Nykaa publishes this director on its
  // own board page" from "a model asserted this director", which previously looked
  // identical in the output.
  //
  // Harvest runs on fullText for the same reason as contacts — the eleventh director
  // is routinely past any prompt-sized window.
  const officerCandidates = harvestOfficers(
    (grounding?.pages ?? []).map(pb => ({ url: pb.url, text: pb.fullText || pb.text })),
  );
  const retrievedAt = Date.now();

  // Upgrade model-asserted people that the harvester independently corroborates, then
  // append the ones the model missed entirely.
  const nameKey = (n: string) => n.toLowerCase().replace(/[^a-z]/g, "");
  const byName = new Map(people.map(p => [nameKey(p.name), p]));

  for (const cand of officerCandidates) {
    if (!isValidName(cand.name)) continue;
    const key = nameKey(cand.name);
    const existing = byName.get(key);
    if (existing) {
      // Corroboration: the model named this person AND they appear verbatim on a
      // fetched page. Attach the citation and upgrade the evidence tier.
      if (existing.evidence === "model") {
        existing.evidence = cand.fromOfficerPage ? "first_party_page" : "page_text";
        existing.evidenceUrl = cand.source;
        existing.retrievedAt = retrievedAt;
        // Prefer the published title over the model's paraphrase — the page is the
        // company's own wording, which matters for titles like "CEO Designate".
        if (cand.title) existing.title = cand.title.slice(0, 200);
      }
      continue;
    }
    // A person the model omitted. Contacts are left empty rather than guessed: the
    // harvester found a name and title, not an inbox.
    const person: VerifiedPerson = {
      name: cand.name.trim(),
      title: cand.title.slice(0, 200),
      // Deliberately NOT "current". A name on a page proves publication, not tenure.
      // Only a register with cessation dates can support a currency claim, and the
      // GLEIF path does not carry officers.
      role: normalizeRole(""),
      since: "",
      emails: [],
      phones: [],
      linkedinUrl: "",
      source: cand.source.slice(0, 300),
      evidence: cand.fromOfficerPage ? "first_party_page" : "page_text",
      evidenceUrl: cand.source,
      retrievedAt,
    };
    byName.set(key, person);
    people.push(person);
  }

  // ---------------------------------------------------------------------------
  // Registry-filed officers.
  //
  // Highest tier, and the only one that can honestly support a currency claim: the
  // register records cessation as well as appointment, so a name still present in
  // filing data is a name that has not been filed as resigned. A board page can be
  // stale; a statutory filing carries a date and a DIN.
  //
  // Merged last so it can overwrite weaker tiers for the same person. Deliberately
  // NOT capped by the model's list — a director the model never mentioned is exactly
  // the recall gap this exists to close.
  //
  /**
   * A minimal identifier-only scan of the grounded pages, run here because the registry
   * retry below needs a CIN and the full harvest happens later in the flow. Cheap: no
   * network, and the same regex pass the later harvest uses.
   */
  const earlyCin = ((): string | undefined => {
    const pages = (grounding?.pages ?? []).map(pb => ({
      url: pb.url,
      content: pb.fullText || pb.text,
    }));
    if (pages.length === 0) return undefined;
    const ids = harvestContacts(pages, { ownDomain: domainOf(lead.website ?? "") }).registryIds;
    // The harvester labels identifiers inline — it emits `CIN L93030DL2010PLC198141`,
    // not a `{kind, value}` pair — so the label must be stripped before shape checking.
    // Without this the fallback silently never fired: every candidate failed isValidCin
    // on the `CIN ` prefix, which is exactly how Zomato lost its filed officers despite
    // its investor page carrying the CIN in plain text.
    return ids
      .map(r => r.value.replace(/^(?:CIN|GSTIN|VAT|LEI)\s+/i, "").trim())
      .find(v => isValidCin(v));
  })();

  // The registry promise is settled HERE rather than after verification because the
  // people list is assembled at this point. It was started before grounding, so by
  // now it has almost always already resolved and this await costs nothing.
  //
  // Second chance on a name miss: GLEIF is name-keyed, so a renamed entity resolves to
  // nothing (measured on Zomato Limited, renamed Eternal Limited in 2025). If the pages
  // yielded a CIN, that is the register's own primary key and needs no name agreement,
  // so it is worth a retry before we give up on filed officers entirely.
  // Already settled before the profile gate above; re-reading the resolved value
  // rather than awaiting the promise a second time.
  const gleifIdentity = registryEarly;
  const registryBase =
    gleifIdentity ??
    (earlyCin ? await resolveRegistryIdentity("", undefined, earlyCin) : undefined);
  const filedOfficers = registryBase?.filedOfficers ?? [];
  const filedAt = registryBase?.filedOfficersRetrievedAt
    ? Date.parse(registryBase.filedOfficersRetrievedAt)
    : retrievedAt;
  for (const off of filedOfficers) {
    if (!isValidName(off.name)) continue;
    // Variant-aware: the register files "Tarun Sanjay Mehta" while the model and the
    // company's own page say "Tarun Mehta". Keyed on the exact string these stayed two
    // people, so the same director rendered twice at two evidence tiers. The filed name
    // is the one kept, since it is the legal name the DIN belongs to.
    const key = findPersonKey(off.name, Array.from(byName, ([k, p]) => [k, p.name] as [string, string])) ?? nameKey(off.name);
    const existing = byName.get(key);
    if (existing) {
      // Upgrade: same person, better evidence. The filed designation replaces a
      // model paraphrase or a page heading because it is the statutory wording.
      existing.evidence = "registry_filing";
      existing.evidenceUrl = registryBase?.filedOfficersSource;
      existing.retrievedAt = Number.isFinite(filedAt) ? filedAt : retrievedAt;
      /**
       * The register files one PERSON in several CAPACITIES. Eternal Limited files
       * Deepinder Goyal twice: "Managing Director" with DIN 02613583, and "CEO" with
       * no DIN, because a CEO-ship is not a directorship and so is issued none.
       *
       * Both rows are equally filed, so neither may clobber the other:
       * - Titles ACCUMULATE. Overwriting left whichever capacity happened to be last
       *   in the register's table, hiding the board seat behind the executive role.
       * - The DIN is retained once seen. Overwriting with `off.din` set the identifier
       *   back to undefined on the second pass, so the company's most senior officer
       *   rendered with no DIN while junior directors kept theirs — which reads as
       *   though his was never filed.
       */
      const filedTitle = off.designation.slice(0, 200);
      existing.title = [existing.title, filedTitle]
        .map(t => (t || "").trim())
        .filter(Boolean)
        .filter((t, i, arr) => arr.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i)
        .join(" / ")
        .slice(0, 200);
      existing.din = existing.din || off.din;
      // Prefer the registered legal name over the informal one now that the two are
      // recognised as one person — the DIN is issued against this spelling.
      existing.name = off.name.trim();
      // A filed officer without a recorded cessation is current — the one place a
      // currency claim is defensible.
      existing.role = "current";
      if (off.tenure && !existing.since) existing.since = off.tenure;
      continue;
    }
    people.push({
      name: off.name.trim(),
      title: off.designation.slice(0, 200),
      role: "current",
      since: off.tenure ?? "",
      emails: [],
      phones: [],
      linkedinUrl: "",
      source: (registryBase?.filedOfficersSource ?? "registry filing").slice(0, 300),
      evidence: "registry_filing",
      evidenceUrl: registryBase?.filedOfficersSource,
      retrievedAt: Number.isFinite(filedAt) ? filedAt : retrievedAt,
      din: off.din,
    });
    byName.set(key, people[people.length - 1]);
  }

  const dedupedPeople = dedupePeople(people)
    .sort((a, b) => {
      // Cited people first: a director published on the company's own board page is
      // better evidence than one the model merely asserted, regardless of role.
      const tier = (p: VerifiedPerson) =>
        p.evidence === "registry_filing"
          ? 0
          : p.evidence === "first_party_page"
            ? 1
            : p.evidence === "page_text"
              ? 2
              : 3;
      const byTier = tier(a) - tier(b);
      if (byTier !== 0) return byTier;
      return rolePriority(a.role) - rolePriority(b.role);
    })
    .slice(0, 25);

  // Verify company-level channels, folding in anything already enriched so
  // nothing genuine is lost (the user asked to keep multiple data points).
  // Deterministic harvest over the same retrieved pages the model just read.
  //
  // The model is a recall bottleneck, not a reasoning one: given a page carrying
  // twelve office phones it typically returns two or three, and given a footer
  // containing a support mailbox it sometimes returns none. Regex has perfect
  // recall over literal text, so anything visibly present on a fetched page is
  // guaranteed to reach the candidate list here.
  //
  // This adds candidates only. Every harvested value still passes through the
  // same toVerifiedEmail / toVerifiedPhone verification below, so precision is
  // unchanged, and each value carries the URL it was literally seen on -- a value
  // that cannot be traced to fetched text can never be produced this way.
  const harvested = harvestContacts(
    // `fullText`, not `text`: `text` is the relevance-selected window sized for the
    // prompt's token budget. Regex has no token cost, so harvesting from that window
    // discards recall for nothing. Measured on boAt's 33,784-char investor-relations
    // page, both corporate switchboard numbers sit mid-document — outside the window
    // — so fetching the right page was necessary but not sufficient.
    (grounding?.pages ?? []).map(pb => ({ url: pb.url, content: pb.fullText || pb.text })),
    // Lets the harvester mark which values are actually the company's. Without it,
    // service-partner mailboxes appearing on the company's own warranty page are
    // indistinguishable from the company's own — roughly 60% of the email output in
    // the boAt probe was partner addresses.
    { ownDomain: domainOf(lead.website ?? "") },
  );

  const emailCandidates: { value: string; source: string }[] = [
    ...(raw.companyEmails || []),
    ...(enrichment?.emails || []),
    ...harvested.emails,
  ];
  const phoneCandidates: { value: string; source: string }[] = [
    ...(raw.companyPhones || []),
    ...(enrichment?.phones || []),
    ...harvested.phones,
  ];

  const peopleEmails = new Set(dedupedPeople.flatMap(p => p.emails.map(e => e.value.toLowerCase())));
  const seenEmail = new Set<string>();
  // Dedupe first (cheap, synchronous), then verify what survives concurrently.
  // Verification is network-bound and each address is independent, so running
  // them sequentially only added latency. Order is preserved by verifying an
  // ordered list, and the 20-address cap is applied after verification so the
  // kept set is identical to the sequential version.
  const uniqueEmailCandidates: { value: string; source: string }[] = [];
  for (const cand of emailCandidates.slice(0, 40)) {
    const key = cand.value.trim().toLowerCase();
    if (seenEmail.has(key) || peopleEmails.has(key)) continue;
    seenEmail.add(key);
    uniqueEmailCandidates.push(cand);
  }
  const verifiedCompanyEmails = await mapWithConcurrency(
    uniqueEmailCandidates,
    EMAIL_VERIFY_CONCURRENCY,
    (cand: { value: string; source: string }) => toVerifiedEmail(cand.value, cand.source, companyDomain),
  );
  const companyEmails: VerifiedEmail[] = verifiedCompanyEmails
    .filter((e): e is VerifiedEmail => !!e)
    .slice(0, 20);

  const peoplePhones = new Set(dedupedPeople.flatMap(p => p.phones.map(x => x.normalized || x.value)));
  const seenPhone = new Set<string>();
  const companyPhones: VerifiedPhone[] = [];
  for (const cand of phoneCandidates.slice(0, 40)) {
    const v = toVerifiedPhone(cand.value, cand.source);
    if (!v) continue;
    const key = v.normalized || v.value;
    if (seenPhone.has(key) || peoplePhones.has(key)) continue;
    seenPhone.add(key);
    companyPhones.push(v);
    if (companyPhones.length >= 20) break;
  }

  // Confirmed mailboxes first, then company-domain, then non-role addresses.
  companyEmails.sort((a, b) => {
    const score = (e: VerifiedEmail) =>
      (e.confidence === "mailbox_confirmed" ? 0 : 8) +
      (e.onCompanyDomain ? 0 : 2) +
      (e.isRoleAddress ? 1 : 0);
    return score(a) - score(b);
  });

  const allEmails = [...dedupedPeople.flatMap(p => p.emails), ...companyEmails];
  const allPhones = [...dedupedPeople.flatMap(p => p.phones), ...companyPhones];
  mark("verify", verifyStart);

  // Fold in harvested identifiers. Previously `harvested.registryIds` was computed
  // and thrown away, so a CIN sitting in a page footer was found and then lost.
  const harvestedIds = harvested.registryIds.map(r => ({ value: r.value, source: r.source }));
  const registry: RegistryIdentity | undefined =
    registryBase || harvestedIds.length > 0
      ? {
          // When no register answered we still report what was harvested, but the
          // `source` makes the weaker provenance explicit rather than implying a
          // register confirmed it.
          ...(registryBase ?? { source: "page text (harvested)" }),
          ...(harvestedIds.length > 0 ? { harvestedIds } : {}),
        }
      : undefined;

  // One line per lead so a slow run can be attributed to a stage from the logs
  // instead of being re-profiled by hand.
  console.log(
    `[verifiedExtraction] ${lead.companyName}: total=${Date.now() - stageStart}ms ` +
      `research=${stageTimings.research ?? 0}ms distill=${stageTimings.distill ?? 0}ms verify=${stageTimings.verify ?? 0}ms ` +
      `(${allEmails.length} email(s), ${allPhones.length} phone(s))`,
  );

  return {
    companyDomain,
    // Registry wins on legal name: it is the registered form, whereas the model's
    // version is whatever a web page happened to print.
    legalName: (registryBase?.legalName || raw.legalName || "").trim().slice(0, 300),
    registry,
    // Present only when a model pass could not run. The UI uses this to say the
    // result is deterministic-only rather than presenting a thinner extract as whole.
    ...(degraded ? { degraded } : {}),
    profile: {
      industry: condenseIndustry(raw.industry),
      location: cleanProfileValue(raw.location, 255),
      companySize: cleanProfileValue(raw.companySize, 100),
    },
    people: dedupedPeople,
    companyEmails,
    companyPhones,
    summary: (raw.summary || "").slice(0, 2000),
    stats: {
      verifiedEmails: allEmails.filter(e => e.status === "verified").length,
      riskyEmails: allEmails.filter(e => e.status === "risky").length,
      confirmedMailboxes: allEmails.filter(e => e.confidence === "mailbox_confirmed").length,
      domainOnlyEmails: allEmails.filter(e => e.confidence === "domain_only").length,
      verifiedPhones: allPhones.filter(p => p.status === "verified").length,
      people: dedupedPeople.length,
    },
    extractedAt: Date.now(),
  };
}
/**
 * Build a registry identity from a CIN alone, for entities GLEIF cannot resolve by name.
 *
 * The result is deliberately thinner than the GLEIF path: no LEI, no corroboration
 * level, and `source` names the filing mirror rather than the global register — because
 * that is genuinely all we know. Overstating it would defeat the point of the block.
 */
async function identityFromCin(cin: string): Promise<RegistryIdentity | undefined> {
  try {
    const filed = await fetchToflerByCin(cin);
    if (filed.status !== "ok") return undefined;
    const rec = filed.record;
    const identity: RegistryIdentity = {
      registeredAs: cin,
      source: "MCA filing (via Tofler)",
      ...(rec.details.companyType ? { legalForm: rec.details.companyType } : {}),
    };
    if (rec.officers.length > 0) {
      identity.filedOfficers = rec.officers.map((o: ToflerOfficer) => ({
        name: o.name,
        designation: o.designation,
        din: o.din,
        tenure: o.tenure,
      }));
      identity.filedOfficersSource = rec.sourceUrl;
      identity.filedOfficersRetrievedAt = rec.retrievedAt;
    }
    return identity;
  } catch {
    return undefined;
  }
}
