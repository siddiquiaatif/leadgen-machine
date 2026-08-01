import {
  isExcludedRole,
  seniorityRank,
  type RegistryEntity,
  type RegistryOfficer,
} from "./types";

/* ------------------------------------------------------------------ *
 * Pick exactly ONE decision-maker from a register's officer list.
 *
 * Hard rules:
 *  - Never return an officer with a resignation date.
 *  - Never return an excluded role (auditor, company secretary, nominee,
 *    liquidator, receiver, insolvency administrator).
 *  - Never return anything at all when the register publishes no officers
 *    (India). Returning nothing is the correct, honest answer there.
 * ------------------------------------------------------------------ */

export type DecisionMakerConfidence =
  /** Register publishes resignations and this person is a live appointment. */
  | "registry_current"
  /** Register publishes present officers only — current as of its update date. */
  | "registry_present_only"
  /** Dated snapshot; the person may have left since. */
  | "registry_snapshot";

export interface DecisionMakerPick {
  officer: RegistryOfficer;
  confidence: DecisionMakerConfidence;
  /** Plain-English caveat to show next to the name. Never hidden from the user. */
  caveat: string;
  /** Other eligible current officers, for the "or contact instead" list. */
  alternates: RegistryOfficer[];
}

export interface NoDecisionMaker {
  officer: undefined;
  reason: string;
}

/** True when this officer may be shown as a commercial contact. */
export function isEligibleOfficer(o: RegistryOfficer): boolean {
  if (!o.name?.trim()) return false;
  // A resignation date means departed, regardless of the isCurrent flag.
  if (o.resignedOn) return false;
  if (!o.isCurrent) return false;
  if (isExcludedRole(o.role)) return false;
  // A corporate director is not a person you can email by name.
  if (o.isCorporate) return false;
  return true;
}

/** Most recent appointment first, used only to break seniority ties. */
function appointedDesc(a: RegistryOfficer, b: RegistryOfficer): number {
  return (b.appointedOn || "").localeCompare(a.appointedOn || "");
}

export function rankOfficers(officers: RegistryOfficer[]): RegistryOfficer[] {
  return officers
    .filter(isEligibleOfficer)
    .sort((a, b) => {
      const ra = seniorityRank(a.role);
      const rb = seniorityRank(b.role);
      if (ra !== rb) return ra - rb;
      return appointedDesc(a, b);
    });
}

function confidenceFor(entity: RegistryEntity): {
  confidence: DecisionMakerConfidence;
  caveat: string;
} {
  const asOf = entity.sourceAsOf ? ` (as of ${entity.sourceAsOf})` : "";
  switch (entity.officerCurrency) {
    case "resignations_published":
      return {
        confidence: "registry_current",
        caveat: `Current appointment on the official register${asOf}; resigned officers are excluded.`,
      };
    case "current_only":
      return {
        confidence: "registry_present_only",
        caveat: `The register publishes present officers only, with no resignation history${asOf}.`,
      };
    default:
      return {
        confidence: "registry_snapshot",
        caveat: `From a dated register snapshot${asOf}, so this person may have changed since.`,
      };
  }
}

export function pickDecisionMaker(entity: RegistryEntity): DecisionMakerPick | NoDecisionMaker {
  if (!entity.officers.length) {
    return {
      officer: undefined,
      reason:
        entity.jurisdiction === "IN"
          ? "The Indian company master data published by MCA contains no director names, so no decision-maker can be registry-verified here."
          : "This register returned no officers for the company.",
    };
  }

  const ranked = rankOfficers(entity.officers);
  if (!ranked.length) {
    const onlyExcluded = entity.officers.some(o => isExcludedRole(o.role));
    const onlyResigned = entity.officers.every(o => !!o.resignedOn || !o.isCurrent);
    return {
      officer: undefined,
      reason: onlyResigned
        ? "Every officer on the register has resigned, so there is no current decision-maker to contact."
        : onlyExcluded
          ? "The only officers on file are non-commercial roles (such as auditor or company secretary), which we do not present as sales contacts."
          : "No officer on the register is eligible to be shown as a decision-maker.",
    };
  }

  const [best, ...rest] = ranked;
  const { confidence, caveat } = confidenceFor(entity);
  return { officer: best, confidence, caveat, alternates: rest.slice(0, 5) };
}

export const decisionMakerHelpers = { isEligibleOfficer, rankOfficers, seniorityRank };
