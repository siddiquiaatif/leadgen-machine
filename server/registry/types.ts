/* ------------------------------------------------------------------ *
 * Shared contract for every official-register adapter.
 *
 * Rule for all adapters: return ONLY what the register actually filed.
 * Never infer, never fill gaps from web knowledge. If a register does not
 * publish a field, leave it undefined so the UI can say "not published"
 * instead of showing a guess.
 * ------------------------------------------------------------------ */

/**
 * Jurisdictions with a live adapter in this application.
 *
 * This is deliberately narrower than `ProvJurisdiction` in `provenance.ts`,
 * which declares licence metadata for all 19 registers in the programme —
 * including the ones that are bulk-only or credential-blocked and therefore
 * cannot be queried from a web request. Keeping the two types separate stops
 * us from advertising a register we cannot actually search.
 */
export type Jurisdiction = "IN" | "GB" | "FR" | "NO" | "FI" | "CZ" | "AU" | "JP" | "NZ" | "US" | "WD";

export type EntityStatus =
  | "active"
  | "dormant"
  | "dissolved"
  | "struck_off"
  | "liquidation"
  | "unknown";

/** How current the officer list from a given register can be trusted to be. */
export type OfficerCurrency =
  /** Register publishes resignation dates, so departed officers are identifiable. */
  | "resignations_published"
  /** Register publishes present officers only; departed officers are removed. */
  | "current_only"
  /** Dated snapshot; officers may have changed since sourceAsOf. */
  | "snapshot"
  /** Officer data is available via a proxy filing URL but not parsed. */
  | "stale"
  /** No officer data available from this register. */
  | "none"
  /** Officer currency is not known or not applicable for this register. */
  | "unknown";

export interface RegistryOfficer {
  name: string;
  role?: string;
  officerNumber?: string;
  appointedOn?: string;
  resignedOn?: string;
  isCurrent: boolean;
  isCorporate: boolean;
  birthYear?: string;
  nationality?: string;
}

export interface RegistryEntity {
  jurisdiction: Jurisdiction;
  registryNumber: string;
  legalName: string;
  status: EntityStatus;
  statusRaw?: string;
  incorporationDate?: string;
  dissolutionDate?: string;
  registeredAddress?: string;
  postalCode?: string;
  region?: string;
  activityCodes?: string[];
  paidUpCapital?: string;
  employeeBand?: string;
  sizeCategory?: string;
  reportedRevenue?: string;
  vatNumber?: string;
  /**
   * Contact email the company itself filed with the register (India publishes
   * this; France and the UK do not). Registry-filed, so it is a real address —
   * but it is a company inbox, not a named person's mailbox.
   */
  registeredEmail?: string;
  latitude?: string;
  longitude?: string;
  sourceRegister: string;
  /** Date the source data is current as of — ISO string. */
  sourceAsOf?: string;
  /**
   * Names this entity previously traded under, as filed. Kept because a CSV of
   * old names is one of the main reasons a lookup "fails" — matching a former
   * name and saying so is far more useful than reporting no match.
   */
  formerNames?: { name: string; from?: string; to?: string }[];
  /** True when the matched name is a former name rather than the current one. */
  matchedFormerName?: string;
  /**
   * True when the register itself flags this record as protected from
   * marketing use (e.g. Danish Reklamebeskyttelse, French opposition list).
   * Any record with this set must never enter a prospect list.
   */
  suppressed?: boolean;
  /** Why the record is suppressed, in the register's own terms. */
  suppressionReason?: string;
  officers: RegistryOfficer[];
  officerCurrency: OfficerCurrency;
  rawPayload?: unknown;
}

export interface RegistryAdapter {
  jurisdiction: Jurisdiction;
  sourceRegister: string;
  /** True when the adapter can run right now (keys present, access confirmed). */
  isAvailable(): boolean;
  /** Why it is unavailable, for honest UI messaging. */
  unavailableReason(): string | undefined;
  search(query: string, opts?: { region?: string; limit?: number }): Promise<RegistryEntity[]>;
}

/* ------------------------------------------------------------------ *
 * Name normalisation — used both for storage and for candidate matching.
 * ------------------------------------------------------------------ */

/** Legal-form suffixes that carry no distinguishing information. */
const LEGAL_SUFFIXES = [
  "private limited", "pvt limited", "pvt ltd", "pvt. ltd.", "private ltd",
  "public limited", "limited liability partnership", "llp", "limited", "ltd", "ltd.",
  "plc", "p.l.c.", "incorporated", "inc", "inc.", "corporation", "corp", "corp.",
  "company", "co.", "gmbh", "sarl", "sas", "sasu", "sa", "societe anonyme",
  "eurl", "snc", "sci", "opc", "opc private limited",
];

/**
 * Reduce a company name to its distinguishing core so that
 * "Acme Technologies Pvt. Ltd." and "ACME TECHNOLOGIES PRIVATE LIMITED" agree.
 */
export function normalizeCompanyName(raw: string): string {
  let s = (raw || "").toLowerCase().trim();
  // Strip accents so French names match regardless of input encoding.
  s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  // Collapse punctuation to spaces, keeping alphanumerics and & (meaningful in trade names).
  s = s.replace(/[^a-z0-9&\s]/g, " ").replace(/\s+/g, " ").trim();
  // Remove legal-form suffixes, longest first so "pvt ltd" beats "ltd".
  const sorted = [...LEGAL_SUFFIXES].sort((a, b) => b.length - a.length);
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of sorted) {
      const cleaned = suffix.replace(/[^a-z0-9&\s]/g, " ").replace(/\s+/g, " ").trim();
      if (!cleaned) continue;
      if (s.endsWith(" " + cleaned)) {
        s = s.slice(0, -(cleaned.length + 1)).trim();
        changed = true;
      }
    }
  }
  return s.replace(/\s+/g, " ").trim();
}

/* ------------------------------------------------------------------ *
 * Seniority ranking — decides which single officer is THE decision-maker.
 * Lower rank = more senior. 999 = never present as a decision-maker.
 * ------------------------------------------------------------------ */

/** Strip accents/diacritics so accented role strings match plain-ASCII patterns. */
function deaccent(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/** Roles that must never be offered as a commercial contact. */
const EXCLUDED_ROLE_PATTERNS = [
  /commissaire aux comptes/i,   // FR statutory auditor
  /\bauditor\b/i,
  /statutory auditor/i,
  /\bsecretary\b/i,              // administrative filer, not a buyer (UK role is bare "secretary")
  /\bsecretaire\b/i,
  /nominee/i,
  /liquidator/i,
  /receiver/i,
  /administrator\b(?!.*director)/i, // insolvency administrator (not FR "Administrateur")
];

const SENIORITY_RULES: { rank: number; patterns: RegExp[] }[] = [
  { rank: 10, patterns: [/chief executive/i, /\bceo\b/i, /managing director/i, /\bmd\b/i, /directeur general/i, /président directeur/i] },
  { rank: 20, patterns: [/president du conseil/i, /\bchairman\b/i, /\bchairperson\b/i, /\bpresident\b/i, /\bprésident\b/i] },
  { rank: 30, patterns: [/founder/i, /promoter/i, /fondateur/i] },
  { rank: 40, patterns: [/whole[- ]time director/i, /executive director/i, /\bgerant\b/i, /\bgérant\b/i, /designated partner/i] },
  { rank: 50, patterns: [/chief (financial|operating|technology|commercial|revenue|marketing)/i, /\bcfo\b/i, /\bcoo\b/i, /\bcto\b/i] },
  { rank: 60, patterns: [/\bdirector\b/i, /administrateur/i, /\bpartner\b/i] },
  { rank: 70, patterns: [/\bmember\b/i, /\bofficer\b/i] },
];

/** True when a role must never be shown as a commercial decision-maker. */
export function isExcludedRole(role?: string): boolean {
  const r = deaccent((role || "").trim());
  if (!r) return false;
  return EXCLUDED_ROLE_PATTERNS.some(p => p.test(r));
}

/** Map a register's verbatim role string to a seniority rank. */
export function seniorityRank(role?: string): number {
  const r = deaccent((role || "").trim());
  if (!r) return 900;
  if (isExcludedRole(r)) return 999;
  for (const rule of SENIORITY_RULES) {
    if (rule.patterns.some(p => p.test(r))) return rule.rank;
  }
  return 800;
}
