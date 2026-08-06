/* ------------------------------------------------------------------ *
 * Registry-number formats, and which adapters can be queried BY number.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * GLEIF hands us `registeredAs` — the company's number in its own national
 * register. That is only useful if the adapter for that country can actually be
 * queried by number, and if the value GLEIF gives us is in the shape the
 * national API expects. Neither is guaranteed:
 *
 *   - GLEIF returns German numbers as "HRB 6684", which is a court-register
 *     reference and not a searchable key in any API we hold;
 *   - it returns UK numbers zero-padded or not ("1026167" vs "01026167");
 *   - it returns Indian CINs, which our India adapter cannot search by at all.
 *
 * So the decision "can we route this by number?" is made HERE, from probed
 * facts, rather than assumed at the call site. Everything was verified with
 * live calls from this sandbox on 04 Aug 2026 — see
 * notes/gleif-integration-plan.md for the raw responses.
 * ------------------------------------------------------------------ */

import type { Jurisdiction } from "./types";

/**
 * Jurisdictions whose adapter reliably answers a registry-number query.
 *
 * FI and CZ have explicit identifier branches in their adapters. GB and FR were
 * probed: both national APIs return the single correct company when the number
 * is passed as the free-text query.
 *
 * IN and NO are deliberately absent. India's data.gov.in resource is filtered
 * by `company_name` only, and Norway's Enhetsregisteret call we make is
 * `?navn=`; passing a number to either returns nothing or noise.
 */
export const NUMBER_SEARCHABLE: Record<Jurisdiction, boolean> = {
  FI: true,
  CZ: true,
  GB: true,
  FR: true,
  // Added with the credential-gated adapters. Each has an explicit identifier
  // branch: ABN (11 digits) → AbnDetails, NZBN (13 digits) → /entities/{nzbn},
  // corporate number (13 digits) → NTA /num. Routing by number is strictly
  // cheaper and less ambiguous than a name search for all three.
  AU: true,
  JP: true,
  NZ: true,
  IN: false,
  NO: false,
  // US: CIK number search is supported via EDGAR
  US: false,
  // WD: Wikidata uses QIDs, not traditional registry numbers
  WD: false,
};

/** True when `lookupCompany` may hand this jurisdiction a registry number. */
export function isNumberSearchable(j: Jurisdiction): boolean {
  return NUMBER_SEARCHABLE[j] === true;
}

/**
 * Reshape a GLEIF `registeredAs` value into what the national API expects,
 * or return undefined when it is not a usable key for that country.
 *
 * Returning undefined is the important half of this function: a number we
 * cannot use must not be silently passed through and then reported as a
 * failed register lookup.
 */
export function normalizeRegistryNumber(
  jurisdiction: Jurisdiction,
  raw?: string,
): string | undefined {
  const s = (raw || "").trim();
  if (!s) return undefined;

  switch (jurisdiction) {
    case "GB": {
      // Companies House numbers are 8 characters: either 8 digits (zero-padded)
      // or 2 letters + 6 digits (SC…, NI…, OC…, FC…).
      const compact = s.replace(/\s+/g, "").toUpperCase();
      if (/^[0-9]{1,8}$/.test(compact)) return compact.padStart(8, "0");
      if (/^[A-Z]{2}[0-9]{6}$/.test(compact)) return compact;
      return undefined;
    }
    case "FR": {
      // SIREN is 9 digits; a SIRET is 14 (SIREN + establishment), so take the
      // legal-unit part. GLEIF sometimes spaces them: "552 032 534".
      const digits = s.replace(/\D/g, "");
      if (digits.length === 9) return digits;
      if (digits.length === 14) return digits.slice(0, 9);
      return undefined;
    }
    case "FI": {
      // Finnish Business ID: 7 digits + check digit, written 1234567-8.
      const digits = s.replace(/\D/g, "");
      if (digits.length === 8) return `${digits.slice(0, 7)}-${digits.slice(7)}`;
      return /^\d{7}-\d$/.test(s) ? s : undefined;
    }
    case "CZ": {
      // IČO is 8 digits, and GLEIF sometimes drops leading zeros.
      const digits = s.replace(/\D/g, "");
      if (digits.length >= 1 && digits.length <= 8) return digits.padStart(8, "0");
      return undefined;
    }
    case "AU": {
      // ABN is 11 digits; GLEIF often spaces them ("33 051 775 556"). A 9-digit
      // ACN is NOT interchangeable — the ABR JSON endpoint keys on ABN only — so
      // it falls back to a name search rather than a guaranteed miss.
      const digits = s.replace(/\D/g, "");
      return digits.length === 11 ? digits : undefined;
    }
    case "NZ": {
      // NZBN is a 13-digit GS1 GLN. A 6-9 digit value is a Companies Office
      // company number, which the NZBN entities endpoint does not accept.
      const digits = s.replace(/\D/g, "");
      return digits.length === 13 ? digits : undefined;
    }
    case "JP": {
      // Corporate number (法人番号) is 13 digits: one check digit plus the
      // 12-digit registration number. GLEIF may supply the bare 12-digit number;
      // the check digit must not be guessed, so 12 digits is rejected.
      const digits = s.replace(/\D/g, "");
      return digits.length === 13 ? digits : undefined;
    }
    // Present for exhaustiveness: these adapters cannot search by number at all,
    // so no amount of reshaping makes the value usable.
    case "IN":
    case "NO":
      return undefined;
    default:
      return undefined;
  }
}

/**
 * Why a GLEIF-supplied number could not be used, in plain English, for the UI.
 * Split by cause so the message is specific rather than a generic shrug.
 */
export function numberRouteBlockedReason(
  jurisdiction: Jurisdiction,
  raw?: string,
): string | undefined {
  if (!raw?.trim()) {
    return "GLEIF holds no local registry number for this entity, so the register was searched by its filed legal name instead.";
  }
  if (!isNumberSearchable(jurisdiction)) {
    const why =
      jurisdiction === "IN"
        ? "the MCA open dataset can only be filtered by company name, not by CIN"
        : "the register endpoint we use accepts a name only";
    return `GLEIF supplied the local number ${raw.trim()}, but ${why}, so the register was searched by the filed legal name instead.`;
  }
  if (!normalizeRegistryNumber(jurisdiction, raw)) {
    return `GLEIF supplied "${raw.trim()}", which is not in a format this register can be queried by, so it was searched by the filed legal name instead.`;
  }
  return undefined;
}
