// A directory import can hand a listing the website of a same-named church in
// another state (a New York listing got the site of a South Carolina church
// whose initials matched). Everything enriched from that site then describes
// the wrong church. This guard compares the state the listing
// was imported under with the state in its street address; when they differ
// the page shows none of the website-derived facts.

const STATE_NAMES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS",
  kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA",
  michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT",
  nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM",
  "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK",
  oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};
const STATE_CODES = new Set(Object.values(STATE_NAMES));

/**
 * State the listing was imported under, from the Psalmlog slug
 * (`stamford-baptist-church-stamford-ny-7oixrg`). Some Psalmlog slugs carry no
 * state at all, and their last words then look like one ("church-in-austin"
 * reads as IN + "austin", "iglesia-la-mision" as LA). So the part before the
 * state must end with the same word as our own church slug (the city).
 */
export function listingStateFromSources(sources: unknown, churchSlug: string | null | undefined): string | undefined {
  if (!churchSlug || !sources || typeof sources !== "object" || Array.isArray(sources)) return undefined;
  const psalmlog = (sources as Record<string, unknown>).psalmlog;
  const slug = psalmlog && typeof psalmlog === "object" ? (psalmlog as Record<string, unknown>).slug : undefined;
  if (typeof slug !== "string") return undefined;
  const m = /^(.*)-([a-z]{2})-[a-z0-9]{6}$/.exec(slug);
  if (!m) return undefined;
  if (m[1].split("-").at(-1) !== churchSlug.split("-").at(-1)) return undefined;
  const code = m[2].toUpperCase();
  return STATE_CODES.has(code) ? code : undefined;
}

// First three ZIP digits -> state, for addresses written "…, 01844 Methuen"
// with no state at all. Ranges from the USPS sectional center facilities.
const ZIP3_RANGES: Array<[number, number, string]> = [
  [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"], [39, 49, "ME"], [50, 59, "VT"], [60, 69, "CT"],
  [70, 89, "NJ"], [100, 149, "NY"], [5, 5, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 200, "DC"],
  [201, 201, "VA"], [202, 205, "DC"], [206, 219, "MD"], [220, 246, "VA"], [247, 268, "WV"],
  [270, 289, "NC"], [290, 299, "SC"], [300, 319, "GA"], [398, 399, "GA"], [320, 339, "FL"],
  [341, 349, "FL"], [350, 369, "AL"], [370, 385, "TN"], [386, 397, "MS"], [400, 427, "KY"],
  [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"], [500, 528, "IA"], [530, 549, "WI"],
  [550, 567, "MN"], [570, 577, "SD"], [580, 588, "ND"], [590, 599, "MT"], [600, 629, "IL"],
  [630, 658, "MO"], [660, 679, "KS"], [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"],
  [730, 732, "OK"], [734, 749, "OK"], [733, 733, "TX"], [750, 799, "TX"], [885, 885, "TX"],
  [800, 816, "CO"], [820, 831, "WY"], [832, 838, "ID"], [840, 847, "UT"], [850, 865, "AZ"],
  [870, 884, "NM"], [889, 898, "NV"], [900, 961, "CA"], [967, 968, "HI"], [970, 979, "OR"],
  [980, 994, "WA"], [995, 999, "AK"],
];
function stateFromZip(zip: string): string | undefined {
  const z3 = Number(zip.slice(0, 3));
  return ZIP3_RANGES.find(([lo, hi]) => z3 >= lo && z3 <= hi)?.[2];
}

/** US state in a street address: "…, Summerville, SC 29483", "…, Texas 76401" or "…, 01844 Methuen". */
export function usStateFromAddress(address: string | null | undefined): string | undefined {
  if (!address) return undefined;
  const codes = [...address.matchAll(/[, ]\s*([A-Z]{2})\.?,?\s+\d{5}(?:-\d{4})?\b/g)].map((m) => m[1]);
  const last = codes.at(-1);
  if (last && STATE_CODES.has(last)) return last;
  const lower = address.toLowerCase();
  for (const [name, code] of Object.entries(STATE_NAMES)) {
    if (new RegExp(`,\\s*${name}\\s*,?\\s+\\d{5}`).test(lower)) return code;
  }
  // A ZIP after a comma (never the house number at the start): "…, 01844 Methuen" or "…, Banning, 92220".
  const zip = /,\s*(\d{5})(?:-\d{4})?(?:\s+[A-Za-z]|\s*(?:,|$))/.exec(address)?.[1];
  return zip ? stateFromZip(zip) : undefined;
}

type WebsiteDerivedChurchFields = {
  description: string;
  logo: string;
  website: string;
  email?: string;
  instagramUrl?: string;
  facebookUrl?: string;
  youtubeUrl?: string;
  youtubeChannelId?: string;
  youtubeVideos?: unknown[];
  headerImage?: string;
  headerImageAttribution?: string;
  musicStyle?: string[];
};

/** The listing without anything that came from the other church's website. */
export function withoutWebsiteDerivedFields<T extends WebsiteDerivedChurchFields>(church: T): T {
  return {
    ...church,
    description: "",
    logo: "",
    website: "",
    email: undefined,
    instagramUrl: undefined,
    facebookUrl: undefined,
    youtubeUrl: undefined,
    youtubeChannelId: undefined,
    youtubeVideos: undefined,
    headerImage: undefined,
    headerImageAttribution: undefined,
    musicStyle: undefined,
  };
}

// Rough state bounding boxes [minLat, maxLat, minLng, maxLng]. Used only to say
// a map position is clearly outside the listing's state, so a 0.15° margin.
const STATE_BOXES: Record<string, [number, number, number, number]> = {
  AL: [30.1, 35.1, -88.5, -84.9], AK: [51, 71.5, -180, -129], AZ: [31.3, 37.1, -114.9, -109], AR: [33, 36.5, -94.7, -89.6],
  CA: [32.5, 42.1, -124.5, -114.1], CO: [36.9, 41.1, -109.1, -102], CT: [40.9, 42.1, -73.8, -71.7], DE: [38.4, 39.9, -75.8, -75],
  DC: [38.79, 39, -77.12, -76.9], FL: [24.4, 31, -87.7, -79.9], GA: [30.3, 35, -85.7, -80.8], HI: [18.9, 22.3, -160.3, -154.8],
  ID: [41.9, 49.1, -117.3, -111], IL: [36.9, 42.6, -91.6, -87], IN: [37.7, 41.8, -88.1, -84.7], IA: [40.3, 43.6, -96.7, -90.1],
  KS: [36.9, 40.1, -102.1, -94.5], KY: [36.4, 39.2, -89.6, -81.9], LA: [28.9, 33.1, -94.1, -88.8], ME: [42.9, 47.5, -71.1, -66.9],
  MD: [37.9, 39.8, -79.5, -75], MA: [41.2, 42.9, -73.6, -69.9], MI: [41.6, 48.4, -90.5, -82.1], MN: [43.4, 49.4, -97.3, -89.4],
  MS: [30.1, 35, -91.7, -88], MO: [35.9, 40.7, -95.8, -89.1], MT: [44.3, 49.1, -116.1, -104], NE: [39.9, 43.1, -104.1, -95.3],
  NV: [35, 42.1, -120.1, -114], NH: [42.6, 45.4, -72.6, -70.6], NJ: [38.9, 41.4, -75.6, -73.8], NM: [31.3, 37.1, -109.1, -103],
  NY: [40.4, 45.1, -79.8, -71.8], NC: [33.8, 36.6, -84.4, -75.4], ND: [45.9, 49.1, -104.1, -96.5], OH: [38.4, 42, -84.9, -80.5],
  OK: [33.6, 37.1, -103.1, -94.4], OR: [41.9, 46.3, -124.7, -116.4], PA: [39.7, 42.3, -80.6, -74.7], RI: [41.1, 42.1, -71.9, -71.1],
  SC: [32, 35.3, -83.4, -78.5], SD: [42.4, 45.95, -104.1, -96.4], TN: [34.9, 36.7, -90.4, -81.6], TX: [25.8, 36.6, -106.7, -93.5],
  UT: [36.9, 42.1, -114.1, -109], VT: [42.7, 45.1, -73.5, -71.4], VA: [36.5, 39.5, -83.7, -75.2], WA: [45.5, 49.1, -124.9, -116.9],
  WV: [37.2, 40.7, -82.7, -77.7], WI: [42.4, 47.4, -92.9, -86.2], WY: [40.9, 45.1, -111.1, -104],
};
function outsideState(state: string, lat: number, lng: number): boolean {
  const box = STATE_BOXES[state];
  if (!box) return false;
  const m = 0.15;
  return lat < box[0] - m || lat > box[1] + m || lng < box[2] - m || lng > box[3] + m;
}

/**
 * True only when the listing's state is known and either the address names
 * another state, or the map position lies clearly outside the listing's state
 * (covers bare street addresses like "201 Oak Ave" that name no state).
 */
export function hasListingAddressConflict(
  churchSlug: string | null | undefined,
  sources: unknown,
  address: string | null | undefined,
  latitude?: number | null,
  longitude?: number | null,
): boolean {
  const listing = listingStateFromSources(sources, churchSlug);
  if (!listing) return false;
  const inAddress = usStateFromAddress(address);
  if (inAddress && inAddress !== listing) return true;
  const lat = Number(latitude);
  const lng = Number(longitude);
  return latitude != null && longitude != null && Number.isFinite(lat) && Number.isFinite(lng) && outsideState(listing, lat, lng);
}
