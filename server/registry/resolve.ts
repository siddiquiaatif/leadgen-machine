import {
  normalizeCompanyName,
  type Jurisdiction,
  type RegistryEntity,
} from "./types";

/* ------------------------------------------------------------------ *
 * Entity resolution: given a user's query and a register's candidates,
 * decide whether we are confident enough to say "this IS the company".
 *
 * Design intent: a wrong confident match is worse than no match, because the
 * user then emails the wrong company. So the bar for `matched` is deliberately
 * high, and everything else surfaces as `needs_review` with the candidates
 * shown, or `no_match`.
 * ------------------------------------------------------------------ */

export type MatchOutcome = "matched" | "needs_review" | "no_match";

export interface ScoredCandidate {
  entity: RegistryEntity;
  score: number;
  reasons: string[];
}

export interface ResolutionResult {
  outcome: MatchOutcome;
  /** Set only when outcome is "matched". */
  best?: ScoredCandidate;
  /** Ranked candidates, always populated when any were returned. */
  candidates: ScoredCandidate[];
  explanation: string;
  /**
   * What identity actually rests on.
   *
   * "registry_number" means a national register answered to an identifier, which
   * is categorically stronger than name similarity. The UI must be able to tell
   * the two apart, because a number match with a low name score is not a weak
   * match — the name score is simply irrelevant in that case.
   */
  matchBasis?: "registry_number" | "name_similarity";
}

/** Token set of the distinguishing part of a name. */
function tokens(name: string): string[] {
  return normalizeCompanyName(name).split(" ").filter(Boolean);
}

/** Jaccard-style overlap of query tokens against a candidate's tokens. */
export function nameOverlap(query: string, candidate: string): number {
  const q = tokens(query);
  const c = tokens(candidate);
  if (!q.length || !c.length) return 0;
  const cs = new Set(c);
  const shared = q.filter(t => cs.has(t)).length;
  // Weighted toward covering the query: users type the distinguishing words.
  const coverage = shared / q.length;
  const precision = shared / c.length;
  return 0.75 * coverage + 0.25 * precision;
}

/**
 * Addresses shared by very many companies (formation agents, co-working, virtual
 * offices) must not be treated as evidence — agreement there is meaningless.
 */
const HIGH_DENSITY_ADDRESS_PATTERNS = [
  /\bwework\b/i,
  /\bregus\b/i,
  /\bspaces\b/i,
  /\bawfis\b/i,
  /\b91springboard\b/i,
  /\bc\/o\b/i,
  /virtual office/i,
  /registered office service/i,
  /company formation/i,
  /\bmailbox\b/i,
  /suite \d+, ?\d+ .*(house|centre|center)/i,
  /business cent(re|er)/i,
  /\bcoworking\b/i,
  /\bco-working\b/i,
];

export function isHighDensityAddress(address?: string): boolean {
  const a = (address || "").trim();
  if (!a) return false;
  return HIGH_DENSITY_ADDRESS_PATTERNS.some(p => p.test(a));
}

/** Loose containment test for a user-supplied locality inside a registered address. */
function addressMentions(address: string | undefined, hint: string): boolean {
  const a = (address || "").toLowerCase();
  const h = hint.toLowerCase().trim();
  if (!a || h.length < 3) return false;
  return a.includes(h);
}

export interface ResolveInput {
  query: string;
  /** Free-text city/state/region the user gave, if any. */
  region?: string;
  jurisdiction: Jurisdiction;
  candidates: RegistryEntity[];
  /**
   * A registry number we already trust — currently only ever from GLEIF's
   * `registeredAs`. When a candidate carries exactly this number, identity is
   * established by the identifier, so name scoring must not be allowed to
   * override it: the register itself has told us these are the same entity.
   */
  expectedRegistryNumber?: string;
}

/** Score one candidate against the query. Range is roughly 0–100. */
export function scoreCandidate(
  input: Pick<ResolveInput, "query" | "region">,
  entity: RegistryEntity,
): ScoredCandidate {
  const reasons: string[] = [];
  let score = 0;

  const overlap = nameOverlap(input.query, entity.legalName);
  const nameScore = Math.round(overlap * 70);
  score += nameScore;
  if (normalizeCompanyName(input.query) === normalizeCompanyName(entity.legalName)) {
    score += 12;
    reasons.push("Legal name matches the query exactly (ignoring legal-form suffix)");
  } else if (overlap >= 0.8) {
    reasons.push("Legal name closely matches the query");
  } else if (overlap >= 0.5) {
    reasons.push("Legal name partially matches the query");
  } else {
    reasons.push("Legal name differs substantially from the query");
  }

  // Region agreement is real evidence, but only from a non-generic address.
  if (input.region) {
    const regionHit =
      addressMentions(entity.registeredAddress, input.region) ||
      addressMentions(entity.region, input.region);
    if (regionHit) {
      if (isHighDensityAddress(entity.registeredAddress)) {
        score += 2;
        reasons.push(
          "Location agrees, but the registered address looks like a shared/serviced office, so it is weak evidence",
        );
      } else {
        score += 12;
        reasons.push("Registered location agrees with the location you gave");
      }
    } else {
      score -= 6;
      reasons.push("Registered location does not mention the location you gave");
    }
  }

  // A struck-off or dissolved company is rarely the intended target.
  if (entity.status === "active") {
    score += 6;
    reasons.push("Company is active on the register");
  } else if (entity.status === "struck_off" || entity.status === "dissolved") {
    score -= 15;
    reasons.push(`Company is ${entity.status.replace("_", " ")} on the register`);
  } else if (entity.status === "liquidation") {
    score -= 10;
    reasons.push("Company is in liquidation");
  }

  // Having at least one current officer means we can actually name a contact.
  if (entity.officers.some(o => o.isCurrent)) {
    score += 4;
    reasons.push("Register lists at least one current officer");
  }

  return { entity, score: Math.max(0, Math.min(100, score)), reasons };
}

/** Confidence thresholds, deliberately conservative. */
export const ACCEPT_SCORE = 72;
export const REVIEW_SCORE = 45;
/** A near-tie between the top two candidates must never auto-accept. */
export const AMBIGUITY_MARGIN = 8;

export function resolveEntity(input: ResolveInput): ResolutionResult {
  // Identifier match short-circuits scoring. A national register answering to a
  // specific number is stronger evidence than any name similarity, and it is the
  // whole reason the GLEIF pre-resolution step exists.
  if (input.expectedRegistryNumber) {
    const wanted = input.expectedRegistryNumber.trim().toUpperCase();
    const exact = input.candidates.find(c => c.registryNumber.trim().toUpperCase() === wanted);
    if (exact) {
      const scored = input.candidates
        .map(e => scoreCandidate(input, e))
        .sort((a, b) => b.score - a.score);
      const best = scored.find(s => s.entity.registryNumber.trim().toUpperCase() === wanted)!;
      return {
        outcome: "matched",
        best: {
          ...best,
          /*
           * Deliberately NOT the name score. The register was queried by number,
           * so `query` is that number and name overlap is near zero — reporting
           * it would show the strongest possible match as a weak one (observed:
           * Barclays scored 10/100 on the number route). Identity here comes from
           * the identifier, so the score must say so.
           */
          score: 100,
          reasons: [
            `Register returned the company holding registry number ${exact.registryNumber}, which is the number GLEIF holds for this entity`,
            // Drop name-similarity reasoning: meaningless for a number query, and
            // it reads as contradictory beside a confirmed identifier match.
            ...best.reasons.filter(r => !/^Legal name /.test(r)),
          ],
        },
        candidates: scored,
        matchBasis: "registry_number",
        explanation:
          "The register was queried by registry number rather than by name, and returned this company, " +
          "so identity rests on the identifier rather than on name similarity.",
      };
    }
  }

  const scored = input.candidates
    .map(e => scoreCandidate(input, e))
    .sort((a, b) => b.score - a.score);

  if (!scored.length) {
    return {
      outcome: "no_match",
      candidates: [],
      matchBasis: "name_similarity",
      explanation: "The official register returned no company for this name.",
    };
  }

  const [top, second] = scored;

  if (top.score < REVIEW_SCORE) {
    return {
      outcome: "no_match",
      candidates: scored,
      matchBasis: "name_similarity",
      explanation:
        "No candidate resembled the name closely enough to claim a match, so nothing is reported as verified.",
    };
  }

  const ambiguous = !!second && top.score - second.score < AMBIGUITY_MARGIN;
  if (top.score >= ACCEPT_SCORE && !ambiguous) {
    return {
      outcome: "matched",
      best: top,
      candidates: scored,
      matchBasis: "name_similarity",
      explanation: "One company on the official register matches the name you gave.",
    };
  }

  return {
    outcome: "needs_review",
    candidates: scored,
    matchBasis: "name_similarity",
    explanation: ambiguous
      ? "Two or more companies on the register match this name about equally well, so you should pick the right one."
      : "The closest company on the register is a partial match only, so it needs your confirmation.",
  };
}
