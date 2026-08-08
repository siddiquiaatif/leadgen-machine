/**
 * Table-ready distillation of a lead's `verifiedExtract` JSON.
 *
 * The Leads table shows a compact, honest picture of what verification actually
 * proved: the two most relevant management members (current director first),
 * two verified phone numbers, two best-confidence emails and the website.
 *
 * Shared between the client table/export and the server-side tests so the
 * ranking rules only exist in one place. Everything here is pure and defensive:
 * the stored JSON comes from an LLM pipeline, so any field may be missing.
 */

/** How far email verification actually got — mirrors `EmailConfidence`. */
export type SummaryEmailConfidence = "mailbox_confirmed" | "domain_only" | "catch_all" | "failed" | "unknown";

export interface SummaryPerson {
  name: string;
  title: string;
  /** "founder" established the company, "current" runs it now, "both" = same person. */
  role: "founder" | "current" | "both" | "unknown";
  /** Appointment/incorporation year when the registry gave one. */
  since: string;
  source: string;
  linkedinUrl: string;
}

export interface SummaryEmail {
  value: string;
  confidence: SummaryEmailConfidence;
  /** Short, honest wording for what was proven. */
  proven: string;
  onCompanyDomain: boolean;
  isRoleAddress: boolean;
  suppressed: boolean;
  source: string;
}

export interface SummaryPhone {
  value: string;
  kind: "mobile" | "landline" | "unknown";
  source: string;
}

export interface VerifiedSummary {
  /** Present only when the lead has a parseable verified extract. */
  hasExtract: boolean;
  legalName: string;
  website: string;
  /** Up to two management members, current/both first, then founders. */
  people: SummaryPerson[];
  /** Up to two verified phones, person-attached first (a direct line beats a switchboard). */
  phones: SummaryPhone[];
  /** Up to two emails, strongest confidence first, suppressed addresses last. */
  emails: SummaryEmail[];
  /** Full counts before truncation, so the UI can say "2 of 9". */
  totals: { people: number; phones: number; emails: number };
  extractedAt: number | null;
}

export const EMPTY_VERIFIED_SUMMARY: VerifiedSummary = {
  hasExtract: false,
  legalName: "",
  website: "",
  people: [],
  phones: [],
  emails: [],
  totals: { people: 0, phones: 0, emails: 0 },
  extractedAt: null,
};

/** Human wording per confidence level. Never call an unproven mailbox "verified". */
export const CONFIDENCE_WORDING: Record<SummaryEmailConfidence, string> = {
  mailbox_confirmed: "Mailbox confirmed",
  domain_only: "Domain accepts mail; mailbox unproven",
  catch_all: "Catch-all domain; mailbox unproven",
  failed: "Checks failed",
  unknown: "Not assessed",
};

/** Strongest first. Suppressed addresses are pushed last regardless of confidence. */
const CONFIDENCE_RANK: Record<SummaryEmailConfidence, number> = {
  mailbox_confirmed: 0,
  domain_only: 1,
  catch_all: 2,
  unknown: 3,
  failed: 4,
};

/** Current leadership is what a seller needs today; founders are context. */
const ROLE_RANK: Record<SummaryPerson["role"], number> = {
  current: 0,
  both: 0,
  founder: 1,
  unknown: 2,
};

/** Titles that indicate a decision maker, most senior first. */
const TITLE_PRIORITY = [
  "managing director",
  "chairman",
  "chief executive",
  "ceo",
  "founder",
  "director",
  "partner",
  "proprietor",
  "owner",
  "president",
  "chief",
  "head",
  "manager",
];

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function titleRank(title: string): number {
  const t = title.toLowerCase();
  const idx = TITLE_PRIORITY.findIndex(k => t.includes(k));
  return idx === -1 ? TITLE_PRIORITY.length : idx;
}

function normalizeRole(v: unknown): SummaryPerson["role"] {
  const r = str(v).toLowerCase();
  if (r === "both") return "both";
  if (r === "current") return "current";
  if (r === "founder") return "founder";
  return "unknown";
}

function normalizeConfidence(v: unknown): SummaryEmailConfidence {
  const c = str(v);
  if (c === "mailbox_confirmed" || c === "domain_only" || c === "catch_all" || c === "failed") return c;
  return "unknown";
}

/** Newest appointment first when the registry gave a year; unknown years sink. */
function sinceYear(since: string): number {
  const m = since.match(/\b(19|20)\d{2}\b/);
  return m ? Number(m[0]) : -1;
}

function toPerson(raw: unknown): SummaryPerson | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = str(o.name);
  if (!name) return null;
  return {
    name,
    title: str(o.title),
    role: normalizeRole(o.role),
    since: str(o.since),
    source: str(o.source),
    linkedinUrl: str(o.linkedinUrl),
  };
}

function toEmail(raw: unknown, source?: string): SummaryEmail | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const value = str(o.value).toLowerCase();
  if (!value.includes("@")) return null;
  const confidence = normalizeConfidence(o.confidence);
  return {
    value,
    confidence,
    proven: str(o.provenStatement) || CONFIDENCE_WORDING[confidence],
    onCompanyDomain: o.onCompanyDomain === true,
    isRoleAddress: o.isRoleAddress === true,
    suppressed: o.suppressed === true,
    source: str(o.source) || str(source),
  };
}

function toPhone(raw: unknown, source?: string): SummaryPhone | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const value = str(o.normalized) || str(o.value);
  if (!value) return null;
  const kind = str(o.kind);
  return {
    value,
    kind: kind === "mobile" || kind === "landline" ? kind : "unknown",
    source: str(o.source) || str(source),
  };
}

/** Only genuinely verified phones belong in the table. */
function isVerified(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  return str((raw as Record<string, unknown>).status) === "verified";
}

function dedupeBy<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

/** Strip protocol/path noise so the table can show a clean domain. */
export function cleanDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

export interface VerifiedSummaryInput {
  verifiedExtract?: string | null;
  website?: string | null;
}

/** How many of each kind the table row shows. */
export const SUMMARY_LIMIT = 2;

/**
 * Parse and rank a lead's verified extract for table display.
 * Never throws: malformed or absent JSON yields an empty summary.
 */
export function verifiedSummary(lead: VerifiedSummaryInput): VerifiedSummary {
  const raw = lead.verifiedExtract;
  const fallbackWebsite = cleanDomain(str(lead.website));
  if (!raw || !raw.trim()) {
    return { ...EMPTY_VERIFIED_SUMMARY, website: fallbackWebsite };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...EMPTY_VERIFIED_SUMMARY, website: fallbackWebsite };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ...EMPTY_VERIFIED_SUMMARY, website: fallbackWebsite };
  }
  const extract = parsed as Record<string, unknown>;

  // An error payload { error: "..." } is stored when extraction fails.
  // Treat it as no extract so the Leads page shows the failed state correctly.
  if (typeof extract.error === "string" && !Array.isArray(extract.people)) {
    return { ...EMPTY_VERIFIED_SUMMARY, website: fallbackWebsite };
  }

  /* ---------- people ---------- */
  const rawPeople = arr(extract.people);
  const people = dedupeBy(
    rawPeople.map(toPerson).filter((p): p is SummaryPerson => p !== null),
    p => p.name.toLowerCase(),
  ).sort((a, b) =>
    ROLE_RANK[a.role] - ROLE_RANK[b.role] ||
    titleRank(a.title) - titleRank(b.title) ||
    sinceYear(b.since) - sinceYear(a.since) ||
    a.name.localeCompare(b.name),
  );

  /* ---------- phones: person-attached direct lines outrank switchboards ---------- */
  const personPhones: SummaryPhone[] = [];
  for (const rawPerson of rawPeople) {
    if (!rawPerson || typeof rawPerson !== "object") continue;
    const o = rawPerson as Record<string, unknown>;
    for (const rp of arr(o.phones)) {
      if (!isVerified(rp)) continue;
      const phone = toPhone(rp, str(o.name));
      if (phone) personPhones.push(phone);
    }
  }
  const companyPhones = arr(extract.companyPhones)
    .filter(isVerified)
    .map(p => toPhone(p))
    .filter((p): p is SummaryPhone => p !== null);
  const phones = dedupeBy([...personPhones, ...companyPhones], p => p.value.replace(/[^\d]/g, ""));

  /* ---------- emails: person mailboxes first, then company addresses ---------- */
  const personEmails: SummaryEmail[] = [];
  for (const rawPerson of rawPeople) {
    if (!rawPerson || typeof rawPerson !== "object") continue;
    const o = rawPerson as Record<string, unknown>;
    for (const re of arr(o.emails)) {
      const email = toEmail(re, str(o.name));
      if (email) personEmails.push(email);
    }
  }
  const companyEmails = arr(extract.companyEmails)
    .map(e => toEmail(e))
    .filter((e): e is SummaryEmail => e !== null);
  const emails = dedupeBy([...personEmails, ...companyEmails], e => e.value)
    .filter(e => e.confidence !== "failed")
    .sort((a, b) =>
      Number(a.suppressed) - Number(b.suppressed) ||
      CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
      Number(b.onCompanyDomain) - Number(a.onCompanyDomain) ||
      Number(a.isRoleAddress) - Number(b.isRoleAddress),
    );

  const extractedAt = typeof extract.extractedAt === "number" && extract.extractedAt > 0
    ? extract.extractedAt
    : null;

  return {
    hasExtract: true,
    legalName: str(extract.legalName),
    website: cleanDomain(str(extract.companyDomain)) || fallbackWebsite,
    people: people.slice(0, SUMMARY_LIMIT),
    phones: phones.slice(0, SUMMARY_LIMIT),
    emails: emails.slice(0, SUMMARY_LIMIT),
    totals: { people: people.length, phones: phones.length, emails: emails.length },
    extractedAt,
  };
}

/** Role wording for the table/export. */
export const ROLE_LABELS: Record<SummaryPerson["role"], string> = {
  current: "Current",
  founder: "Founder",
  both: "Founder & current",
  unknown: "Management",
};

/** One-line rendering of a person for the flat Excel columns. */
export function personCell(p: SummaryPerson | undefined): string {
  if (!p) return "";
  const bits = [p.name];
  if (p.title) bits.push(p.title);
  bits.push(ROLE_LABELS[p.role]);
  if (p.since) bits.push(`since ${p.since}`);
  return bits.join(" — ");
}

/** One-line rendering of an email, always stating what was proven. */
export function emailCell(e: SummaryEmail | undefined): string {
  if (!e) return "";
  return `${e.value} (${CONFIDENCE_WORDING[e.confidence]}${e.suppressed ? "; suppressed" : ""})`;
}

/** One-line rendering of a phone with its line type. */
export function phoneCell(p: SummaryPhone | undefined): string {
  if (!p) return "";
  return p.kind === "unknown" ? p.value : `${p.value} (${p.kind})`;
}

/* ------------------------------------------------------------------ *
 * Verified-contacts filtering
 * ------------------------------------------------------------------ */

/**
 * The filter options offered in the Leads toolbar.
 *
 * `verified` is the headline case the user asked for: a lead you can actually
 * act on, meaning verification produced at least one reachable route (phone or
 * email). `extracted` is deliberately separate, because an extract can complete
 * and still find nothing — treating those as "verified contacts" would overstate
 * what was proven.
 */
export type VerifiedFilter =
  | "any"
  | "verified"
  | "phone"
  | "email"
  | "mailbox_confirmed"
  | "management"
  | "extracted"
  | "none";

/** Display order in the toolbar: broadest first, then narrowing, then the gap. */
export const VERIFIED_FILTER_OPTIONS: VerifiedFilter[] = [
  "any",
  "verified",
  "phone",
  "email",
  "mailbox_confirmed",
  "management",
  "extracted",
  "none",
];

/**
 * Short labels, because the toolbar renders them uppercased in a narrow
 * trigger. The full meaning lives in `VERIFIED_FILTER_HINTS`, which is shown
 * beneath the toolbar whenever a filter is active.
 */
export const VERIFIED_FILTER_LABELS: Record<VerifiedFilter, string> = {
  any: "Any contacts",
  verified: "Verified only",
  phone: "Has phone",
  email: "Has email",
  mailbox_confirmed: "Mailbox proven",
  management: "Has director",
  extracted: "Extract run",
  none: "Not extracted",
};

/** Longer explanation shown under the filter so the wording stays honest. */
export const VERIFIED_FILTER_HINTS: Record<VerifiedFilter, string> = {
  any: "All leads, regardless of verification state.",
  verified: "At least one verified phone or usable email — a lead you can contact today.",
  phone: "At least one phone number that passed validation.",
  email: "At least one email that survived the deliverability checks.",
  mailbox_confirmed: "Only leads whose email was proven to accept mail at the mailbox itself.",
  management: "A named director or founder was found for the company.",
  extracted: "Verified extraction has run, whether or not it found contacts.",
  none: "Verified extraction has not run yet — select these and run Extract verified.",
};

/**
 * Does this lead satisfy the given verified-contacts filter?
 *
 * Built on the same `verifiedSummary` distillation the table row and the Excel
 * export use, so the filter can never disagree with what the user sees when they
 * expand a row. Suppressed (hard-bounced) emails do not count as a usable route.
 */
export function matchesVerifiedFilter(summary: VerifiedSummary, filter: VerifiedFilter): boolean {
  const usableEmails = summary.emails.filter(e => !e.suppressed);
  switch (filter) {
    case "any":
      return true;
    case "verified":
      return summary.phones.length > 0 || usableEmails.length > 0;
    case "phone":
      return summary.phones.length > 0;
    case "email":
      return usableEmails.length > 0;
    case "mailbox_confirmed":
      return usableEmails.some(e => e.confidence === "mailbox_confirmed");
    case "management":
      return summary.people.length > 0;
    case "extracted":
      return summary.hasExtract;
    case "none":
      return !summary.hasExtract;
    default:
      return true;
  }
}

/* ------------------------------------------------------------------ *
 * Stale extracts (pre-profile pipeline)
 * ------------------------------------------------------------------ */

/**
 * Extraction only started gathering the company profile (industry, HQ location,
 * company size) after the profile block was added to the pipeline. Leads that
 * were extracted before that carry a completed extract with no `profile` key at
 * all, so their Industry/Location columns stay blank no matter how long you wait.
 *
 * The UI must not present those as finished, or the blank cells look like a bug
 * and the user has no idea a re-run would fill them. This detects that exact
 * case: an extract that completed, but from the older pipeline.
 *
 * Note the deliberate asymmetry — an extract whose `profile` exists but whose
 * fields came back empty is NOT stale. The newer pipeline ran and honestly found
 * nothing publishable, and re-running it would only burn calls to learn the same.
 */
export function hasProfileBlock(rawExtract: string | null | undefined): boolean {
  if (!rawExtract || !rawExtract.trim()) return false;
  try {
    const parsed = JSON.parse(rawExtract);
    if (!parsed || typeof parsed !== "object") return false;
    return "profile" in (parsed as Record<string, unknown>);
  } catch {
    return false;
  }
}

export interface StaleExtractInput extends VerifiedSummaryInput {
  industry?: string | null;
  location?: string | null;
  companySize?: string | null;
}

/**
 * Would re-running extraction plausibly fill a blank profile column?
 *
 * True only when all three hold: an extract exists, it predates the profile
 * block, and at least one profile column is actually blank. Empty strings count
 * as blank — the live table holds both `NULL` and `''` for these columns.
 */
export function needsProfileRefresh(lead: StaleExtractInput): boolean {
  const raw = lead.verifiedExtract;
  if (!raw || !raw.trim()) return false;
  if (hasProfileBlock(raw)) return false;
  const blank = (v: string | null | undefined) => !v || !v.trim();
  return blank(lead.industry) || blank(lead.location) || blank(lead.companySize);
}

/* ------------------------------------------------------------------ *
 * Stale extracts (pre-registry pipeline)
 * ------------------------------------------------------------------ */

/**
 * Extraction gained a deterministic layer after these extracts were written:
 * sitemap page discovery, cross-host corporate redirect following, a GLEIF
 * identity pass, MCA-filing officers, and full-text contact harvesting. An
 * extract produced before that had no way to reach a company's own investor
 * or board pages, so it could only report what a third-party page happened to
 * mention — which is why Zomato came back with two Wikipedia founders, no
 * phone and no email while its own filings list eleven officers.
 *
 * The `registry` key is the marker: it is written on every extract the current
 * pipeline produces, including the ones where no register had a record. So its
 * absence dates the extract rather than describing the company, which is
 * exactly what a re-run decision needs.
 */
export function hasRegistryBlock(rawExtract: string | null | undefined): boolean {
  if (!rawExtract || !rawExtract.trim()) return false;
  try {
    const parsed = JSON.parse(rawExtract);
    if (!parsed || typeof parsed !== "object") return false;
    return "registry" in (parsed as Record<string, unknown>);
  } catch {
    return false;
  }
}

/**
 * Would re-running extraction plausibly find contacts this extract missed?
 *
 * True when the extract predates the registry pipeline AND is thin — missing
 * phones, emails, or officers. The thinness test matters: an old extract that
 * already carries a full contact set has little to gain from a ~40s re-run, so
 * queueing it would spend the user's quota to confirm what is already there.
 *
 * Deliberately NOT stale: any extract carrying the registry block. Those ran
 * through the current pipeline, and if they came back empty the honest reading
 * is that nothing was publishable — not that the pipeline was too old to look.
 */
export function needsRegistryRefresh(lead: VerifiedSummaryInput): boolean {
  const raw = lead.verifiedExtract;
  if (!raw || !raw.trim()) return false;
  if (hasRegistryBlock(raw)) return false;
  // Read `totals`, not the arrays: the arrays are capped at SUMMARY_LIMIT for
  // display, so a lead with nine phones and a lead with two would look alike.
  const { totals } = verifiedSummary(lead);
  return totals.phones === 0 || totals.emails === 0 || totals.people === 0;
}
