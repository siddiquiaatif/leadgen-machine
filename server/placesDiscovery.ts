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
