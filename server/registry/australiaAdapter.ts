import { requireProvenance } from "./provenance";
import {
  type EntityStatus,
  type RegistryAdapter,
  type RegistryEntity,
} from "./types";

/* ------------------------------------------------------------------ *
 * Australia — Australian Business Register (ABR) JSON web services
 *
 * Endpoints (both require a free registered GUID, verified live 04 Aug 2026):
 *   GET https://abr.business.gov.au/json/MatchingNames.aspx?name=<name>&guid=<GUID>
 *   GET https://abr.business.gov.au/json/AbnDetails.aspx?abn=<abn>&guid=<GUID>
 *
 * TWO TRAPS, both confirmed against the live service — see
 * notes/registry-au-jp-nz-api-shapes.md for the raw probe output.
 *
 * 1. The response is JSONP, not JSON: the body arrives wrapped as
 *    `callback({...})`. Calling res.json() on it throws.
 * 2. Failures still return HTTP 200. A bad GUID answered 200 with
 *    {"Message":"The GUID entered is not recognised as a Registered Party"}.
 *    So checking res.ok is NOT enough — without inspecting `Message`, a rejected
 *    credential is indistinguishable from "no such company", which is the worst
 *    possible failure mode for a tool whose whole promise is honest sourcing.
 *
 * COMPLIANCE NOTE
 * CC BY 3.0 AU permits commercial reuse, but the ABR web-service terms restrict
 * use to verifying business details. Australia is therefore declared `unclear`
 * in provenance.ts, which makes isRecordMarketable() false. This adapter exists
 * to VERIFY companies the user already has — never to build a prospect list.
 *
 * ABR publishes no officers or directors at all (that is ASIC's paid extract),
 * so officers is always [] and no decision-maker can be registry-sourced here.
 * ------------------------------------------------------------------ */

const NAME_SEARCH = "https://abr.business.gov.au/json/MatchingNames.aspx";
const ABN_DETAILS = "https://abr.business.gov.au/json/AbnDetails.aspx";
const SOURCE = "Australian Business Register (ABR) / ASIC";

/** ABR entity-type codes worth naming; the payload also carries a label. */
const ENTITY_TYPES: Record<string, string> = {
  PRV: "Australian private company",
  PUB: "Australian public company",
  IND: "Individual / sole trader",
  PTR: "Partnership",
  DTT: "Discretionary trust",
  FPT: "Family partnership",
  CGE: "Commonwealth government entity",
  SGE: "State government entity",
  LGE: "Local government entity",
  OIE: "Other incorporated entity",
  ADF: "Approved deposit fund",
};

interface AbrName {
  Abn?: string;
  AbnStatus?: string;
  IsCurrent?: boolean;
  Name?: string;
  NameType?: string;
  Postcode?: string;
  Score?: number;
  State?: string;
}

interface AbrMatchingNames {
  Message?: string;
  Names?: AbrName[];
}

interface AbrDetails {
  Abn?: string;
  AbnStatus?: string;
  AbnStatusEffectiveFrom?: string;
  Acn?: string;
  AddressDate?: string | null;
  AddressPostcode?: string;
  AddressState?: string;
  BusinessName?: string[];
  EntityName?: string;
  EntityTypeCode?: string;
  EntityTypeName?: string;
  Gst?: string | null;
  Message?: string;
}

function guid(): string | undefined {
  return (process.env.ABR_GUID || "").trim() || undefined;
}

/**
 * Unwrap the `callback(...)` JSONP envelope.
 *
 * Deliberately tolerant of the callback name and of surrounding whitespace,
 * because the wrapper is a presentation detail of the endpoint rather than a
 * documented contract. Returns undefined rather than throwing so the caller can
 * report a clean message instead of leaking a JSON parse error to the UI.
 */
export function parseJsonp<T>(body: string): T | undefined {
  const trimmed = (body || "").trim();
  if (!trimmed) return undefined;
  const open = trimmed.indexOf("(");
  const close = trimmed.lastIndexOf(")");
  const inner =
    open >= 0 && close > open ? trimmed.slice(open + 1, close) : trimmed;
  try {
    return JSON.parse(inner) as T;
  } catch {
    return undefined;
  }
}

/**
 * True when the payload's Message field is the ABR telling us the credential is
 * bad, rather than a note about the data. Kept separate from the empty-result
 * case on purpose: these must produce different user-facing outcomes.
 */
export function isCredentialRejection(message?: string): boolean {
  const m = (message || "").toLowerCase();
  if (!m.trim()) return false;
  return (
    m.includes("guid") ||
    m.includes("not recognised as a registered party") ||
    m.includes("not authorised") ||
    m.includes("unauthorized")
  );
}

/** Map the ABN status string to our shared status vocabulary. */
export function mapAbnStatus(raw?: string): { status: EntityStatus; label: string } {
  const s = (raw || "").trim().toLowerCase();
  if (!s) return { status: "unknown", label: "ABN status not published" };
  if (s === "active") return { status: "active", label: "Active ABN" };
  if (s === "cancelled") {
    // A cancelled ABN is not the same as a dissolved company — the entity may
    // still exist and simply no longer be registered for an ABN. Saying
    // "dissolved" here would be an inference the register did not make.
    return { status: "unknown", label: "ABN cancelled (the entity may still exist)" };
  }
  return { status: "unknown", label: `ABN status: ${raw}` };
}

async function abrGet<T>(url: string): Promise<T | undefined> {
  const res = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "LEADLINE/1.0" },
    signal: AbortSignal.timeout(20_000),
  });
  // Real HTTP errors do happen (the service goes down for maintenance), even
  // though credential errors do not surface here.
  if (!res.ok) throw new Error(`ABR request failed: HTTP ${res.status}`);
  const text = await res.text();
  const parsed = parseJsonp<T & { Message?: string }>(text);
  if (!parsed) {
    throw new Error("ABR returned a response that could not be parsed as JSON.");
  }
  if (isCredentialRejection(parsed.Message)) {
    throw new Error(`ABR rejected the registered GUID: ${parsed.Message}`);
  }
  return parsed;
}

export function mapAbrDetails(d: AbrDetails): RegistryEntity | undefined {
  const abn = (d.Abn || "").replace(/\s+/g, "");
  const legalName = (d.EntityName || "").trim();
  if (!abn || !legalName) return undefined;

  const prov = requireProvenance("AU");
  const mapped = mapAbnStatus(d.AbnStatus);
  const typeLabel =
    (d.EntityTypeName || "").trim() ||
    ENTITY_TYPES[(d.EntityTypeCode || "").toUpperCase()] ||
    undefined;

  // The ABR publishes only postcode and state — never a street address. Joining
  // what exists is honest; inventing a street line would not be.
  const addressParts = [d.AddressState, d.AddressPostcode].filter(Boolean);

  // Registered business names are trading names filed against the ABN. They are
  // not former names, but they are the other names this entity legitimately
  // trades under, which is what makes a CSV match succeed.
  const otherNames = (d.BusinessName || [])
    .map(n => (n || "").trim())
    .filter(n => n && n !== legalName);

  return {
    jurisdiction: "AU",
    registryNumber: abn,
    legalName,
    status: mapped.status,
    statusRaw: d.AbnStatusEffectiveFrom
      ? `${mapped.label} (effective from ${d.AbnStatusEffectiveFrom})`
      : mapped.label,
    registeredAddress: addressParts.length ? addressParts.join(" ") : undefined,
    postalCode: d.AddressPostcode || undefined,
    region: d.AddressState || undefined,
    sizeCategory: typeLabel,
    // GST registration is a real filed fact and a useful trading signal.
    vatNumber: d.Gst ? `GST registered from ${d.Gst}` : undefined,
    formerNames: otherNames.length
      ? otherNames.map(name => ({ name }))
      : undefined,
    sourceRegister: prov.register,
    sourceAsOf: d.AddressDate || undefined,
    officers: [],
    officerCurrency: "current_only",
    rawPayload: d,
  };
}

export const australiaAdapter: RegistryAdapter = {
  jurisdiction: "AU",
  sourceRegister: SOURCE,
  isAvailable: () => !!guid(),
  unavailableReason: () =>
    guid()
      ? undefined
      : "Australian lookups need a free ABR web-services GUID (ABR_GUID). Register at abr.business.gov.au/Documentation/WebServiceRegistration.",

  async search(query, opts) {
    const g = guid();
    if (!g) return [];
    const q = (query || "").trim();
    if (!q) return [];
    const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 25);

    // An 11-digit ABN goes straight to the detail lookup; anything else is a
    // name search, whose results carry only ABNs and must be resolved.
    const digits = q.replace(/\s+/g, "");
    const isAbn = /^\d{11}$/.test(digits);

    if (isAbn) {
      const d = await abrGet<AbrDetails>(
        `${ABN_DETAILS}?abn=${encodeURIComponent(digits)}&guid=${encodeURIComponent(g)}`,
      );
      const mapped = d ? mapAbrDetails(d) : undefined;
      return mapped ? [mapped] : [];
    }

    const matches = await abrGet<AbrMatchingNames>(
      `${NAME_SEARCH}?name=${encodeURIComponent(q)}&guid=${encodeURIComponent(g)}`,
    );

    // Prefer current, active records and the register's own relevance score,
    // then resolve a small number to full detail. Each resolution is a separate
    // HTTP call, so the cap matters: the name search happily returns 100 rows.
    const ranked = (matches?.Names || [])
      .filter(n => (n.Abn || "").trim())
      .sort((a, b) => {
        const cur = Number(b.IsCurrent === true) - Number(a.IsCurrent === true);
        if (cur !== 0) return cur;
        const act =
          Number((b.AbnStatus || "").toLowerCase() === "active") -
          Number((a.AbnStatus || "").toLowerCase() === "active");
        if (act !== 0) return act;
        return (b.Score ?? 0) - (a.Score ?? 0);
      });

    // De-duplicate: one ABN often appears several times, once per name type.
    const seen = new Set<string>();
    const abns: string[] = [];
    for (const n of ranked) {
      const abn = (n.Abn || "").replace(/\s+/g, "");
      if (!abn || seen.has(abn)) continue;
      seen.add(abn);
      abns.push(abn);
      if (abns.length >= Math.min(limit, 5)) break;
    }

    const out: RegistryEntity[] = [];
    for (const abn of abns) {
      // Sequential on purpose. The ABR is a small government service and this
      // path already costs one call per candidate; a burst risks a throttle for
      // no user-visible gain.
      const d = await abrGet<AbrDetails>(
        `${ABN_DETAILS}?abn=${encodeURIComponent(abn)}&guid=${encodeURIComponent(g)}`,
      );
      const mapped = d ? mapAbrDetails(d) : undefined;
      if (mapped) out.push(mapped);
    }
    return out;
  },
};

export const australiaHelpers = { parseJsonp, isCredentialRejection, mapAbnStatus, ENTITY_TYPES };
