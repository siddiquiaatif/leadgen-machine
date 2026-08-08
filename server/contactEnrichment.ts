import type { Lead } from "../drizzle/schema";
import { providerJsonCall } from "./aiProvider";
import { harvestContacts } from "./contactHarvest";
import {
  asArray,
  asString,
  asValueSource,
  groundWithSearch,
} from "./localAiJson";
import { EXTRACTION_TIMEOUT_MS } from "./selfHostedAi";

/* ---------- Validation: reject masked/partial/junk contact data ---------- */

const MASK_PATTERN = /[x*•#]{2,}/i; // sequences like XXXX, ****, ••••
const HIDDEN_WORDS = /\b(hidden|masked|redacted|unavailable|not\s+available|n\/a|unknown|withheld|private|confidential)\b/i;

/** True only for a complete, usable email address (no masking, valid format). */
export function isValidEmail(email: string): boolean {
  const e = email.trim();
  if (!e || e.length > 320) return false;
  if (MASK_PATTERN.test(e) || HIDDEN_WORDS.test(e)) return false;
  // Standard practical email format
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(e)) return false;
  // Reject placeholder-looking locals/domains
  if (/^(email|example|sample|test|placeholder|someone|user|name|firstname|lastname|contact\d*)@/i.test(e) && /@(example|test|sample|domain|company|email)\./i.test(e)) return false;
  if (/@(example|test|sample|yourdomain|domain|company|email)\.(com|org|net|in)$/i.test(e)) return false;
  return true;
}

/** True only for a complete, usable phone number (no masking, enough digits). */
export function isValidPhone(phone: string): boolean {
  const p = phone.trim();
  if (!p) return false;
  if (MASK_PATTERN.test(p) || HIDDEN_WORDS.test(p)) return false;
  // Only digits, spaces, dashes, parens, dots, leading +
  if (!/^\+?[\d\s\-().]+$/.test(p)) return false;
  const digits = p.replace(/\D/g, "");
  // Complete numbers: 8-15 digits (E.164 max 15; Indian numbers 10 + country code)
  if (digits.length < 8 || digits.length > 15) return false;
  // Reject obvious placeholders like 0000000000 / 1234567890 / 9999999999
  if (/^(\d)\1+$/.test(digits)) return false;
  if (digits === "1234567890" || digits === "0123456789") return false;
  return true;
}

/** True if a person name looks real (not masked/placeholder). */
export function isValidName(name: string): boolean {
  const n = name.trim();
  if (n.length < 2 || n.length > 120) return false;
  if (MASK_PATTERN.test(n) || HIDDEN_WORDS.test(n)) return false;
  if (/^(mr|mrs|ms|dr)\.?$/i.test(n)) return false;
  return /[A-Za-z\u00C0-\u024F]/.test(n);
}

/** Sanitize an AI-suggested (unverified) discovered lead: drop fabricated or
 *  masked contact data instead of storing it. AI suggestions must never carry
 *  emails, phones, LinkedIn URLs, or websites — those are guesses, not facts.
 *  Real contacts come from Verified discovery or Find Contact Info enrichment. */
export function sanitizeDiscoveredLead<T extends {
  companyName: string;
  contactName?: string;
  jobTitle?: string;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
  website?: string;
}>(lead: T): T {
  return {
    ...lead,
    // Contact person name/title are kept only if they look like a real name
    contactName: lead.contactName && isValidName(lead.contactName) ? lead.contactName : "",
    jobTitle: lead.jobTitle?.trim() || "",
    // Never store AI-guessed emails/phones/URLs — leave blank for enrichment to fill
    email: "",
    phone: "",
    linkedinUrl: "",
    website: "",
  };
}

export interface EnrichedContact {
  emails: { value: string; source: string }[];
  phones: { value: string; source: string }[];
  management: { name: string; title: string; source: string }[];
  summary: string;
  foundOnWeb: boolean;
  enrichedAt: number;
}

interface RawEnrichment {
  emails: { value: string; source: string }[];
  phones: { value: string; source: string }[];
  management: { name: string; title: string; source: string }[];
  summary: string;
}

/** Filter raw AI output through strict validators; drop anything masked/partial. */
export function sanitizeEnrichment(raw: RawEnrichment, foundOnWeb: boolean): EnrichedContact {
  const seenEmails = new Set<string>();
  const emails = (raw.emails || []).filter(e => {
    const key = e.value.trim().toLowerCase();
    if (!isValidEmail(e.value) || seenEmails.has(key)) return false;
    seenEmails.add(key);
    return true;
  }).slice(0, 20).map(e => ({ value: e.value.trim(), source: (e.source || "web research").slice(0, 300) }));

  const seenPhones = new Set<string>();
  const phones = (raw.phones || []).filter(p => {
    const key = p.value.replace(/\D/g, "");
    if (!isValidPhone(p.value) || seenPhones.has(key)) return false;
    seenPhones.add(key);
    return true;
  }).slice(0, 20).map(p => ({ value: p.value.trim(), source: (p.source || "web research").slice(0, 300) }));

  const seenPeople = new Set<string>();
  const management = (raw.management || []).filter(m => {
    const key = m.name.trim().toLowerCase();
    if (!isValidName(m.name) || seenPeople.has(key)) return false;
    seenPeople.add(key);
    return true;
  }).slice(0, 15).map(m => ({
    name: m.name.trim(),
    title: (m.title || "").trim().slice(0, 150),
    source: (m.source || "web research").slice(0, 300),
  }));

  return {
    emails,
    phones,
    management,
    summary: (raw.summary || "").slice(0, 2000),
    foundOnWeb,
    enrichedAt: Date.now(),
  };
}

/**
 * The query set used to ground contact enrichment.
 *
 * The built-in path asked the model to "search the web hard" and let it pick its
 * own queries. Without tool support that discretion is gone, so the breadth has
 * to be encoded here instead. Each line targets a different kind of source
 * because they fail differently: the official site has role addresses but often
 * hides phone numbers, directories have phone numbers but mask them, and
 * registry aggregators have director names but no contact details at all.
 */
export function contactResearchQueries(lead: Lead): string[] {
  const name = lead.companyName.trim();
  const where = (lead.location || "").trim();
  const site = (lead.website || "").trim();
  const domain = site ? site.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] : "";
  return [
    `${name} ${where} contact email phone`.trim(),
    `${name} ${where} official website contact us`.trim(),
    domain ? `${domain} email contact` : `${name} email address`,
    `${name} ${where} owner founder director proprietor`.trim(),
    `${name} ${where} justdial indiamart tradeindia listing`.trim(),
    `${name} linkedin company`,
  ].filter(Boolean);
}

/**
 * Contact discovery gets a larger snippet budget than product details.
 *
 * Six snippets is right when the answer is a summary, but here a single missing
 * page can mean the phone number simply is not in evidence. Twelve is the
 * compromise that keeps prompt-eval time tolerable on a ~7 tok/s box.
 */
export const ENRICHMENT_SNIPPET_LIMIT = 12;

/**
 * Schema for the built-in provider's enrichment call.
 *
 * Worth having even though `sanitizeEnrichment` already rejects bad values: the
 * validator can only filter items it can see, and the local model's habit of
 * returning `"emails": "info@acme.com, sales@acme.com"` as one string means the
 * second address is lost before any filtering happens. A schema makes that shape
 * impossible on the built-in path.
 *
 * The per-item `{value, source}` pairing is required rather than optional because
 * an unattributed contact is not useful here — the whole point of the source field
 * is that the user can check where a number came from.
 */
export const ENRICHMENT_SCHEMA = {
  name: "contact_enrichment",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["emails", "phones", "management", "summary"],
    properties: {
      emails: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["value", "source"],
          properties: { value: { type: "string" }, source: { type: "string" } },
        },
      },
      phones: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["value", "source"],
          properties: { value: { type: "string" }, source: { type: "string" } },
        },
      },
      management: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "title", "source"],
          properties: {
            name: { type: "string" },
            title: { type: "string" },
            source: { type: "string" },
          },
        },
      },
      summary: { type: "string" },
    },
  },
} as const satisfies { name: string; schema: Record<string, unknown> };

function leadIdentity(lead: Lead): string {
  return [
    `Company: ${lead.companyName}`,
    lead.location ? `Location: ${lead.location}` : "",
    lead.industry ? `Industry: ${lead.industry}` : "",
    lead.website ? `Website: ${lead.website}` : "",
    lead.contactName ? `Known contact: ${lead.contactName}` : "",
    lead.phone ? `Known phone: ${lead.phone}` : "",
    lead.email ? `Known email: ${lead.email}` : "",
  ].filter(Boolean).join("\n");
}

/**
 * Deep web-grounded contact enrichment for a lead's company.
 *
 * Runs on the user's self-hosted stack: Jina Reader supplies the evidence, the local
 * model extracts structure from it, and the existing validators drop anything
 * masked or partial. Those validators matter more here than they did on the
 * built-in path — a smaller model is more willing to "helpfully" complete a
 * masked number — so nothing about `sanitizeEnrichment` was relaxed.
 *
 * Note the deliberate loss of a capability: the built-in version made three
 * independent research passes and could react to what it found. One search set
 * plus one extraction cannot do that. In exchange it costs one model round trip
 * instead of four, which is what makes it finish at all on local hardware.
 */
export interface EnrichOptions {
  /**
   * Skip the LLM classification pass and return only what the deterministic
   * harvester found.
   *
   * Set by `runFullEnrichAndExtract`, where verified extraction runs immediately
   * afterwards over the same evidence and asks the model for the same three
   * fields (emails, phones, management). Paying for that classification twice
   * buys nothing: extraction receives this result as `priorFindings`, so the
   * model is told what was found and then asked to find it again.
   *
   * The harvested half is kept because it is free — a regex over already-fetched
   * page text — and because it is what actually finds most contacts now. What is
   * dropped is only the model's opinion about that same text, which the very next
   * step re-forms anyway.
   *
   * Left false for a standalone "Find contact info" click, where no extraction
   * follows and the model pass is the only thing that can attribute a name to a
   * title.
   */
  deterministicOnly?: boolean;
}

export async function enrichLeadContacts(lead: Lead, opts: EnrichOptions = {}): Promise<EnrichedContact> {
  let grounding: Awaited<ReturnType<typeof groundWithSearch>> | null = null;
  try {
    grounding = await groundWithSearch(
      contactResearchQueries(lead),
      lead.companyName,
      ENRICHMENT_SNIPPET_LIMIT,
    );
  } catch {
    // Jina Reader search is unavailable.
    // Degrade gracefully — return an empty record so the lead stays in a
    // usable state rather than showing a red "failed" banner.
    return sanitizeEnrichment(
      { emails: [], phones: [], management: [], summary: "Web search unavailable — contact data could not be retrieved at this time." },
      false,
    );
  }

  if (!grounding.foundOnWeb) {
    // Search worked (a total failure would have thrown) but found nothing about
    // this company. That is a real answer, not an error: return an empty record
    // so the UI can say "nothing found" instead of "try again".
    return sanitizeEnrichment({ emails: [], phones: [], management: [], summary: "" }, false);
  }

  // Deterministic-only mode: harvest, but do not classify. Declared before the
  // model call so the expensive path is visibly the conditional one.
  const raw: RawEnrichment = opts.deterministicOnly
    ? { emails: [], phones: [], management: [], summary: "" }
    : await providerJsonCall<RawEnrichment>({
    label: "contactEnrichment",
    userId: lead.userId,
    maxTokens: 2500,
    // Same class of call as verified extraction — many keys, many snippets — so it
    // gets the same raised ceiling rather than the product-details default.
    timeoutMs: EXTRACTION_TIMEOUT_MS,
    // Enforced on the built-in path only; the local path ignores it and relies on
    // `validate` below, exactly as before.
    schema: ENRICHMENT_SCHEMA,
    system: `You are a contact data extraction engine. Extract contact details for the target company from the web search results provided. Use these keys:
- "emails": array of {"value","source"} — every COMPLETE email address that literally appears in the search results, copied character for character, including role addresses (info@, sales@, support@, hr@, accounts@) and person addresses. "source" is the URL or site name it came from.
- "phones": array of {"value","source"} — every COMPLETE phone number that literally appears, with country code when shown.
- "management": array of {"name","title","source"} — real named people (owner, founder, proprietor, director, partner, CEO) that appear in the results.
- "summary": 2-4 sentences on what was found and which sources were most useful.

EXTRACTION RULES — these override everything else:
1. Copy values EXACTLY as they appear in the results. Never reformat, complete or correct them.
2. NEVER output a masked or partial value. If a result shows "+91 9172-XXXXXX" or "98XXXXXX21", skip it entirely — do not guess the missing digits.
3. NEVER construct an email from a pattern (not firstname.lastname@domain, not info@ unless that exact address appears in the results).
4. Only include details belonging to the TARGET company. Search results often include competitors and directory pages for other businesses — ignore those.
5. If the results contain no complete contact details, return empty arrays. Empty is a correct answer.`,
    user: `TARGET COMPANY:
${leadIdentity(lead)}

WEB SEARCH RESULTS:
${grounding.snippets}`,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      const emails = asArray(rec.emails)
        .map(i => asValueSource(i, "web research"))
        .filter((x): x is { value: string; source: string } => !!x);
      const phones = asArray(rec.phones)
        .map(i => asValueSource(i, "web research"))
        .filter((x): x is { value: string; source: string } => !!x);
      const management = asArray(rec.management)
        .map(item => {
          if (!item || typeof item !== "object") return null;
          const m = item as Record<string, unknown>;
          const name = asString(m.name ?? m.person, 120);
          if (!name) return null;
          return {
            name,
            title: asString(m.title ?? m.role ?? m.designation, 150),
            source: asString(m.source ?? m.url, 300) || "web research",
          };
        })
        .filter((x): x is { name: string; title: string; source: string } => !!x);
      return { emails, phones, management, summary: asString(rec.summary, 2000) };
    },
  });

  if (opts.deterministicOnly) {
    // Say why the summary is empty. An empty string here previously meant
    // "search found nothing", and conflating the two would make a working
    // pipeline look like a failed one in the UI.
    raw.summary = "Contacts harvested from fetched pages; classification deferred to verified extraction.";
  }

  // `foundOnWeb` now means what it says — search returned pages — rather than the
  // old heuristic of trusting the model's own "FOUND:"/"NOT_FOUND:" self-report.
  // Deterministic backstop: the model can overlook a value that is literally on
  // the page, so regex-harvest the fetched text and union the findings in. The
  // harvest cannot invent anything — it only reports substrings that are present
  // — and sanitizeEnrichment still drops masked/partial values downstream.
  const harvested = harvestContacts(
    grounding.all.map(r => ({ url: r.url, content: r.content })),
    // Marks which harvested values are demonstrably the company's own rather than a
    // partner's or a directory's, so downstream ranking can prefer first-party data.
    { ownDomain: (lead.website || "").trim() },
  );

  const seenEmail = new Set(raw.emails.map(e => e.value.toLowerCase()));
  for (const e of harvested.emails) {
    if (seenEmail.has(e.value.toLowerCase())) continue;
    seenEmail.add(e.value.toLowerCase());
    raw.emails.push({ value: e.value, source: e.source });
  }

  const digits = (s: string) => s.replace(/\D/g, "");
  const seenPhone = new Set(raw.phones.map(p => digits(p.value)));
  for (const p of harvested.phones) {
    const d = digits(p.value);
    if (!d || seenPhone.has(d)) continue;
    seenPhone.add(d);
    raw.phones.push({ value: p.value, source: p.source });
  }

  return sanitizeEnrichment(raw, grounding.foundOnWeb);
}
