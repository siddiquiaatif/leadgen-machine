import { promises as dns } from "node:dns";

/* ------------------------------------------------------------------ *
 * Zero-cost email deliverability assessment.
 *
 * Why this module exists: mailbox-level SMTP verification (what ZeroBounce and
 * NeverBounce sell) requires outbound port 25, which is filtered in this sandbox
 * and blocked at the VPC level on Cloud Run. Measured: TCP to a real MX connects
 * but no SMTP banner ever arrives, and the conversation dies after ~10s, while
 * authenticated submission on 587 works fine. So we cannot probe mailboxes.
 *
 * What we CAN do for free is gather every DNS-and-syntax-level signal that
 * genuinely proves something, and be precise about the limit of each one.
 *
 * The cardinal rule enforced here: no code path in this module may return
 * `confirmed_deliverable` or `confirmed_invalid`. Those two grades are reserved
 * for evidence from an actual send (Resend delivery/bounce webhook). Everything
 * derivable from DNS is at best `plausible`.
 * ------------------------------------------------------------------ */

/**
 * Graded outcome, ordered from worst to best evidence.
 * `confirmed_*` can only originate from real send feedback, never from DNS.
 */
export type DeliverabilityGrade =
  /** Proven undeliverable by a real bounce. Send evidence only. */
  | "confirmed_invalid"
  /** Structurally impossible or explicitly refuses mail. Safe to reject. */
  | "hard_invalid"
  /** Deliverable-looking but low value or elevated bounce risk. */
  | "risky"
  /** Everything checkable passed; the mailbox itself remains unproven. */
  | "plausible"
  /** Proven deliverable by a real successful send. Send evidence only. */
  | "confirmed_deliverable";

export type MailProvider =
  | "google_workspace"
  | "microsoft_365"
  | "zoho"
  | "yandex"
  | "proton"
  | "amazon_ses"
  | "self_hosted_or_other"
  | "unknown";

export interface DeliverabilitySignal {
  /** Stable machine key, e.g. "null_mx". */
  key: string;
  /** What the check found, in plain language for the UI. */
  label: string;
  /** Does this signal argue for or against deliverability? */
  effect: "disqualifying" | "negative" | "neutral" | "positive";
}

export interface DeliverabilityAssessment {
  email: string;
  domain: string;
  localPart: string;
  grade: DeliverabilityGrade;
  /** One-sentence summary suitable for direct display. */
  summary: string;
  /** Exactly what was and was not checked — never implies a mailbox check. */
  checkedDescription: string;
  signals: DeliverabilitySignal[];
  /** True when the domain publishes RFC 7505 null MX (refuses all mail). */
  nullMx: boolean;
  mxHosts: string[];
  provider: MailProvider;
  hasSpf: boolean;
  hasDmarc: boolean;
  isRoleAddress: boolean;
  isFreeProvider: boolean;
  isDisposable: boolean;
  /** Suggested correction when the domain looks like a typo of a popular one. */
  suggestedDomain?: string;
  /** When the assessment was computed (ms since epoch, UTC). */
  assessedAt: number;
}

/* --------------------------- reference data --------------------------- */

/**
 * Disposable/burner domains. Deliberately a curated core list rather than a
 * 100k-entry vendored blob: the long tail changes weekly and a stale giant list
 * creates false confidence. These are the high-volume offenders.
 */
export const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com",
  "temp-mail.org", "throwawaymail.com", "yopmail.com", "trashmail.com",
  "getnada.com", "sharklasers.com", "dispostable.com", "maildrop.cc",
  "fakeinbox.com", "mailnesia.com", "tempinbox.com", "mohmal.com",
  "tempr.email", "discard.email", "mailcatch.com", "spam4.me",
  "grr.la", "guerrillamail.info", "temp-mail.io", "emailondeck.com",
  "burnermail.io", "mytemp.email", "mail7.io", "moakt.com",
  "tempmailo.com", "luxusmail.org", "inboxkitten.com", "tmpmail.org",
  "1secmail.com", "vomoto.com", "harakirimail.com", "fake-mail.net",
]);

export const FREE_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.in", "yahoo.co.in",
  "yahoo.co.uk", "yahoo.fr", "ymail.com", "rocketmail.com",
  "hotmail.com", "hotmail.co.uk", "outlook.com",
  "outlook.in", "live.com", "live.co.uk", "msn.com", "aol.com",
  "rediffmail.com", "rediff.com", "icloud.com", "me.com", "mac.com",
  "protonmail.com", "proton.me", "zoho.com", "zohomail.com", "gmx.com",
  "gmx.net", "mail.com", "yandex.com", "yandex.ru", "inbox.com",
  "sify.com", "indiatimes.com", "airtelmail.in", "bsnl.in",
]);

const ROLE_LOCALS = new Set([
  "info", "contact", "sales", "support", "help", "admin", "administrator",
  "office", "enquiry", "enquiries", "inquiry", "inquiries", "hello", "mail",
  "hr", "careers", "jobs", "recruitment", "legal", "compliance", "accounts",
  "accounting", "finance", "billing", "purchase", "purchasing", "procurement",
  "marketing", "media", "press", "service", "customercare", "care", "team",
  "noreply", "webmaster", "postmaster", "export", "import", "abuse",
  "hostmaster", "sysadmin", "root", "security", "privacy", "dpo",
  "newsletter", "notifications", "donotreply", "feedback", "general",
]);

/** Popular domains used as the reference set for typo detection. */
const POPULAR_DOMAINS = [
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "hotmail.com",
  "outlook.com", "live.com", "icloud.com", "aol.com", "protonmail.com",
  "zoho.com", "rediffmail.com", "gmx.com", "yandex.com", "msn.com",
  "ymail.com", "rocketmail.com", "googlemail.co.uk",
];

/* --------------------------- primitives --------------------------- */

/** RFC-shaped syntax with explicit length limits, plus masked-value rejection. */
const MASK_RE = /[x*•#]{2,}/i;
const LOCAL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DOMAIN_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

export interface SyntaxResult {
  ok: boolean;
  reason?: string;
  localPart: string;
  domain: string;
  /** True when the domain was supplied in punycode or contains non-ASCII. */
  isInternational: boolean;
}

/**
 * Validate address shape per RFC 5321/5322 limits, converting IDN domains to
 * punycode so DNS lookups work for non-ASCII domains.
 */
export function checkSyntax(rawEmail: string): SyntaxResult {
  const email = (rawEmail || "").trim();
  const empty: SyntaxResult = { ok: false, localPart: "", domain: "", isInternational: false };

  if (!email) return { ...empty, reason: "Empty address" };
  if (email.length > 254) return { ...empty, reason: "Address exceeds the 254-character limit" };
  if (MASK_RE.test(email)) return { ...empty, reason: "Address is masked or partially hidden" };

  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return { ...empty, reason: "Address must contain a local part and a domain" };

  const localPart = email.slice(0, at);
  let domain = email.slice(at + 1).toLowerCase();
  const isInternational = /[^\u0000-\u007F]/.test(domain) || domain.startsWith("xn--") || domain.includes(".xn--");

  if (localPart.length > 64) return { ...empty, localPart, domain, reason: "Local part exceeds the 64-character limit" };
  if (!LOCAL_RE.test(localPart)) return { ...empty, localPart, domain, reason: "Local part contains characters that are not valid" };

  // Convert IDN to punycode for DNS resolution.
  if (/[^\u0000-\u007F]/.test(domain)) {
    try {
      domain = new URL(`http://${domain}`).hostname;
    } catch {
      return { ...empty, localPart, domain, reason: "Internationalised domain could not be parsed" };
    }
  }

  const labels = domain.split(".");
  if (labels.length < 2) return { ...empty, localPart, domain, reason: "Domain has no top-level domain" };
  if (domain.length > 253) return { ...empty, localPart, domain, reason: "Domain exceeds the 253-character limit" };
  if (labels.some(l => !DOMAIN_LABEL_RE.test(l))) {
    return { ...empty, localPart, domain, reason: "Domain contains an invalid label" };
  }
  const tld = labels[labels.length - 1] ?? "";
  if (!/^[A-Za-z]{2,}$/.test(tld)) return { ...empty, localPart, domain, reason: "Top-level domain is not valid" };

  return { ok: true, localPart, domain, isInternational };
}

/** Levenshtein distance, capped for early exit. */
function editDistance(a: string, b: string, cap = 3): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      rowMin = Math.min(rowMin, cur[j]!);
    }
    if (rowMin > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** True when `a` and `b` differ only by swapping two adjacent characters. */
function isAdjacentTransposition(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const diffs: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diffs.push(i);
  if (diffs.length !== 2) return false;
  const [i, j] = diffs as [number, number];
  return j === i + 1 && a[i] === b[j] && a[j] === b[i];
}

/**
 * Detect a likely typo of a popular mail domain (gmial.com → gmail.com).
 * Returns undefined when the domain is itself popular or nothing is close,
 * so legitimate company domains are never "corrected".
 */
export function suggestDomainCorrection(domain: string): string | undefined {
  if (!domain || POPULAR_DOMAINS.includes(domain)) return undefined;

  // Only consider typos of consumer domains; company domains are arbitrary
  // strings and must never be "corrected" (abc.com is Disney, not a typo of
  // aol.com). Two guards make this safe:
  //   1. The second-level label must be a near-miss of the target's own label,
  //      compared label-to-label rather than across the whole domain, so a
  //      differing TLD cannot supply the edit budget.
  //   2. Distance 1 only for short labels; longer labels may differ by 2.
  const [sld = "", ...restLabels] = domain.split(".");
  const tld = restLabels.join(".");
  if (sld.length < 4) return undefined;

  let best: { domain: string; d: number } | undefined;
  for (const p of POPULAR_DOMAINS) {
    const [pSld = "", ...pRest] = p.split(".");
    const pTld = pRest.join(".");
    // Very short brands (gmx) are only 1 edit from many real words, so a typo
    // claim against them is never trustworthy. Skip them entirely.
    if (pSld.length < 4) continue;
    const labelDistance = editDistance(sld, pSld, 2);

    if (labelDistance === 0) {
      // Same mail brand, different TLD (gmail.co vs gmail.com) — a real typo.
      if (tld !== pTld && editDistance(tld, pTld, 2) <= 2) {
        if (!best || 1 < best.d) best = { domain: p, d: 1 };
      }
      continue;
    }

    // A misspelled brand label only counts when the TLD is already correct,
    // otherwise two unrelated domains can look close by accident.
    if (tld !== pTld) continue;

    // Distance 1 is a plain insert/delete/substitute typo. Distance 2 is only
    // accepted for an adjacent transposition (gmial → gmail), because a general
    // 2-edit budget wrongly matches real short domains (vmail.com, email.com,
    // small.com all sit 2 edits from gmail.com).
    const accepted =
      labelDistance === 1 || (labelDistance === 2 && isAdjacentTransposition(sld, pSld));
    if (!accepted) continue;

    // A first-letter difference is usually a different brand, not a slip —
    // except in a transposition, where the first two letters legitimately swap.
    if (sld[0] !== pSld[0] && !isAdjacentTransposition(sld, pSld)) continue;

    if (!best || labelDistance < best.d) best = { domain: p, d: labelDistance };
  }

  return best?.domain;
}

export function isRoleAddress(localPart: string): boolean {
  const norm = localPart.toLowerCase();
  return ROLE_LOCALS.has(norm) || ROLE_LOCALS.has(norm.replace(/[._-]/g, ""));
}

/* --------------------------- DNS layer --------------------------- */

export interface DomainMailDns {
  /** MX host names in preference order (empty when none). */
  mxHosts: string[];
  /** RFC 7505: a single "." MX means the domain explicitly accepts no mail. */
  nullMx: boolean;
  /** A/AAAA fallback: legacy implicit MX. */
  aRecordFallback: boolean;
  hasSpf: boolean;
  hasDmarc: boolean;
}

/** Identify the mail provider from MX host patterns. */
export function detectProvider(mxHosts: string[]): MailProvider {
  const joined = mxHosts.join(" ").toLowerCase();
  if (!joined) return "unknown";
  if (/aspmx.*google|googlemail\.com|google\.com$|\bgoogle\b/.test(joined)) return "google_workspace";
  if (/outlook\.com|protection\.outlook|microsoft/.test(joined)) return "microsoft_365";
  if (/zoho/.test(joined)) return "zoho";
  if (/yandex/.test(joined)) return "yandex";
  if (/proton/.test(joined)) return "proton";
  if (/amazonaws|amazonses/.test(joined)) return "amazon_ses";
  return "self_hosted_or_other";
}

/** All free DNS-level facts about a domain's ability to receive mail. */
export async function resolveDomainMailDns(domain: string): Promise<DomainMailDns> {
  const out: DomainMailDns = {
    mxHosts: [], nullMx: false, aRecordFallback: false, hasSpf: false, hasDmarc: false,
  };
  if (!domain) return out;

  try {
    const mx = await dns.resolveMx(domain);
    const sorted = [...mx].sort((a, b) => a.priority - b.priority);
    // RFC 7505 null MX: exactly one record whose exchange is empty or ".".
    const exchanges = sorted.map(r => (r.exchange || "").trim().replace(/\.$/, ""));
    if (exchanges.length > 0 && exchanges.every(e => e === "")) {
      out.nullMx = true;
    } else {
      out.mxHosts = exchanges.filter(Boolean);
    }
  } catch {
    /* no MX; try the legacy A-record fallback below */
  }

  if (!out.nullMx && out.mxHosts.length === 0) {
    try {
      const a = await dns.resolve4(domain);
      out.aRecordFallback = a.length > 0;
    } catch {
      try {
        const aaaa = await dns.resolve6(domain);
        out.aRecordFallback = aaaa.length > 0;
      } catch {
        /* domain cannot receive mail at all */
      }
    }
  }

  // SPF lives in a TXT record on the domain itself.
  try {
    const txt = await dns.resolveTxt(domain);
    out.hasSpf = txt.some(chunks => chunks.join("").toLowerCase().startsWith("v=spf1"));
  } catch {
    /* absent */
  }

  // DMARC lives at _dmarc.<domain>.
  try {
    const txt = await dns.resolveTxt(`_dmarc.${domain}`);
    out.hasDmarc = txt.some(chunks => chunks.join("").toLowerCase().includes("v=dmarc1"));
  } catch {
    /* absent */
  }

  return out;
}

/* --------------------------- assessment --------------------------- */

/**
 * Whether a DOMAIN can receive mail at all, judged only on DNS.
 *
 * Why this is separate from `assessDeliverability`, which grades a specific address:
 * a domain's mail viability and its web presence are independent facts, and
 * conflating them discards real contacts. Measured case — boAt's corporate domain
 * `imaginemarketingindia.com` serves a GoDaddy parked page, so any content-based
 * liveness test marks it dead and throws away all six corporate mailboxes. Its MX
 * still points at Google Workspace and the mail is demonstrably live.
 *
 * Ordering matters as much as the check: this runs BEFORE deciding whether a
 * domain's addresses are worth keeping, whereas per-address grading necessarily runs
 * after discovery.
 */
export interface DomainMailLiveness {
  domain: string;
  /** True when DNS shows a path for inbound mail. */
  acceptsMail: boolean;
  /** Mail provider inferred from MX hosts, for display. */
  provider: MailProvider;
  /** MX hosts in preference order. */
  mxHosts: string[];
  /** RFC 7505 null MX — the domain explicitly refuses mail. */
  nullMx: boolean;
  /** One sentence stating exactly what DNS showed. */
  reason: string;
}

export async function assessDomainMailLiveness(rawDomain: string): Promise<DomainMailLiveness> {
  const domain = (rawDomain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split(/[/?#]/)[0] ?? "";

  const base: DomainMailLiveness = {
    domain, acceptsMail: false, provider: "unknown", mxHosts: [], nullMx: false,
    reason: "No domain was supplied.",
  };
  if (!domain) return base;

  const dnsFacts = await resolveDomainMailDns(domain);
  const provider = detectProvider(dnsFacts.mxHosts);

  if (dnsFacts.nullMx) {
    return { ...base, provider, nullMx: true, reason: `${domain} publishes a null MX record and accepts no mail.` };
  }
  if (dnsFacts.mxHosts.length > 0) {
    return {
      ...base,
      acceptsMail: true,
      provider,
      mxHosts: dnsFacts.mxHosts,
      reason: `${domain} has ${dnsFacts.mxHosts.length} MX record(s) (${dnsFacts.mxHosts[0]}), so it accepts mail.`,
    };
  }
  if (dnsFacts.aRecordFallback) {
    // Legacy implicit MX: rare and weaker evidence, but genuinely deliverable.
    return {
      ...base,
      acceptsMail: true,
      provider,
      reason: `${domain} has no MX record but resolves an A record, which legacy mail routing may still use.`,
    };
  }
  return { ...base, provider, reason: `${domain} has no MX and no address record, so it cannot receive mail.` };
}

/**
 * Assess an address using only free signals.
 *
 * Deliberate ceiling: the best grade returnable here is `plausible`. Proving a
 * mailbox exists requires either an SMTP probe (impossible on this hosting) or
 * a real send, so this function must never claim confirmation.
 */
export async function assessDeliverability(rawEmail: string): Promise<DeliverabilityAssessment> {
  const assessedAt = Date.now();
  const syntax = checkSyntax(rawEmail);
  const email = (rawEmail || "").trim().toLowerCase();
  const signals: DeliverabilitySignal[] = [];

  const base = {
    email,
    domain: syntax.domain,
    localPart: syntax.localPart,
    nullMx: false,
    mxHosts: [] as string[],
    provider: "unknown" as MailProvider,
    hasSpf: false,
    hasDmarc: false,
    isRoleAddress: false,
    isFreeProvider: false,
    isDisposable: false,
    assessedAt,
  };

  if (!syntax.ok) {
    signals.push({ key: "syntax_invalid", label: syntax.reason || "Address is not valid", effect: "disqualifying" });
    return {
      ...base,
      grade: "hard_invalid",
      summary: syntax.reason || "This address is not a valid email address.",
      checkedDescription: "Checked the address format only; no mail server was contacted.",
      signals,
    };
  }

  const { localPart, domain } = syntax;
  const isDisposable = DISPOSABLE_DOMAINS.has(domain);
  const isFreeProvider = FREE_PROVIDERS.has(domain);
  const role = isRoleAddress(localPart);
  const suggestedDomain = suggestDomainCorrection(domain);

  if (isDisposable) {
    signals.push({ key: "disposable_domain", label: "Burner/disposable mailbox provider", effect: "disqualifying" });
    return {
      ...base,
      domain, localPart, isDisposable: true, isFreeProvider, isRoleAddress: role, suggestedDomain,
      grade: "hard_invalid",
      summary: "This is a disposable burner address, not a usable business contact.",
      checkedDescription: "Matched the domain against a list of known disposable mail providers.",
      signals,
    };
  }

  const dnsFacts = await resolveDomainMailDns(domain);
  const provider = detectProvider(dnsFacts.mxHosts);

  const withDns = {
    ...base,
    domain, localPart, provider, suggestedDomain,
    nullMx: dnsFacts.nullMx,
    mxHosts: dnsFacts.mxHosts,
    hasSpf: dnsFacts.hasSpf,
    hasDmarc: dnsFacts.hasDmarc,
    isRoleAddress: role,
    isFreeProvider,
    isDisposable: false,
  };

  // RFC 7505 null MX is an explicit, machine-readable "we accept no mail".
  if (dnsFacts.nullMx) {
    signals.push({ key: "null_mx", label: "Domain publishes a null MX record — it refuses all email by design", effect: "disqualifying" });
    return {
      ...withDns,
      grade: "hard_invalid",
      summary: "This domain has explicitly declared that it accepts no email, so nothing sent here can arrive.",
      checkedDescription: "Read the domain's MX records; it publishes RFC 7505 null MX.",
      signals,
    };
  }

  if (dnsFacts.mxHosts.length === 0 && !dnsFacts.aRecordFallback) {
    signals.push({ key: "no_mail_host", label: "Domain has no mail server and no address record", effect: "disqualifying" });
    return {
      ...withDns,
      grade: "hard_invalid",
      summary: "This domain has no mail server, so email to it cannot be delivered.",
      checkedDescription: "Looked up MX, A and AAAA records for the domain; none can accept mail.",
      signals,
    };
  }

  if (suggestedDomain) {
    signals.push({
      key: "possible_typo",
      label: `Domain closely resembles ${suggestedDomain} — possibly a typo`,
      effect: "negative",
    });
  }

  if (dnsFacts.mxHosts.length > 0) {
    signals.push({ key: "mx_present", label: `Domain accepts mail via ${dnsFacts.mxHosts.length} mail server${dnsFacts.mxHosts.length > 1 ? "s" : ""}`, effect: "positive" });
  } else {
    signals.push({ key: "a_record_only", label: "No MX record; mail would fall back to the domain's web host", effect: "negative" });
  }

  if (provider !== "unknown" && provider !== "self_hosted_or_other") {
    const names: Record<string, string> = {
      google_workspace: "Google Workspace",
      microsoft_365: "Microsoft 365",
      zoho: "Zoho Mail",
      yandex: "Yandex Mail",
      proton: "Proton Mail",
      amazon_ses: "Amazon SES",
    };
    signals.push({ key: "managed_provider", label: `Mail is hosted on ${names[provider]}`, effect: "positive" });
  }

  if (dnsFacts.hasSpf) signals.push({ key: "spf_present", label: "Domain publishes an SPF policy", effect: "positive" });
  if (dnsFacts.hasDmarc) signals.push({ key: "dmarc_present", label: "Domain publishes a DMARC policy", effect: "positive" });
  if (!dnsFacts.hasSpf && !dnsFacts.hasDmarc) {
    signals.push({ key: "no_mail_policy", label: "No SPF or DMARC policy — the domain may be parked or loosely managed", effect: "negative" });
  }

  if (isFreeProvider) {
    signals.push({ key: "free_provider", label: "Personal free-mail address rather than a company domain", effect: "negative" });
  }
  if (role) {
    signals.push({ key: "role_account", label: "Shared role inbox, not an individual person", effect: "negative" });
  }

  const negatives = signals.filter(s => s.effect === "negative").length;
  const grade: DeliverabilityGrade = negatives > 0 ? "risky" : "plausible";

  const checkedDescription =
    "Checked the address format, the domain's MX records, and its SPF and DMARC policies. " +
    "The mailbox itself was not contacted — that requires an actual send.";

  let summary: string;
  if (grade === "plausible") {
    summary = "Everything checkable passed: the domain is a properly managed mail domain that accepts email. Whether this specific mailbox exists is still unproven.";
  } else if (suggestedDomain) {
    summary = `The domain accepts mail, but it closely resembles ${suggestedDomain} and may be a typo. Worth confirming before sending.`;
  } else if (role && isFreeProvider) {
    summary = "The domain accepts mail, but this is a shared role inbox on a free-mail provider — low value as a named contact.";
  } else if (role) {
    summary = "The domain accepts mail, but this is a shared role inbox rather than a named person.";
  } else if (isFreeProvider) {
    summary = "The domain accepts mail, but this is a personal free-mail address rather than a company domain.";
  } else {
    summary = "The domain accepts mail, but some signals are weak. The mailbox itself remains unproven.";
  }

  return { ...withDns, grade, summary, checkedDescription, signals };
}

/** Assess several addresses with bounded concurrency, preserving order. */
export async function assessDeliverabilityBatch(
  emails: string[],
  concurrency = 6,
): Promise<DeliverabilityAssessment[]> {
  const out: DeliverabilityAssessment[] = [];
  for (let i = 0; i < emails.length; i += concurrency) {
    const chunk = emails.slice(i, i + concurrency);
    out.push(...(await Promise.all(chunk.map(e => assessDeliverability(e)))));
  }
  return out;
}

/** Human-readable label for a grade, for UI badges. */
export const GRADE_LABELS: Record<DeliverabilityGrade, string> = {
  confirmed_deliverable: "Confirmed by a real send",
  plausible: "Plausible",
  risky: "Risky",
  hard_invalid: "Invalid",
  confirmed_invalid: "Bounced",
};
