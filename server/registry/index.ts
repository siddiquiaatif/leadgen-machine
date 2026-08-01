import type { Jurisdiction, RegistryAdapter } from "./types";
import { indiaAdapter } from "./indiaAdapter";
import { ukAdapter } from "./ukAdapter";
import { franceAdapter } from "./franceAdapter";

export const ADAPTERS: Record<Jurisdiction, RegistryAdapter> = {
  IN: indiaAdapter,
  GB: ukAdapter,
  FR: franceAdapter,
};

export const JURISDICTION_LABEL: Record<Jurisdiction, string> = {
  IN: "India",
  GB: "United Kingdom",
  FR: "France",
};

/** Which registers we can actually query right now, with the reason if not. */
export function registryAvailability(): {
  jurisdiction: Jurisdiction;
  label: string;
  sourceRegister: string;
  available: boolean;
  reason?: string;
}[] {
  return (Object.keys(ADAPTERS) as Jurisdiction[]).map(j => {
    const a = ADAPTERS[j];
    return {
      jurisdiction: j,
      label: JURISDICTION_LABEL[j],
      sourceRegister: a.sourceRegister,
      available: a.isAvailable(),
      reason: a.unavailableReason(),
    };
  });
}

/**
 * Guess which register to hit from a free-text region/country hint.
 * Returns undefined when the hint is absent or ambiguous — the caller then
 * asks the user rather than silently searching the wrong country.
 */
export function inferJurisdiction(hint?: string): Jurisdiction | undefined {
  const h = (hint || "").toLowerCase().trim();
  if (!h) return undefined;

  const IN_HINTS = [
    "india", "indian", "bharat", "mumbai", "delhi", "new delhi", "bengaluru", "bangalore",
    "chennai", "hyderabad", "kolkata", "pune", "ahmedabad", "gurgaon", "gurugram", "noida",
    "jaipur", "surat", "lucknow", "kochi", "cochin", "chandigarh", "indore", "nagpur",
    "maharashtra", "karnataka", "tamil nadu", "telangana", "gujarat", "haryana", "punjab",
    "kerala", "rajasthan", "west bengal", "uttar pradesh", "madhya pradesh", "odisha", "bihar",
  ];
  const GB_HINTS = [
    "united kingdom", "uk", "u.k.", "great britain", "britain", "england", "scotland",
    "wales", "northern ireland", "london", "manchester", "birmingham", "leeds", "glasgow",
    "edinburgh", "bristol", "liverpool", "cardiff", "belfast", "sheffield", "leicester",
  ];
  const FR_HINTS = [
    "france", "french", "paris", "lyon", "marseille", "toulouse", "bordeaux", "lille",
    "nantes", "nice", "strasbourg", "montpellier", "rennes", "grenoble", "ile-de-france",
    "île-de-france", "occitanie", "bretagne", "normandie", "provence",
  ];

  const hit = (list: string[]) =>
    list.some(k => h === k || new RegExp(`(^|[^a-z])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(h));

  if (hit(IN_HINTS)) return "IN";
  if (hit(GB_HINTS)) return "GB";
  if (hit(FR_HINTS)) return "FR";
  return undefined;
}

export { indiaAdapter, ukAdapter, franceAdapter };
