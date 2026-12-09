/**
 * UK location search.
 *
 * Popular places use postcodes checked against postcodes.io on 7 November 2026.
 * Coordinates are read from that service at request time. They are not typed in by hand.
 * Street, hotel and station text comes from the public Photon API (OpenStreetMap).
 * Photon permits project use within a fair request limit. Google Places is not called.
 * OpenStreetMap does not contain every UK house. A street or postcode can be chosen,
 * and the house number or house name is typed by the user. Nothing here invents one.
 */

export type LocationSuggestion = {
  id: string;
  label: string;
  kind: "place" | "postcode" | "terminal";
  placeId: string;
  postcode: string;
  latitude: number | null;
  longitude: number | null;
  needsProperty: boolean;
};

export type CuratedPlace = {
  id: string;
  label: string;
  postcode: string;
  kind: "place" | "terminal";
  group: string;
};

/** Postcodes confirmed with postcodes.io. London Oxford Airport is Kidlington, not Heathrow. */
export const CURATED_PLACES: CuratedPlace[] = [
  { id: "heathrow-t2", label: "Heathrow Terminal 2", postcode: "TW6 1EW", kind: "terminal", group: "Heathrow Airport" },
  { id: "heathrow-t3", label: "Heathrow Terminal 3", postcode: "TW6 1QG", kind: "terminal", group: "Heathrow Airport" },
  { id: "heathrow-t4", label: "Heathrow Terminal 4", postcode: "TW6 3XA", kind: "terminal", group: "Heathrow Airport" },
  { id: "heathrow-t5", label: "Heathrow Terminal 5", postcode: "TW6 2GA", kind: "terminal", group: "Heathrow Airport" },
  { id: "gatwick-north", label: "Gatwick North Terminal", postcode: "RH6 0PJ", kind: "terminal", group: "Gatwick Airport" },
  { id: "gatwick-south", label: "Gatwick South Terminal", postcode: "RH6 0NP", kind: "terminal", group: "Gatwick Airport" },
  { id: "stansted", label: "London Stansted Airport", postcode: "CM24 1QW", kind: "place", group: "Airports" },
  { id: "luton", label: "London Luton Airport", postcode: "LU2 9LY", kind: "place", group: "Airports" },
  { id: "birmingham", label: "Birmingham Airport", postcode: "B26 3QJ", kind: "place", group: "Airports" },
  { id: "bristol", label: "Bristol Airport", postcode: "BS48 3DY", kind: "place", group: "Airports" },
  { id: "london-city", label: "London City Airport", postcode: "E16 2PX", kind: "place", group: "Airports" },
  { id: "london-oxford", label: "London Oxford Airport, Kidlington", postcode: "OX5 1RA", kind: "place", group: "Airports" },
  { id: "oxford-station", label: "Oxford Railway Station", postcode: "OX1 1HS", kind: "place", group: "Stations" },
  { id: "estelle-manor", label: "Estelle Manor, Eynsham Park, North Leigh, Witney", postcode: "OX29 6PN", kind: "place", group: "Venues" },
  { id: "twickenham", label: "Allianz Stadium, Twickenham", postcode: "TW2 7BA", kind: "place", group: "Venues" },
  { id: "silverstone", label: "Silverstone Circuit", postcode: "NN12 8TN", kind: "place", group: "Venues" },
  { id: "randolph-hotel", label: "The Randolph Hotel, Beaumont Street, Oxford", postcode: "OX1 2LN", kind: "place", group: "Oxford" },
  { id: "old-parsonage-hotel", label: "Old Parsonage Hotel, Banbury Road, Oxford", postcode: "OX2 6NN", kind: "place", group: "Oxford" },
  { id: "gloucester-green", label: "Gloucester Green Coach Station, Oxford", postcode: "OX1 2BU", kind: "place", group: "Oxford" },
  { id: "westgate-oxford", label: "Westgate Oxford", postcode: "OX1 1TR", kind: "place", group: "Oxford" },
  { id: "burford", label: "Burford", postcode: "OX18 4QF", kind: "place", group: "Cotswolds" },
  { id: "bibury", label: "Bibury", postcode: "GL7 5NR", kind: "place", group: "Cotswolds" },
  { id: "bourton-on-the-water", label: "Bourton on the Water", postcode: "GL54 2AP", kind: "place", group: "Cotswolds" },
  { id: "upper-slaughter", label: "Upper Slaughter", postcode: "GL54 2JF", kind: "place", group: "Cotswolds" },
  { id: "lower-slaughter", label: "Lower Slaughter", postcode: "GL54 2HS", kind: "place", group: "Cotswolds" },
  { id: "stow-on-the-wold", label: "Stow on the Wold", postcode: "GL54 1AF", kind: "place", group: "Cotswolds" },
  { id: "broadway", label: "Broadway", postcode: "WR12 7AA", kind: "place", group: "Cotswolds" },
  { id: "chipping-norton", label: "Chipping Norton", postcode: "OX7 5DD", kind: "place", group: "Cotswolds" },
  { id: "moreton-in-marsh", label: "Moreton in Marsh", postcode: "GL56 0AF", kind: "place", group: "Cotswolds" },
  { id: "cirencester", label: "Cirencester", postcode: "GL7 2AE", kind: "place", group: "Cotswolds" },
  { id: "tetbury", label: "Tetbury", postcode: "GL8 8AA", kind: "place", group: "Cotswolds" }
];

const POPULAR_IDS = ["heathrow-t2", "heathrow-t3", "heathrow-t4", "heathrow-t5", "gatwick-south", "gatwick-north", "oxford-station", "london-oxford"];

const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;

export function normalisePostcode(value: string): string {
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (compact.length < 5) return value.toUpperCase().trim();
  return `${compact.slice(0, -3)} ${compact.slice(-3)}`;
}

export function isUkPostcode(value: string): boolean {
  return POSTCODE.test(value.trim());
}

export function curatedMatches(query: string): CuratedPlace[] {
  const q = query.trim().toLowerCase();
  if (!q) return CURATED_PLACES.filter((place) => POPULAR_IDS.includes(place.id));
  return CURATED_PLACES.filter((place) => {
    const haystack = `${place.label} ${place.group} ${place.postcode}`.toLowerCase();
    if (q === "heathrow" || q === "lhr") return place.group === "Heathrow Airport";
    if (q === "gatwick" || q === "lgw") return place.group === "Gatwick Airport";
    if (haystack.includes(q)) return true;
    const words = q.split(/\s+/).filter((word) => word.length >= 3 && word !== "the" && word !== "and");
    return words.length > 0 && words.every((word) => haystack.includes(word));
  }).slice(0, 8);
}

export function toSuggestion(
  place: CuratedPlace,
  point: { latitude: number; longitude: number } | null
): LocationSuggestion {
  return {
    id: place.id,
    label: `${place.label}, ${place.postcode}`,
    kind: place.kind,
    placeId: "",
    postcode: place.postcode,
    latitude: point ? point.latitude : null,
    longitude: point ? point.longitude : null,
    needsProperty: false,
  };
}

type PostcodeResult = { latitude: number; longitude: number; postcode: string } | null;

export async function lookupPostcode(
  postcode: string,
  fetchImpl: typeof fetch = fetch
): Promise<PostcodeResult> {
  const code = normalisePostcode(postcode);
  if (!isUkPostcode(code)) return null;
  const response = await fetchImpl(`https://api.postcodes.io/postcodes/${encodeURIComponent(code)}`);
  if (!response.ok) return null;
  const body = (await response.json()) as { result?: { latitude?: number; longitude?: number; postcode?: string } };
  const latitude = Number(body.result?.latitude);
  const longitude = Number(body.result?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude, postcode: body.result?.postcode || code };
}

export function postcodeSuggestion(found: { latitude: number; longitude: number; postcode: string }): LocationSuggestion {
  return {
    id: `postcode-${found.postcode.replace(/\s/g, "")}`,
    label: found.postcode,
    kind: "postcode",
    placeId: "",
    postcode: found.postcode,
    latitude: found.latitude,
    longitude: found.longitude,
    needsProperty: true,
  };
}

type GooglePrediction = { placeId?: string; text?: { text?: string } };

export async function googlePredictions(
  query: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<LocationSuggestion[]> {
  if (!apiKey || query.trim().length < 3) return [];
  const response = await fetchImpl("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
    },
    body: JSON.stringify({
      input: query.trim(),
      includedRegionCodes: ["gb"],
      languageCode: "en",
    }),
  });
  if (!response.ok) return [];
  const body = (await response.json()) as { suggestions?: Array<{ placePrediction?: GooglePrediction }> };
  return (body.suggestions || [])
    .map((row) => row.placePrediction)
    .filter((row): row is GooglePrediction => Boolean(row?.text?.text))
    .slice(0, 6)
    .map((row) => ({
      id: `google-${row.placeId || row.text?.text}`,
      label: String(row.text?.text || ""),
      kind: "place" as const,
      placeId: String(row.placeId || ""),
      postcode: "",
      latitude: null,
      longitude: null,
      needsProperty: false,
    }));
}

export async function googlePlaceDetails(
  placeId: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<LocationSuggestion | null> {
  if (!apiKey || !placeId || placeId.includes("/")) return null;
  const response = await fetchImpl(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
    headers: {
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "id,formattedAddress,location,addressComponents",
    },
  });
  if (!response.ok) return null;
  const body = (await response.json()) as {
    id?: string;
    formattedAddress?: string;
    location?: { latitude?: number; longitude?: number };
    addressComponents?: Array<{ longText?: string; types?: string[] }>;
  };
  const latitude = Number(body.location?.latitude);
  const longitude = Number(body.location?.longitude);
  const postcode = (body.addressComponents || []).find((part) => (part.types || []).includes("postal_code"))?.longText || "";
  const premise = (body.addressComponents || []).some((part) =>
    (part.types || []).some((type) => ["street_number", "premise", "subpremise"].includes(type))
  );
  return {
    id: `google-${body.id || placeId}`,
    label: body.formattedAddress || "",
    kind: "place",
    placeId: body.id || placeId,
    postcode,
    latitude: Number.isFinite(latitude) ? latitude : null,
    longitude: Number.isFinite(longitude) ? longitude : null,
    needsProperty: Boolean(postcode) && !premise,
  };
}

const PHOTON_URL = "https://photon.komoot.io/api/";
const OSM_ATTRIBUTION = "© OpenStreetMap contributors";
const photonCache = new Map<string, { at: number; rows: LocationSuggestion[] }>();
const PHOTON_CACHE_MS = 6 * 60 * 60 * 1000;

type PhotonProps = {
  name?: string;
  housenumber?: string;
  street?: string;
  postcode?: string;
  city?: string;
  county?: string;
  countrycode?: string;
};

/** Build a label from fields Photon actually returned. The typed query is not copied onto the result. */
export function photonFeatureToSuggestion(feature: {
  geometry?: { coordinates?: number[] };
  properties?: PhotonProps;
}, index: number): LocationSuggestion | null {
  const props = feature.properties || {};
  const country = String(props.countrycode || "").toUpperCase();
  if (country && country !== "GB") return null;
  const house = String(props.housenumber || "").trim();
  const street = String(props.street || "").trim();
  const name = String(props.name || "").trim();
  const city = String(props.city || props.county || "").trim();
  const postcode = String(props.postcode || "").trim().toUpperCase();
  const parts: string[] = [];
  if (name && name.toLowerCase() !== street.toLowerCase()) parts.push(name);
  if (house && street) parts.push(`${house} ${street}`);
  else if (street) parts.push(street);
  if (city) parts.push(city);
  if (postcode) parts.push(postcode);
  const label = parts.join(", ");
  if (!label) return null;
  const coords = feature.geometry?.coordinates || [];
  const longitude = Number(coords[0]);
  const latitude = Number(coords[1]);
  const namedPlace = Boolean(name);
  return {
    id: `photon-${index}-${label}`,
    label,
    kind: "place",
    placeId: "",
    postcode,
    latitude: Number.isFinite(latitude) ? latitude : null,
    longitude: Number.isFinite(longitude) ? longitude : null,
    needsProperty: !house && !namedPlace,
  };
}

async function photonSuggestions(query: string, fetchImpl: typeof fetch): Promise<LocationSuggestion[]> {
  const key = query.trim().toLowerCase();
  const cached = photonCache.get(key);
  if (cached && Date.now() - cached.at < PHOTON_CACHE_MS) return cached.rows;
  const url = `${PHOTON_URL}?q=${encodeURIComponent(query.trim())}&limit=5&lang=en&lat=51.752&lon=-1.258`;
  const response = await fetchImpl(url);
  if (!response.ok) return [];
  const body = (await response.json()) as { features?: Array<{ geometry?: { coordinates?: number[] }; properties?: PhotonProps }> };
  const rows = (body.features || [])
    .map((feature, index) => photonFeatureToSuggestion(feature, index))
    .filter((row): row is LocationSuggestion => Boolean(row))
    .slice(0, 5);
  if (photonCache.size > 200) photonCache.clear();
  photonCache.set(key, { at: Date.now(), rows });
  return rows;
}

async function partialPostcodes(query: string, fetchImpl: typeof fetch): Promise<LocationSuggestion[]> {
  const compact = query.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z]{1,2}\d/.test(compact) || isUkPostcode(query)) return [];
  const response = await fetchImpl(`https://api.postcodes.io/postcodes/${encodeURIComponent(compact)}/autocomplete?limit=5`);
  if (!response.ok) return [];
  const body = (await response.json()) as { result?: string[] | null };
  return (body.result || []).slice(0, 5).map((postcode) => ({
    id: `postcode-${postcode.replace(/\s/g, "")}`,
    label: postcode,
    kind: "postcode" as const,
    placeId: "",
    postcode,
    latitude: null,
    longitude: null,
    needsProperty: true,
  }));
}

export async function searchLocationSuggestions(input: {
  query: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ provider: "photon" | "curated"; attribution: string; suggestions: LocationSuggestion[] }> {
  const fetchImpl = input.fetchImpl || fetch;
  const query = input.query.trim();
  const curated = curatedMatches(query.length < 3 ? "" : query);
  const points = query.length < 3
    ? curated.map(() => null)
    : await Promise.all(
      curated.map(async (place) => {
        try {
          return await lookupPostcode(place.postcode, fetchImpl);
        } catch {
          return null;
        }
      })
    );
  const curatedSuggestions = curated.map((place, index) => toSuggestion(place, points[index]));
  const external: LocationSuggestion[] = [];
  if (query.length >= 3) {
    if (isUkPostcode(query)) {
      try {
        const found = await lookupPostcode(query, fetchImpl);
        if (found) external.push(postcodeSuggestion(found));
      } catch {
        /* manual entry remains available */
      }
    } else {
      try {
        external.push(...await partialPostcodes(query, fetchImpl));
      } catch {
        /* manual entry remains available */
      }
    }
    try {
      external.push(...await photonSuggestions(query, fetchImpl));
    } catch {
      /* curated and postcode results still stand */
    }
  }
  const seen = new Set<string>();
  const suggestions = [...curatedSuggestions, ...external].filter((row) => {
    const key = row.label.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
  return {
    provider: external.some((row) => row.id.startsWith("photon-")) ? "photon" : "curated",
    attribution: OSM_ATTRIBUTION,
    suggestions,
  };
}
