import type { Jurisdiction, RegistryAdapter } from "./types";
import { indiaAdapter } from "./indiaAdapter";
import { ukAdapter } from "./ukAdapter";
import { franceAdapter } from "./franceAdapter";
import { norwayAdapter } from "./norwayAdapter";
import { finlandAdapter } from "./finlandAdapter";
import { czechAdapter } from "./czechAdapter";
import { australiaAdapter } from "./australiaAdapter";
import { japanAdapter } from "./japanAdapter";
import { newZealandAdapter } from "./newZealandAdapter";
import { secEdgarAdapter } from "./secEdgarAdapter";
import { wikidataAdapter } from "./wikidataAdapter";

export const ADAPTERS: Record<Jurisdiction, RegistryAdapter> = {
  IN: indiaAdapter,
  GB: ukAdapter,
  FR: franceAdapter,
  NO: norwayAdapter,
  FI: finlandAdapter,
  CZ: czechAdapter,
  AU: australiaAdapter,
  JP: japanAdapter,
  NZ: newZealandAdapter,
  US: secEdgarAdapter,
  WD: wikidataAdapter,
};

export const JURISDICTION_LABEL: Record<Jurisdiction, string> = {
  IN: "India",
  GB: "United Kingdom",
  FR: "France",
  NO: "Norway",
  FI: "Finland",
  CZ: "Czech Republic",
  AU: "Australia",
  JP: "Japan",
  NZ: "New Zealand",
  US: "United States (SEC EDGAR)",
  WD: "Global (Wikidata)",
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
  const NO_HINTS = [
    "norway", "norwegian", "norge", "oslo", "bergen", "trondheim", "stavanger",
    "tromso", "tromsø", "drammen", "kristiansand", "fredrikstad", "sandnes",
    "alesund", "ålesund", "bodo", "bodø", "viken", "vestland", "rogaland",
    "trondelag", "trøndelag",
  ];
  const FI_HINTS = [
    "finland", "finnish", "suomi", "helsinki", "espoo", "tampere", "vantaa", "oulu",
    "turku", "jyvaskyla", "jyväskylä", "lahti", "kuopio", "kouvola", "pori",
    "joensuu", "vaasa", "rovaniemi", "uusimaa", "pirkanmaa", "lappi",
  ];
  const CZ_HINTS = [
    "czech republic", "czechia", "czech", "cesko", "česko", "prague", "praha",
    "brno", "ostrava", "plzen", "plzeň", "pilsen", "liberec", "olomouc",
    "ceske budejovice", "české budějovice", "hradec kralove", "hradec králové",
    "pardubice", "zlin", "zlín", "bohemia", "moravia", "moravian",
    "mlada boleslav", "mladá boleslav", "usti nad labem", "ústí nad labem",
    "havirov", "havířov", "kladno", "most", "opava", "frydek-mistek",
    "frýdek-místek", "karvina", "karviná", "jihlava", "teplice", "decin",
    "děčín", "chomutov", "prerov", "přerov", "jablonec", "mlada", "trinec",
    "třinec", "vsetin", "vsetín", "silesia", "silesian",
  ];
  const AU_HINTS = [
    "australia", "australian", "sydney", "melbourne", "brisbane", "perth",
    "adelaide", "canberra", "hobart", "darwin", "gold coast", "newcastle",
    "wollongong", "geelong", "townsville", "cairns", "toowoomba", "ballarat",
    "bendigo", "new south wales", "nsw", "victoria", "queensland", "qld",
    "western australia", "south australia", "tasmania", "northern territory",
    "australian capital territory", "act",
  ];
  const JP_HINTS = [
    "japan", "japanese", "nippon", "nihon", "tokyo", "osaka", "yokohama",
    "nagoya", "sapporo", "fukuoka", "kobe", "kyoto", "kawasaki", "saitama",
    "hiroshima", "sendai", "chiba", "kitakyushu", "sakai", "niigata",
    "hamamatsu", "kumamoto", "okayama", "shizuoka", "kanagawa", "aichi",
    "hokkaido", "honshu", "kyushu", "okinawa", "kansai", "kanto",
  ];
  const NZ_HINTS = [
    "new zealand", "aotearoa", "auckland", "wellington", "christchurch",
    "hamilton", "tauranga", "dunedin", "palmerston north", "napier", "hastings",
    "nelson", "rotorua", "whangarei", "invercargill", "queenstown", "otago",
    "canterbury", "waikato", "northland", "southland", "taranaki", "manawatu",
    "hawke's bay", "hawkes bay", "bay of plenty",
  ];

  const US_HINTS = [
    "united states", "usa", "u.s.a.", "u.s.", "america", "american",
    "new york", "los angeles", "chicago", "houston", "phoenix", "philadelphia",
    "san antonio", "san diego", "dallas", "san jose", "austin", "jacksonville",
    "fort worth", "columbus", "charlotte", "indianapolis", "san francisco",
    "seattle", "denver", "nashville", "oklahoma city", "el paso", "washington dc",
    "washington d.c.", "boston", "las vegas", "memphis", "louisville", "portland",
    "baltimore", "milwaukee", "albuquerque", "tucson", "fresno", "sacramento",
    "mesa", "kansas city", "atlanta", "omaha", "colorado springs", "raleigh",
    "miami", "virginia beach", "minneapolis", "tampa", "new orleans", "arlington",
    "california", "texas", "florida", "new york state", "illinois", "pennsylvania",
    "ohio", "georgia", "michigan", "north carolina", "new jersey", "virginia",
    "washington state", "arizona", "massachusetts", "tennessee", "indiana",
    "missouri", "maryland", "wisconsin", "colorado", "minnesota", "south carolina",
    "alabama", "louisiana", "kentucky", "oregon", "oklahoma", "connecticut",
    "utah", "iowa", "nevada", "arkansas", "mississippi", "kansas", "new mexico",
    "nebraska", "west virginia", "idaho", "hawaii", "new hampshire", "maine",
    "montana", "rhode island", "delaware", "south dakota", "north dakota",
    "alaska", "vermont", "wyoming",
  ];
  const hit = (list: string[]) =>
    list.some(k => h === k || new RegExp(`(^|[^a-z])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(h));

  // Order matters where hints collide. "victoria" is an Australian state but also
  // a city in several countries, and "act" only means the ACT as a standalone
  // token — the word-boundary regex above already enforces that. New Zealand is
  // tested before Australia for "wellington"/"nelson", which exist in both.
  if (hit(IN_HINTS)) return "IN";
  if (hit(GB_HINTS)) return "GB";
  if (hit(FR_HINTS)) return "FR";
  if (hit(NO_HINTS)) return "NO";
  if (hit(FI_HINTS)) return "FI";
  if (hit(CZ_HINTS)) return "CZ";
  if (hit(NZ_HINTS)) return "NZ";
  if (hit(AU_HINTS)) return "AU";
  if (hit(JP_HINTS)) return "JP";
  if (hit(US_HINTS)) return "US";
  return undefined;
}

export {
  indiaAdapter,
  ukAdapter,
  franceAdapter,
  norwayAdapter,
  finlandAdapter,
  czechAdapter,
  australiaAdapter,
  japanAdapter,
  newZealandAdapter,
  secEdgarAdapter,
  wikidataAdapter,
};
