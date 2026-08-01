import { promises as dns } from "node:dns";
import { probeMailbox, type SmtpProbeResult } from "./smtpProbe";

/* ------------------------------------------------------------------ *
 * Free contact verification: no paid API keys required.
 *  - Email: syntax → domain MX/A records (DNS) → disposable/role checks
 *           → optional SMTP RCPT probe to confirm the mailbox itself
 *  - Phone: normalization + plausibility (India-aware) + masked rejection
 * DNS MX lookup is the same first-stage check commercial verifiers use,
 * and it is free and unlimited from the server.
 *
 * IMPORTANT labelling rule: an MX-only result proves the DOMAIN accepts mail,
 * NOT that the mailbox exists. Those results are reported as
 * confidence "domain_only" and must never be presented as a verified mailbox.
 * ------------------------------------------------------------------ */

export type VerificationStatus = "verified" | "risky" | "invalid";

/**
 * How far verification actually got. This is the field the UI must use for
 * wording, because `status` alone overstates an MX-only check.
 */
export type EmailConfidence =
  /** SMTP RCPT confirmed this specific mailbox. */
  | "mailbox_confirmed"
  /** Domain accepts mail; this individual mailbox was not confirmed. */
  | "domain_only"
  /** Domain accepts all addresses, so nothing specific can be proven. */
  | "catch_all"
  /** Syntax or domain check failed outright. */
  | "failed";

export interface EmailVerification {
  email: string;
  status: VerificationStatus;
  /** Which checks were applied, e.g. "syntax+mx" */
  method: string;
  /** Human-readable reason, shown in the UI */
  reason: string;
  domain: string;
  isRoleAddress: boolean;
  isFreeProvider: boolean;
  mxFound: boolean;
  /** What was actually proven. Drives all UI wording. */
  confidence: EmailConfidence;
  /** Result of the SMTP stage, when it was attempted. */
  smtpResult?: SmtpProbeResult;
  smtpDetail?: string;
}

export interface PhoneVerification {
  phone: string;
  /** E.164-ish normalized form when confidently derivable */
  normalized: string;
  status: VerificationStatus;
  method: string;
  reason: string;
  kind: "mobile" | "landline" | "unknown";
  country: string;
}

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com",
  "temp-mail.org", "throwawaymail.com", "yopmail.com", "trashmail.com",
  "getnada.com", "sharklasers.com", "dispostable.com", "maildrop.cc",
  "fakeinbox.com", "mailnesia.com", "tempinbox.com", "mohmal.com",
]);

const FREE_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.in", "yahoo.co.in",
  "hotmail.com", "outlook.com", "live.com", "msn.com", "aol.com",
  "rediffmail.com", "rediff.com", "icloud.com", "me.com", "protonmail.com",
  "proton.me", "zoho.com", "zohomail.com", "gmx.com", "mail.com", "yandex.com",
]);

const ROLE_LOCALS = new Set([
  "info", "contact", "sales", "support", "help", "admin", "administrator",
  "office", "enquiry", "enquiries", "inquiry", "inquiries", "hello", "mail",
  "hr", "careers", "jobs", "recruitment", "legal", "compliance", "accounts",
  "accounting", "finance", "billing", "purchase", "purchasing", "procurement",
  "marketing", "media", "press", "service", "customercare", "care", "team",
  "no-reply", "noreply", "webmaster", "postmaster", "export", "import",
]);

const SYNTAX_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const MASK_RE = /[x*•#]{2,}/i;

/** Pure (no network) email checks. Used standalone in tests and as stage 1. */
export function inspectEmail(rawEmail: string): Omit<
  EmailVerification,
  "status" | "method" | "reason" | "mxFound" | "confidence" | "smtpResult" | "smtpDetail"
> & {
  syntaxOk: boolean;
  isDisposable: boolean;
} {
  const email = rawEmail.trim().toLowerCase();
  const domain = email.includes("@") ? email.split("@")[1] ?? "" : "";
  const local = email.includes("@") ? email.split("@")[0] ?? "" : "";
  const syntaxOk = !!email && email.length <= 320 && !MASK_RE.test(email) && SYNTAX_RE.test(email);
  return {
    email,
    domain,
    syntaxOk,
    isDisposable: DISPOSABLE_DOMAINS.has(domain),
    isFreeProvider: FREE_PROVIDERS.has(domain),
    isRoleAddress: ROLE_LOCALS.has(local.replace(/[._-]/g, "")) || ROLE_LOCALS.has(local),
  };
}

/** Does the domain accept mail? Free DNS check (MX, falling back to A record). */
export async function domainHasMailExchanger(domain: string): Promise<boolean> {
  if (!domain) return false;
  try {
    const mx = await dns.resolveMx(domain);
    if (mx.length > 0) return true;
  } catch {
    /* fall through to A-record check */
  }
  try {
    // Some small business domains accept mail on the A record host.
    const a = await dns.resolve4(domain);
    return a.length > 0;
  } catch {
    return false;
  }
}

/** Full email verification: syntax → DNS deliverability → risk classification. */
export async function verifyEmail(rawEmail: string): Promise<EmailVerification> {
  const base = inspectEmail(rawEmail);
  const common = {
    email: base.email,
    domain: base.domain,
    isRoleAddress: base.isRoleAddress,
    isFreeProvider: base.isFreeProvider,
  };

  if (!base.syntaxOk) {
    return { ...common, status: "invalid", method: "syntax", reason: "Invalid or masked email format", mxFound: false, confidence: "failed" };
  }
  if (base.isDisposable) {
    return { ...common, status: "invalid", method: "syntax+disposable", reason: "Disposable/temporary mailbox domain", mxFound: false, confidence: "failed" };
  }

  const mxFound = await domainHasMailExchanger(base.domain);
  if (!mxFound) {
    return { ...common, status: "invalid", method: "syntax+mx", reason: "Domain has no mail server (undeliverable)", mxFound: false, confidence: "failed" };
  }

  if (base.isFreeProvider) {
    return {
      ...common,
      status: "risky",
      method: "syntax+mx+provider",
      reason: "Deliverable, but a personal free-mail address (not on a company domain)",
      mxFound: true,
      confidence: "domain_only",
    };
  }

  return {
    ...common,
    // MX-only cannot claim "verified" — the mailbox itself was never checked.
    status: "risky",
    method: "syntax+mx",
    reason: base.isRoleAddress
      ? "Company-domain role address on a domain that accepts mail — the mailbox itself was not confirmed"
      : "Company-domain address on a domain that accepts mail — the mailbox itself was not confirmed",
    mxFound: true,
    confidence: "domain_only",
  };
}

/**
 * Full verification including the SMTP mailbox probe.
 *
 * Only this function can return confidence "mailbox_confirmed". When the probe
 * cannot run (port 25 blocked, provider accepts all), the DNS-stage result is
 * returned unchanged so we never overstate what was checked.
 */
export async function verifyEmailDeep(rawEmail: string): Promise<EmailVerification> {
  const dnsStage = await verifyEmail(rawEmail);
  if (dnsStage.confidence === "failed") return dnsStage;

  const probe = await probeMailbox(dnsStage.email);
  const withProbe = {
    ...dnsStage,
    smtpResult: probe.result,
    smtpDetail: probe.detail,
    method: `${dnsStage.method}+smtp`,
  };

  switch (probe.result) {
    case "mailbox_exists":
      return {
        ...withProbe,
        status: dnsStage.isFreeProvider ? "risky" : "verified",
        confidence: "mailbox_confirmed",
        reason: dnsStage.isFreeProvider
          ? "Mailbox confirmed by the mail server, but it is a personal free-mail address"
          : "Mailbox confirmed by the company's mail server",
      };
    case "mailbox_rejected":
      return {
        ...withProbe,
        status: "invalid",
        confidence: "failed",
        reason: "The company's mail server rejected this mailbox as non-existent",
      };
    case "catch_all":
      return {
        ...withProbe,
        status: "risky",
        confidence: "catch_all",
        reason: "The domain accepts mail for any address, so this specific mailbox cannot be confirmed",
      };
    default:
      // inconclusive / unsupported — keep the honest DNS-stage wording.
      return { ...withProbe, method: dnsStage.method };
  }
}

/** Deep-verify several emails with bounded concurrency, preserving order. */
export async function verifyEmailsDeep(emails: string[], concurrency = 3): Promise<EmailVerification[]> {
  const out: EmailVerification[] = [];
  for (let i = 0; i < emails.length; i += concurrency) {
    const chunk = emails.slice(i, i + concurrency);
    out.push(...await Promise.all(chunk.map(e => verifyEmailDeep(e))));
  }
  return out;
}

/** Verify several emails concurrently (bounded), preserving input order. */
export async function verifyEmails(emails: string[], concurrency = 6): Promise<EmailVerification[]> {
  const out: EmailVerification[] = [];
  for (let i = 0; i < emails.length; i += concurrency) {
    const chunk = emails.slice(i, i + concurrency);
    out.push(...await Promise.all(chunk.map(e => verifyEmail(e))));
  }
  return out;
}

/** Normalize + validate a phone number. India-aware, rejects masked/partial. */
export function verifyPhone(rawPhone: string): PhoneVerification {
  const phone = rawPhone.trim();
  const fail = (reason: string, method = "format"): PhoneVerification => ({
    phone, normalized: "", status: "invalid", method, reason, kind: "unknown", country: "",
  });

  if (!phone) return fail("Empty number");
  if (MASK_RE.test(phone)) return fail("Masked or partial number", "mask-check");
  if (!/^\+?[\d\s\-().]+$/.test(phone)) return fail("Contains invalid characters");

  let digits = phone.replace(/\D/g, "");
  const hadPlus = phone.trim().startsWith("+");

  // Strip Indian trunk/international prefixes to a canonical national number
  if (!hadPlus && digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 13 && digits.startsWith("091")) digits = digits.slice(3);
  else if (!hadPlus && digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);

  if (digits.length < 8) return fail("Too few digits to be a complete number", "length");
  if (digits.length > 15) return fail("Too many digits (exceeds E.164)", "length");
  if (/^(\d)\1+$/.test(digits)) return fail("Placeholder number (repeated digit)", "placeholder");
  if (digits === "1234567890" || digits === "0123456789") return fail("Placeholder sequence", "placeholder");

  // Indian numbering plan classification
  const isIndiaE164 = hadPlus && digits.startsWith("91") && digits.length === 12;
  const national = isIndiaE164 ? digits.slice(2) : digits;

  if (national.length === 10 && /^[6-9]/.test(national)) {
    return {
      phone,
      normalized: `+91${national}`,
      status: "verified",
      method: "numbering-plan",
      reason: "Valid Indian mobile number (10 digits, valid prefix)",
      kind: "mobile",
      country: "IN",
    };
  }

  // Indian landline: STD code (2-4 digits) + subscriber number, total 10 digits
  if (national.length === 10 && /^[1-5]/.test(national)) {
    return {
      phone,
      normalized: `+91${national}`,
      status: "verified",
      method: "numbering-plan",
      reason: "Valid Indian landline (STD code + subscriber number)",
      kind: "landline",
      country: "IN",
    };
  }

  if (hadPlus && digits.length >= 8 && digits.length <= 15) {
    return {
      phone,
      normalized: `+${digits}`,
      status: "verified",
      method: "e164",
      reason: "Valid international number in E.164 form",
      kind: "unknown",
      country: "",
    };
  }

  // Plausible but not confidently classifiable (e.g. 8-9 digit local numbers)
  return {
    phone,
    normalized: digits.length === 10 ? `+91${digits}` : digits,
    status: "risky",
    method: "length",
    reason: "Complete-looking number, but country/type could not be confirmed",
    kind: "unknown",
    country: "",
  };
}
