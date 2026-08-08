/* ------------------------------------------------------------------ *
 * GLEIF — global pre-resolution layer.
 *
 * WHAT THIS IS FOR
 * ----------------
 * Every national adapter has the same weakness: it can only be searched by
 * name, and a name is a bad key. "Siemens" matches dozens of entities and the
 * register cannot tell you which one you meant.
 *
 * GLEIF fixes exactly that. Given a name it returns an LEI, the jurisdiction,
 * and — crucially — `registeredAs`, the company's number in its OWN national
 * register. So we can turn a fuzzy name into a hard registry number and then
 * ask the national register by number instead of by name.
 *
 * WHAT THIS IS NOT
 * ----------------
 * GLEIF is not a company register and must never be presented as one:
 *   - it publishes no officers, so it can never source a decision-maker;
 *   - it publishes no phone and no email;
 *   - it covers ~2.7M entities that needed an identifier for financial-market
 *     reporting, which is a large/mid-cap skew — most SMBs have no LEI.
 * Absence of an LEI is therefore never evidence that a company is not real.
 *
 * Endpoint behaviour was probed with curl from this sandbox on 04 Aug 2026;
 * see notes/gleif-integration-plan.md for the raw responses.
 * ------------------------------------------------------------------ */

import {
  GLEIF_PROVENANCE,
  type CorroborationLevel,
} from "./provenance";
import { normalizeCompanyName } from "./types";

const GLEIF_BASE = "https://api.gleif.org/api/v1/lei-records";

/** GLEIF answers in 2.5-4s when warm; beyond 15s something is wrong. */
const GLEIF_TIMEOUT_MS = 15_000;

/** Deliberately small: GLEIF throttles per IP and we hold no key. */
const MAX_ATTEMPTS = 3;

export interface GleifRecord {
  lei: string;
  legalName: string;
  /**
   * ISO country of the entity's legal jurisdiction. GLEIF sometimes returns a
   * subdivision (`US-DE`), so this is normalised to the 2-letter country.
   */
  country?: string;
  /** Verbatim GLEIF jurisdiction, subdivision included, for display. */
  jurisdictionRaw?: string;
  /**
   * The entity's number in its OWN national register, e.g. "HRB 6684".
   * This is the field that makes GLEIF worth calling.
   */
  registeredAs?: string;
  /** GLEIF's code for the registration authority that issued `registeredAs`. */
  registrationAuthorityId?: string;
  legalAddress?: string;
  city?: string;
  region?: string;
  postalCode?: string;
  /** Entity status as GLEIF holds it: ACTIVE / INACTIVE / NULL. */
  entityStatus?: string;
  /** LEI registration status: ISSUED / LAPSED / RETIRED / ANNULLED... */
  registrationStatus?: string;
  corroborationLevel: CorroborationLevel;
  /** ISO date GLEIF last updated the record. */
  lastUpdated?: string;
  legalForm?: string;
}

export type GleifOutcome =
  /** One clear best record. */
  | "resolved"
  /** Several plausible records; the caller must not pick silently. */
  | "ambiguous"
  /** GLEIF holds nothing under this name — common, and not an error. */
  | "no_lei"
  /** GLEIF could not be reached or refused; we say so rather than guess. */
  | "unavailable";

export interface GleifResolution {
  outcome: GleifOutcome;
  explanation: string;
  /** Populated on "resolved". */
  record?: GleifRecord;
  /** Populated on "ambiguous" so the caller can offer a choice. */
  candidates: GleifRecord[];
  /** Verbatim attribution, required wherever a GLEIF field is displayed. */
  attribution: string;
  /** Restated on every response so a caller cannot forget the coverage skew. */
  coverageCaveat: string;
}

function normaliseCorroboration(raw: unknown): CorroborationLevel {
  const s = typeof raw === "string" ? raw.toUpperCase().trim() : "";
  if (s === "FULLY_CORROBORATED" || s === "PARTIALLY_CORROBORATED" || s === "ENTITY_SUPPLIED_ONLY") {
    return s;
  }
  return "UNKNOWN";
}

/** `US-DE` -> `US`; `DE` -> `DE`; anything unusable -> undefined. */
export function countryFromGleifJurisdiction(raw?: string): string | undefined {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return undefined;
  const head = s.split("-")[0];
  return /^[A-Z]{2}$/.test(head) ? head : undefined;
}

/** Pull our record shape out of one JSON:API item, tolerating missing branches. */
function parseRecord(item: unknown): GleifRecord | undefined {
  if (!item || typeof item !== "object") return undefined;
  const o = item as Record<string, any>;
  const lei = typeof o.id === "string" ? o.id : undefined;
  const attrs = o.attributes;
  if (!lei || !attrs || typeof attrs !== "object") return undefined;

  const entity = attrs.entity ?? {};
  const legalName =
    typeof entity?.legalName?.name === "string" ? entity.legalName.name.trim() : undefined;
  if (!legalName) return undefined;

  const addr = entity?.legalAddress ?? {};
  const lines: string[] = Array.isArray(addr.addressLines)
    ? addr.addressLines.filter((l: unknown): l is string => typeof l === "string" && l.trim() !== "")
    : [];
  const addressParts = [...lines, addr.city, addr.region, addr.postalCode, addr.country]
    .filter((p: unknown): p is string => typeof p === "string" && p.trim() !== "");

  const jurisdictionRaw = typeof entity.jurisdiction === "string" ? entity.jurisdiction : undefined;

  return {
    lei,
    legalName,
    country: countryFromGleifJurisdiction(jurisdictionRaw) || countryFromGleifJurisdiction(addr.country),
    jurisdictionRaw,
    registeredAs: typeof entity.registeredAs === "string" && entity.registeredAs.trim() !== ""
      ? entity.registeredAs.trim()
      : undefined,
    registrationAuthorityId:
      typeof entity?.registeredAt?.id === "string" ? entity.registeredAt.id : undefined,
    legalAddress: addressParts.length ? addressParts.join(", ") : undefined,
    city: typeof addr.city === "string" ? addr.city : undefined,
    region: typeof addr.region === "string" ? addr.region : undefined,
    postalCode: typeof addr.postalCode === "string" ? addr.postalCode : undefined,
    entityStatus: typeof entity.status === "string" ? entity.status : undefined,
    registrationStatus:
      typeof attrs?.registration?.status === "string" ? attrs.registration.status : undefined,
    corroborationLevel: normaliseCorroboration(attrs?.registration?.corroborationLevel),
    lastUpdated:
      typeof attrs?.registration?.lastUpdateDate === "string"
        ? attrs.registration.lastUpdateDate.slice(0, 10)
        : undefined,
    legalForm: typeof entity?.legalForm?.id === "string" ? entity.legalForm.id : undefined,
  };
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * GET with backoff on 429/5xx. GLEIF publishes no key-less quota, so the only
 * safe assumption is that we will be throttled and must back off politely —
 * honouring `Retry-After` when the server states it.
 */
async function gleifGet(url: string): Promise<unknown> {
  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GLEIF_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/vnd.api+json",
          // GLEIF asks for an identifiable agent; being anonymous invites blocks.
          "User-Agent": "LEADLINE/1.0 (registry lookup; +https://leadline.app)",
        },
      });

      if (res.status === 429 || res.status >= 500) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 8_000)
          : 500 * 2 ** (attempt - 1);
        lastError = `GLEIF returned HTTP ${res.status}`;
        if (attempt < MAX_ATTEMPTS) {
          await sleep(waitMs);
          continue;
        }
        throw new Error(lastError);
      }

      if (!res.ok) throw new Error(`GLEIF returned HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg.includes("aborted") ? "GLEIF did not respond within 15s" : msg;
      // Network/timeout errors are worth one retry; a definitive HTTP error is not.
      if (attempt < MAX_ATTEMPTS && !msg.startsWith("GLEIF returned HTTP 4")) {
        await sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      throw new Error(lastError);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError || "GLEIF call failed");
}

function buildUrl(name: string, country?: string, size = 10): string {
  // Brackets MUST be percent-encoded — GLEIF rejects raw [ ] with HTTP 400.
  const params = [
    `filter%5Bentity.legalName%5D=${encodeURIComponent(name)}`,
    `page%5Bsize%5D=${size}`,
  ];
  if (country) params.splice(1, 0, `filter%5Bentity.legalAddress.country%5D=${encodeURIComponent(country)}`);
  return `${GLEIF_BASE}?${params.join("&")}`;
}

function base(): Pick<GleifResolution, "attribution" | "coverageCaveat" | "candidates"> {
  return {
    candidates: [],
    attribution: GLEIF_PROVENANCE.attribution,
    coverageCaveat: GLEIF_PROVENANCE.coverageCaveat,
  };
}

/**
 * How well a returned name answers the name we asked for.
 *
 * This matters more than it looks. GLEIF's `entity.legalName` filter is a TOKEN
 * match, not an exact match: asking for "Infosys Limited" also returns "PERFECT
 * INFOSYS PRIVATE LIMITED" and "KVR INFOSYS PRIVATE LIMITED". Those all come
 * back ACTIVE / ISSUED / FULLY_CORROBORATED, so the registry-quality signals are
 * identical across them and cannot break the tie. Without a name term, an
 * obvious exact match would be reported as ambiguous.
 *
 * Normalisation is shared with the national adapters, so "Infosys Limited" and
 * "INFOSYS LIMITED" both reduce to "infosys" and agree.
 */
export function nameSimilarity(query: string, candidate: string): number {
  const q = normalizeCompanyName(query);
  const c = normalizeCompanyName(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;

  const qTokens = q.split(" ").filter(Boolean);
  const cTokens = c.split(" ").filter(Boolean);
  if (!qTokens.length || !cTokens.length) return 0;

  const shared = qTokens.filter(t => cTokens.includes(t)).length;
  // Penalise extra words in the candidate: "perfect infosys" is a different
  // company from "infosys", not a better match for it.
  const coverage = shared / qTokens.length;
  const precision = shared / cTokens.length;
  return Math.round(60 * coverage * precision);
}

/**
 * Prefer an exact name with a usable local registry number.
 *
 * Name similarity is weighted to dominate: a 100 for an exact normalised name
 * outweighs every registry-quality signal combined, because those signals are
 * near-constant across GLEIF's fuzzy results and so carry no discriminating
 * information.
 */
function scoreRecord(r: GleifRecord, query: string): number {
  let s = nameSimilarity(query, r.legalName) * 2;
  if (r.registeredAs) s += 20;
  if (r.entityStatus === "ACTIVE") s += 12;
  if (r.registrationStatus === "ISSUED") s += 8;
  if (r.corroborationLevel === "FULLY_CORROBORATED") s += 8;
  else if (r.corroborationLevel === "PARTIALLY_CORROBORATED") s += 4;
  if (r.country) s += 3;
  return s;
}

/**
 * Resolve a company name to its LEI, jurisdiction and national registry number.
 *
 * Never throws: an unreachable GLEIF returns `unavailable` so the caller can
 * carry on with a name-based national lookup rather than failing the request.
 */
export async function resolveViaGleif(
  name: string,
  opts: { country?: string } = {},
): Promise<GleifResolution> {
  const query = (name || "").trim();
  if (!query) {
    return { ...base(), outcome: "no_lei", explanation: "No company name was given." };
  }

  const first = await resolveExact(query, opts);

  // A miss may only mean the stored name carries a stale legal form. Retry once
  // on the base name before concluding the entity has no LEI. "ambiguous" is
  // deliberately not retried: stripping a suffix widens the search, so it can
  // only make an already-crowded result set worse.
  if (first.outcome === "no_lei") {
    const stripped = stripLegalForm(query);
    if (stripped && stripped.toLowerCase() !== query.toLowerCase()) {
      const second = await resolveExact(stripped, opts);
      if (second.outcome === "resolved") {
        return {
          ...second,
          explanation:
            `${second.explanation} Matched on "${stripped}" after setting aside the ` +
            `legal form in "${query}", which the register does not carry under that exact name.`,
        };
      }
      // Surface the wider candidate list if the retry found contenders; a
      // shortlist the user can pick from beats a flat "no LEI".
      if (second.outcome === "ambiguous") return second;
    }
  }

  return first;
}

/**
 * One exact-name GLEIF lookup. Split out of resolveViaGleif so the
 * suffix-stripped retry reuses the same scoring and ambiguity rules rather
 * than duplicating them.
 */
async function resolveExact(
  query: string,
  opts: { country?: string },
): Promise<GleifResolution> {
  let payload: unknown;
  try {
    payload = await gleifGet(buildUrl(query, opts.country));
  } catch (err) {
    return {
      ...base(),
      outcome: "unavailable",
      explanation: `The GLEIF LEI index could not be reached (${
        err instanceof Error ? err.message : "unknown error"
      }), so no identifier was resolved.`,
    };
  }

  const data = (payload as Record<string, any>)?.data;
  const items = Array.isArray(data) ? data : [];
  const records = items
    .map(parseRecord)
    .filter((r): r is GleifRecord => r !== undefined)
    // An annulled or retired LEI is not a usable identifier.
    .filter(r => r.registrationStatus !== "ANNULLED")
    .sort((a, b) => scoreRecord(b, query) - scoreRecord(a, query));

  if (!records.length) {
    return {
      ...base(),
      outcome: "no_lei",
      explanation:
        `The GLEIF LEI index holds no entity under "${query}"` +
        (opts.country ? ` registered in ${opts.country}. ` : ". ") +
        "Most small and mid-sized companies have no LEI, so this does not mean the company is not real.",
    };
  }

  const best = records[0];
  const runnerUp = records[1];

  // Two records of comparable merit means we genuinely cannot tell them apart,
  // and picking one would put a wrong registry number into a national lookup.
  const margin = runnerUp
    ? scoreRecord(best, query) - scoreRecord(runnerUp, query)
    : Infinity;
  // A weak best match is not a match at all, however far ahead of the rest it is.
  const strongEnough = nameSimilarity(query, best.legalName) >= 50;
  if (!strongEnough || margin < 25) {
    return {
      ...base(),
      outcome: "ambiguous",
      explanation:
        `The GLEIF LEI index returned ${records.length} ${records.length === 1 ? "entity" : "entities"} for ` +
        `"${query}" and none is a clear enough match to assume, so no identifier was taken. ` +
        (opts.country ? "Pick the intended entity below." : "Adding a country usually narrows it."),
      candidates: records.slice(0, 8),
    };
  }

  return {
    ...base(),
    outcome: "resolved",
    explanation:
      `Identified in the GLEIF LEI index as ${best.legalName} (LEI ${best.lei})` +
      (best.registeredAs ? `, filed locally as ${best.registeredAs}` : "") +
      ".",
    record: best,
    candidates: records.slice(0, 8),
  };
}
/**
 * Legal-form suffixes, longest first so "Private Limited" is stripped whole
 * rather than leaving a dangling "Private".
 *
 * Why this exists: GLEIF's legalName filter is effectively exact, and a stored
 * lead name often carries the legal form the company had when it was first
 * captured. Ather Energy converted from "Private Limited" to "Limited" at its
 * 2025 IPO, so the stored "Ather Energy Private Limited" matched nothing while
 * "Ather Energy" matched immediately. The base name is stable; only the legal
 * form drifts. Stripping it recovers the match without guessing at renames.
 */
const LEGAL_FORM_SUFFIXES = [
  "private limited company",
  "public limited company",
  "private limited",
  "pvt limited",
  "pvt ltd",
  "pte ltd",
  "p limited",
  "limited liability partnership",
  "limited liability company",
  "incorporated",
  "corporation",
  "company",
  "limited",
  "holdings",
  "gmbh",
  "aktiengesellschaft",
  "llp",
  "llc",
  "ltd",
  "inc",
  "corp",
  "plc",
  "nv",
  "bv",
  "sa",
  "ag",
  "as",
  "oy",
  "ab",
  "spa",
  "srl",
  "sas",
  "kk",
];

/**
 * Strip trailing legal-form words. Applied repeatedly so compound tails like
 * "Holdings Private Limited" reduce to the trading name.
 *
 * Returns undefined when nothing was stripped, or when stripping would leave
 * too little to search on — a bare "Tata" would match hundreds of entities and
 * the ambiguity guard would reject it anyway, so the retry is not worth a call.
 */
export function stripLegalForm(name: string): string | undefined {
  let current = (name || "").trim();
  let changed = false;

  // Repeat because suffixes stack ("... Holdings Private Limited").
  for (let pass = 0; pass < 4; pass += 1) {
    const lower = current.toLowerCase();
    let strippedThisPass = false;

    for (const suffix of LEGAL_FORM_SUFFIXES) {
      // Require a word boundary so "Limitless" is never read as "Limited".
      if (lower.endsWith(` ${suffix}`)) {
        current = current.slice(0, current.length - suffix.length - 1).trim();
        changed = true;
        strippedThisPass = true;
        break;
      }
    }

    // Drop a trailing comma/period left behind by "Acme, Inc."
    const tidied = current.replace(/[,.\s]+$/, "").trim();
    if (tidied !== current) {
      current = tidied;
      changed = true;
    }

    if (!strippedThisPass) break;
  }

  if (!changed) return undefined;
  // Two characters cannot identify a company; one token may still be a real
  // trading name ("Zomato", "Nykaa"), so only length is gated here.
  if (current.length < 3) return undefined;
  return current;
}
