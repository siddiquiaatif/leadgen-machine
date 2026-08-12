import { invokeLLM } from "./_core/llm";
import type { Lead } from "../drizzle/schema";
import { JSON_MAX_TOKENS, parseLLMJson, textContent } from "./llmJson";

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
  /** Present only when the background research run could not complete. */
  failureReason?: string;
}

interface RawEnrichment {
  emails: { value: string; source: string }[];
  phones: { value: string; source: string }[];
  management: { name: string; title: string; source: string }[];
  summary: string;
}

/** Gemini can return an object that nominally matches the requested schema but
 * omits a nested field. Treat that one record as unusable, never as a reason to
 * discard the entire contact-research run. */
function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Filter raw AI output through strict validators; drop anything masked/partial. */
export function sanitizeEnrichment(raw: RawEnrichment, foundOnWeb: boolean): EnrichedContact {
  const seenEmails = new Set<string>();
  const emails = (raw.emails || []).filter(e => {
    const value = stringField(e?.value);
    const key = value.trim().toLowerCase();
    if (!isValidEmail(value) || seenEmails.has(key)) return false;
    seenEmails.add(key);
    return true;
  }).slice(0, 20).map(e => ({ value: stringField(e?.value).trim(), source: (stringField(e?.source) || "web research").slice(0, 300) }));

  const seenPhones = new Set<string>();
  const phones = (raw.phones || []).filter(p => {
    const value = stringField(p?.value);
    const key = value.replace(/\D/g, "");
    if (!isValidPhone(value) || seenPhones.has(key)) return false;
    seenPhones.add(key);
    return true;
  }).slice(0, 20).map(p => ({ value: stringField(p?.value).trim(), source: (stringField(p?.source) || "web research").slice(0, 300) }));

  const seenPeople = new Set<string>();
  const management = (raw.management || []).filter(m => {
    const name = stringField(m?.name);
    const key = name.trim().toLowerCase();
    if (!isValidName(name) || seenPeople.has(key)) return false;
    seenPeople.add(key);
    return true;
  }).slice(0, 15).map(m => ({
    name: stringField(m?.name).trim(),
    title: stringField(m?.title).trim().slice(0, 150),
    source: (stringField(m?.source) || "web research").slice(0, 300),
  }));

  return {
    emails,
    phones,
    management,
    summary: stringField(raw.summary).slice(0, 2000),
    foundOnWeb,
    enrichedAt: Date.now(),
  };
}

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
 * Runs multiple web-search-grounded research passes, then a structured extraction,
 * then strict validation that drops any masked/partial values.
 */
export async function enrichLeadContacts(lead: Lead): Promise<EnrichedContact> {
  // Pass 1: general contact research (official site, directories, listings)
  const passes = [
    `Find the contact details of the business below. Search the web hard: official website contact page, Google Business/Maps listing, IndiaMART, Justdial, TradeIndia, Sulekha, Yellow Pages, industry directories, social media pages (Facebook, Instagram business pages often list phone/email). Report every COMPLETE email address and COMPLETE phone number you find with its exact source. NEVER report masked or partial numbers (e.g. "+91 9172-XXXXXX" or "98XXXXXX21") — if a directory shows a masked number, skip it and keep searching other sources for the full number.\n\n${leadIdentity(lead)}`,
    `Find the management and decision-makers of the business below. Search the web: LinkedIn company page and people, the company website's about/team page, MCA/Zauba Corp/Tofler company registry records (for Indian companies, these list director names), news articles, and business directories. Report owner/founder/proprietor/director/partner/CEO names with their exact titles and where you found them. Also report any direct email or phone attached to a specific person. Skip masked/partial data entirely.\n\n${leadIdentity(lead)}`,
    `Find ALL published email addresses and phone numbers on the official domain of the business below. First identify its real official website domain, then search for every departmental and role email published anywhere on that domain or in registry filings and directories — e.g. info@, contact@, sales@, support@, legal@, hr@, careers@, accounts@, admin@, and any person-specific addresses — plus every phone/landline/mobile/WhatsApp number published on the site (header, footer, contact page, branch pages). Report each with its exact source page. Only COMPLETE addresses and numbers; skip anything masked or partial.\n\n${leadIdentity(lead)}`,
  ];

  // Gemini's free tier applies short-window request limits per model. Run these
  // independent passes one at a time rather than sending a three-request burst
  // that can leave every pass rejected before the model walk has a chance to help.
  const findings: string[] = [];
  let anyFound = false;
  const failures: string[] = [];
  for (const prompt of passes) {
    try {
      const response = await invokeLLM({
        messages: [{ role: "user", content: prompt + `\n\nStart your reply with "FOUND:" if you located credible information for this specific business, or "NOT_FOUND:" if you could not.` }],
        // The Gemini adapter strips this legacy provider-side-search declaration.
        // It never enables paid Google Search grounding.
        tools: [{ type: "web_search" } as never],
      });
      const text = textContent(response.choices[0]?.message?.content).trim();
      if (text) {
        findings.push(text);
        if (text.toUpperCase().startsWith("FOUND")) anyFound = true;
      } else {
        failures.push("Gemini returned no research content");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gemini request failed";
      failures.push(message.slice(0, 240));
    }
  }

  if (findings.length === 0) {
    const reason = failures[0] || "Gemini did not return research content";
    throw new Error(`Gemini contact research could not complete: ${reason}`);
  }

  // Structured extraction with strict anti-masking instructions
  const response = await invokeLLM({
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You are a contact data extraction engine. From the research notes, extract ONLY complete, verified contact details:
- emails: EVERY complete email address that appears in the notes, exactly as found, with source (site/page name). Include all departmental addresses (info@, legal@, sales@, support@, hr@...) and person-specific addresses — do not drop any genuine one. NEVER include masked (xxx, ***), partial, or guessed emails. Do NOT fabricate pattern-based emails.
- phones: EVERY complete phone number that appears in the notes, with country code where known, with source. Include all landlines, mobiles, and WhatsApp numbers found. NEVER include masked (e.g. "+91 9172-XXXXXX"), partial, or placeholder numbers. If only a masked number appears in the notes, OMIT it entirely.
- management: ALL real people found in the research — owner/founder/director/partner/CEO etc. — with name, title, and source. No placeholder names.
- summary: 2-4 sentences on what was found and which sources were most useful.
Return empty arrays when nothing complete was found. Report everything genuine that was found — completeness matters — but never trade accuracy for quantity.`,
      },
      { role: "user", content: `RESEARCH NOTES:\n\n${findings.join("\n\n---\n\n")}` },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "contact_enrichment",
        strict: true,
        schema: {
          type: "object",
          properties: {
            emails: {
              type: "array",
              items: {
                type: "object",
                properties: { value: { type: "string" }, source: { type: "string" } },
                required: ["value", "source"],
                additionalProperties: false,
              },
            },
            phones: {
              type: "array",
              items: {
                type: "object",
                properties: { value: { type: "string" }, source: { type: "string" } },
                required: ["value", "source"],
                additionalProperties: false,
              },
            },
            management: {
              type: "array",
              items: {
                type: "object",
                properties: { name: { type: "string" }, title: { type: "string" }, source: { type: "string" } },
                required: ["name", "title", "source"],
                additionalProperties: false,
              },
            },
            summary: { type: "string" },
          },
          required: ["emails", "phones", "management", "summary"],
          additionalProperties: false,
        },
      },
    },
  });

  let raw: RawEnrichment;
  const parsed = parseLLMJson<RawEnrichment>(response.choices[0]?.message?.content);
  if (!parsed) {
    console.warn(
      "[contactEnrichment] unparseable response",
      "finish=", response.choices?.[0]?.finish_reason,
      "len=", textContent(response.choices[0]?.message?.content).length,
    );
    throw new Error("Contact extraction returned an unexpected response — please try again.");
  }
  raw = parsed.data;
  if (parsed.repaired) {
    console.warn("[contactEnrichment] recovered a truncated response for", lead.companyName);
  }

  return sanitizeEnrichment(raw, anyFound);
}
