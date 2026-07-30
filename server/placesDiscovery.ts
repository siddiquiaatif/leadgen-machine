/**
 * Google Places-backed verified lead discovery.
 * Uses the built-in Maps proxy (no API key needed) to find REAL businesses
 * matching a query in a specific location, then enriches with Place Details
 * (phone, website) before inserting as leads.
 */
import {
  makeRequest,
  type PlacesSearchResult,
  type PlaceDetailsResult,
} from "./_core/map";

export type VerifiedBusiness = {
  placeId: string;
  companyName: string;
  address: string;
  location: string;
  phone: string | null;
  website: string | null;
  rating: number | null;
  ratingsTotal: number | null;
  types: string[];
};

/** Extract a short "city-ish" location from a formatted address. */
function shortLocation(formattedAddress: string): string {
  const parts = formattedAddress.split(",").map(p => p.trim()).filter(Boolean);
  if (parts.length <= 2) return formattedAddress;
  // Take the last 3 segments minus postal codes, e.g. "Andheri, Mumbai, Maharashtra"
  const tail = parts.slice(-3).map(p => p.replace(/\b\d{5,6}\b/g, "").trim()).filter(Boolean);
  return tail.join(", ");
}

/**
 * Search Google Places (Text Search) for real businesses, then fetch details
 * (phone + website) for the top operational results.
 */
export async function searchVerifiedBusinesses(
  query: string,
  location: string,
  count: number
): Promise<VerifiedBusiness[]> {
  const fullQuery = location ? `${query} in ${location}` : query;
  const search = await makeRequest<PlacesSearchResult>(
    "/maps/api/place/textsearch/json",
    { query: fullQuery }
  );

  if (search.status !== "OK" && search.status !== "ZERO_RESULTS") {
    throw new Error(`Places search failed: ${search.status}`);
  }

  const operational = (search.results ?? []).filter(
    r => !r.business_status || r.business_status === "OPERATIONAL"
  );
  const top = operational.slice(0, Math.max(1, Math.min(count, 20)));

  const detailed = await Promise.all(
    top.map(async r => {
      let phone: string | null = null;
      let website: string | null = null;
      try {
        const details = await makeRequest<PlaceDetailsResult>(
          "/maps/api/place/details/json",
          {
            place_id: r.place_id,
            fields:
              "name,formatted_address,formatted_phone_number,international_phone_number,website,rating,user_ratings_total",
          }
        );
        if (details.status === "OK" && details.result) {
          phone =
            details.result.international_phone_number ??
            details.result.formatted_phone_number ??
            null;
          website = details.result.website ?? null;
        }
      } catch {
        // Details are best-effort; the search result alone is still a verified business
      }
      return {
        placeId: r.place_id,
        companyName: r.name,
        address: r.formatted_address,
        location: shortLocation(r.formatted_address),
        phone,
        website,
        rating: r.rating ?? null,
        ratingsTotal: r.user_ratings_total ?? null,
        types: r.types ?? [],
      } satisfies VerifiedBusiness;
    })
  );

  return detailed;
}

/** Places Text Search queries should stay well under 300 chars total. */
const MAX_QUERY_CHARS = 300;
/** Reserve room for the " in <location>" join so query+location stays under the cap. */
const MAX_TERM_CHARS = 140;

/** Split a comma/semicolon/newline-separated user input into distinct terms. */
export function splitTerms(input: string, maxTerms: number): string[] {
  const terms = input
    .split(/[,;\n]/)
    .map(t => t.trim().slice(0, MAX_TERM_CHARS))
    .filter(Boolean);
  const unique: string[] = [];
  for (const t of terms) {
    if (!unique.some(u => u.toLowerCase() === t.toLowerCase())) unique.push(t);
    if (unique.length >= maxTerms) break;
  }
  return unique.length > 0 ? unique : [input.trim().slice(0, MAX_TERM_CHARS)].filter(Boolean);
}

/**
 * Multi-term verified discovery: accepts comma-separated business types and
 * locations of any length, splits them into individual (type, location)
 * Places searches (each well under query limits), dedupes by placeId, and
 * merges results round-robin so every combination is represented.
 */
export async function searchVerifiedBusinessesMulti(
  queryInput: string,
  locationInput: string,
  count: number
): Promise<VerifiedBusiness[]> {
  const types = splitTerms(queryInput, 5);
  const locations = splitTerms(locationInput, 5);

  // Cap combinations to keep latency reasonable (max 10 searches)
  const combos: Array<{ q: string; loc: string }> = [];
  for (const loc of locations) {
    for (const q of types) {
      combos.push({ q, loc });
      if (combos.length >= 10) break;
    }
    if (combos.length >= 10) break;
  }

  const perSearch = Math.max(2, Math.ceil(count / combos.length) + 1);
  const settled = await Promise.allSettled(
    combos.map(c => {
      // Hard guarantee: each Places query ("<type> in <location>") stays under the 300-char cap
      const joined = `${c.q} in ${c.loc}`;
      const q = joined.length > MAX_QUERY_CHARS ? c.q.slice(0, MAX_QUERY_CHARS - c.loc.length - 4) : c.q;
      return searchVerifiedBusinesses(q, c.loc, perSearch);
    })
  );
  const resultLists = settled
    .filter((s): s is PromiseFulfilledResult<VerifiedBusiness[]> => s.status === "fulfilled")
    .map(s => s.value);

  if (resultLists.length === 0) {
    const firstError = settled.find(s => s.status === "rejected") as PromiseRejectedResult | undefined;
    throw new Error(firstError?.reason instanceof Error ? firstError.reason.message : "Places search failed");
  }

  // Round-robin merge with placeId dedupe
  const seen = new Set<string>();
  const merged: VerifiedBusiness[] = [];
  let added = true;
  for (let i = 0; added && merged.length < count; i++) {
    added = false;
    for (const list of resultLists) {
      if (merged.length >= count) break;
      const item = list[i];
      if (item && !seen.has(item.placeId)) {
        seen.add(item.placeId);
        merged.push(item);
        added = true;
      } else if (item) {
        added = true;
      }
    }
  }
  return merged;
}
