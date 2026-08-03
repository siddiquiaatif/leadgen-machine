import { invokeAI } from "./aiRouter";
import { groundedAnswer, type GroundedAnswer } from "./webGrounding";
import {
  buildCacheKey,
  readResearchCache,
  writeResearchCache,
  invalidateResearchCache,
} from "./researchCache";
import type { Lead } from "../drizzle/schema";
import { isValidEmail, isValidName, isValidPhone, type EnrichedContact } from "./contactEnrichment";
import { verifyEmailDeep, verifyPhone, type EmailConfidence, type VerificationStatus } from "./contactVerification";
import type { DeliverabilityGrade } from "./deliverability";
import { getOrAssess } from "./deliverabilityStore";
import { JSON_MAX_TOKENS, messageText, parseLLMJson, textContent } from "./llmJson";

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
    const key = p.name.trim().toLowerCase().replace(/\s+/g, " ").replace(/^(mr|mrs|ms|dr)\.?\s+/i, "");
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, p);
      continue;
    }
    // Same person found in both capacities → single entry, role "both"
    existing.role = existing.role === p.role ? existing.role : "both";
    existing.title = [existing.title, p.title]
      .map(t => t.trim()).filter(Boolean)
      .filter((t, i, arr) => arr.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i)
      .join(" / ").slice(0, 200);
    existing.since = existing.since || p.since;
    existing.linkedinUrl = existing.linkedinUrl || p.linkedinUrl;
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
 * Runs a focused research pass on leadership history, then verifies every
 * email/phone through the free verification layer. Existing enrichment
 * findings are used as input context so nothing already discovered is lost.
 */
export async function extractVerifiedInfo(
  lead: Lead,
  enrichment: EnrichedContact | null,
  options: { refresh?: boolean } = {},
): Promise<VerifiedExtract> {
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

  // Cache lookup happens before any spend, and covers the whole extraction —
  // research, distillation and verification — because that is the unit a
  // second user asking about the same company would otherwise repeat in full.
  const cacheKey = buildCacheKey({
    companyName: lead.companyName,
    website: lead.website,
    location: lead.location,
  });

  if (options.refresh) {
    await invalidateResearchCache(cacheKey);
  } else {
    const cached = await readResearchCache<VerifiedExtract>(cacheKey);
    if (cached.hit) {
      console.log(`[verifiedExtraction] ${lead.companyName}: cache hit (${cacheKey})`);
      // `extractedAt` deliberately keeps the ORIGINAL research date rather than
      // being stamped to now: the UI shows the user how fresh the facts are,
      // and a cache hit does not make week-old research newer than it is.
      return cached.payload;
    }
  }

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
  const research = await Promise.allSettled([
    groundedAnswer(
      `Research the leadership history of the company below and determine two things precisely:
1. FOUNDER(S)/PROMOTER(S): who originally established/incorporated the company, and in which year.
2. CURRENT DIRECTOR(S)/MANAGEMENT: who is in charge TODAY (active directors, managing director, CEO, proprietor, partners) with appointment year if available. Explicitly note anyone who has resigned or is no longer active — those must be excluded.
If the founder is still the current director, say so explicitly.

For Indian companies use MCA / Zauba Corp / Tofler / IndiaFilings registry records (they list directors with appointment dates and status), plus the company website's about/team page, LinkedIn, and news.
Also report each person's direct email and phone if published anywhere, and their LinkedIn profile URL.
Report the company's real official website domain.

Also report these PROFILE FACTS about the company itself, which matter even when the leadership picture stays unclear:
- Primary line of business: what the company actually makes, sells or does day to day. Registry filings usually state this explicitly (MCA main activity / NIC code description, "Business Activity", or the objects clause) — quote that description and cite it.
- Head-office city, with state/region and country.
- Employee-count band if published anywhere (website, LinkedIn, directory listing), and the registry company class (e.g. "Private limited company", "Proprietorship").
Never report masked or partial contact values.

${identity}

${priorFindings ? `Previously gathered research (verify and build on this):\n${priorFindings}` : ""}`
      ,
      // No 8B pre-filter on this path. Its output is surfaced to the user as
      // verified data with a provenance trail, and the distinction that matters
      // most here — an active director versus a resigned one, contradictory
      // registry records — is precisely what a small model flattens. One
      // stronger pass is cheaper than a confidently wrong director name.
      { skipPrefilter: true }
    ),
    groundedAnswer(
      `Find the currently working contact channels for the company below: emails and phone numbers that are published and actively in use right now (official website contact/footer pages, current registry filings, verified directory listings, recent social posts). Prefer addresses on the company's own domain. Report each with its exact source, and note anything that looks outdated or belongs to a closed branch. Only complete values — never masked or partial.

${identity}

${priorFindings ? `Previously gathered research:\n${priorFindings}` : ""}`
      ,
      { skipPrefilter: true }
    ),
  ]);
  mark("research", researchStart);

  const grounded = research
    .filter((r): r is PromiseFulfilledResult<GroundedAnswer> => r.status === "fulfilled")
    .map(r => r.value);

  // Append the rung's own citations to each note. Provider-side search embeds
  // URLs in its prose already, but the Tavily rung keeps them in a separate
  // field, so without this the distiller would see unsourced claims from one
  // rung and sourced ones from the other.
  const notes = grounded
    .map(g =>
      g.citations.length > 0
        ? `${g.text}\n\nSources consulted:\n${g.citations
            .map(c => `- ${c.title ? `${c.title} — ` : ""}${c.url}`)
            .join("\n")}`
        : g.text
    )
    .filter(n => n.trim());

  if (notes.length === 0 && !priorFindings) {
    // Name the actual cause. "Run Find Contact Info first" is a guess about
    // operator error, and it sent us down the wrong path once already: the real
    // reason was every AI provider being quota-exhausted, which no amount of
    // re-running fixes. Surface the provider errors so the message distinguishes
    // "nothing was found" from "nothing could be asked".
    const reasons = research
      .filter((r): r is PromiseRejectedResult => r.status === "rejected")
      .map(r => (r.reason instanceof Error ? r.reason.message : String(r.reason)));
    throw new Error(
      reasons.length > 0
        ? `Verified extraction failed — research could not be performed. ${reasons[0]}`
        : "Verified extraction failed — research returned no usable content. Run Find Contact Info first."
    );
  }

  const distillStart = Date.now();
  const response = await invokeAI({
    task: "extraction",
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You distill company research into a verified decision-maker record. Rules:
- companyDomain: the company's real official domain (e.g. "acme.co.in"), lowercase, no protocol/www. Empty string if genuinely unknown.
- legalName: registered legal name if the notes state it, else empty string.
- industry: the company's primary line of business in 2-5 words as a human would say it (e.g. "Road freight & logistics", "Speciality chemicals manufacturing"). Derive this from what the notes SAY the company does — a registry activity/NIC description, an objects clause, the products or services listed on its website, or how a directory categorises it — and condense that into plain words. You are summarising evidence, not researching: if the notes describe the work in any of those forms, fill this in. Only return an empty string when the notes genuinely say nothing about what the company does; never infer from the company name alone.
- location: head-office city, plus state/region and country when the notes state them (e.g. "Nagpur, Maharashtra, India"). This must be where the company is actually based, not a branch or a mailing address. Empty string if unknown.
- companySize: employee-count band if stated (e.g. "11-50 employees"), otherwise the registry company class if that is all the notes give (e.g. "Private limited company"). A company class stated anywhere in the notes is a valid answer — prefer it over an empty string. Empty string only when the notes give neither.
- people: only REAL named individuals who founded the company or currently run it. role must be exactly "founder" (established it but is no longer in charge), "current" (currently in charge), or "both" (established it AND still in charge). If the same person founded and still runs the company, emit ONE entry with role "both" — never duplicate the person. EXCLUDE resigned/former/inactive directors. since = year as a 4-digit string when known, else "".
- Each person's emails/phones: only values explicitly attributed to that person in the notes. Never invent pattern-based addresses.
- companyEmails/companyPhones: general company channels not tied to a specific person, each with source.
- Copy every contact value EXACTLY as it appears. Omit anything masked, partial, placeholder, or guessed.
- summary: 2-4 sentences covering who founded the company, who runs it now, and which sources confirmed it.
Return empty arrays rather than guesses.`,
      },
      { role: "user", content: `RESEARCH NOTES:\n\n${[...notes, priorFindings].filter(Boolean).join("\n\n---\n\n")}` },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "verified_extract",
        strict: true,
        schema: {
          type: "object",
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
                required: ["name", "title", "role", "since", "emails", "phones", "linkedinUrl", "source"],
                additionalProperties: false,
              },
            },
            companyEmails: {
              type: "array",
              items: {
                type: "object",
                properties: { value: { type: "string" }, source: { type: "string" } },
                required: ["value", "source"],
                additionalProperties: false,
              },
            },
            companyPhones: {
              type: "array",
              items: {
                type: "object",
                properties: { value: { type: "string" }, source: { type: "string" } },
                required: ["value", "source"],
                additionalProperties: false,
              },
            },
            summary: { type: "string" },
          },
          required: ["companyDomain", "legalName", "industry", "location", "companySize", "people", "companyEmails", "companyPhones", "summary"],
          additionalProperties: false,
        },
      },
    },
  });

  let raw: RawExtract;
  const parsed = parseLLMJson<RawExtract>(response.choices[0]?.message?.content);
  mark("distill", distillStart);
  if (!parsed) {
    console.warn(
      "[verifiedExtraction] unparseable response",
      "finish=", response.choices?.[0]?.finish_reason,
      "len=", textContent(response.choices[0]?.message?.content).length,
    );
    throw new Error("Verified extraction returned an unexpected response — please try again.");
  }
  raw = parsed.data;
  if (parsed.repaired) {
    console.warn("[verifiedExtraction] recovered a truncated response for", lead.companyName);
  }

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
    });
  }

  const dedupedPeople = dedupePeople(people).sort((a, b) => rolePriority(a.role) - rolePriority(b.role));

  // Verify company-level channels, folding in anything already enriched so
  // nothing genuine is lost (the user asked to keep multiple data points).
  const emailCandidates: { value: string; source: string }[] = [
    ...(raw.companyEmails || []),
    ...(enrichment?.emails || []),
  ];
  const phoneCandidates: { value: string; source: string }[] = [
    ...(raw.companyPhones || []),
    ...(enrichment?.phones || []),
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

  // One line per lead so a slow run can be attributed to a stage from the logs
  // instead of being re-profiled by hand.
  console.log(
    `[verifiedExtraction] ${lead.companyName}: total=${Date.now() - stageStart}ms ` +
      `research=${stageTimings.research ?? 0}ms distill=${stageTimings.distill ?? 0}ms verify=${stageTimings.verify ?? 0}ms ` +
      `(${allEmails.length} email(s), ${allPhones.length} phone(s))`,
  );

  const result: VerifiedExtract = {
    companyDomain,
    legalName: (raw.legalName || "").trim().slice(0, 300),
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

  // Record what this miss cost so the cache can report its own savings later
  // in the currency that binds. The grounding rungs plus the distillation pass
  // are all charged to this entry, since a hit avoids every one of them.
  const missTokens =
    grounded.reduce((n, g) => n + (g.tokens ?? 0), 0) +
    ((response as { usage?: { total_tokens?: number } })?.usage?.total_tokens ?? 0);

  await writeResearchCache(cacheKey, identity.replace(/\n/g, " | "), result, {
    sourceRung: grounded[0]?.kind,
    sourceTokens: missTokens,
  });

  return result;
}
