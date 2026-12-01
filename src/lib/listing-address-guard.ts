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

/** State the listing was imported under, from the Psalmlog slug (`…-tx-bn4xzb`). */
export function listingStateFromSources(sources: unknown): string | undefined {
  if (!sources || typeof sources !== "object" || Array.isArray(sources)) return undefined;
  const psalmlog = (sources as Record<string, unknown>).psalmlog;
  const slug = psalmlog && typeof psalmlog === "object" ? (psalmlog as Record<string, unknown>).slug : undefined;
  if (typeof slug !== "string") return undefined;
  const code = /-([a-z]{2})-[a-z0-9]{6}$/.exec(slug)?.[1]?.toUpperCase();
  return code && STATE_CODES.has(code) ? code : undefined;
}

/** US state in a street address: "…, Summerville, SC 29483" or "…, Texas 76401". */
export function usStateFromAddress(address: string | null | undefined): string | undefined {
  if (!address) return undefined;
  const codes = [...address.matchAll(/[, ]\s*([A-Z]{2})\.?,?\s+\d{5}(?:-\d{4})?\b/g)].map((m) => m[1]);
  const last = codes.at(-1);
  if (last && STATE_CODES.has(last)) return last;
  const lower = address.toLowerCase();
  for (const [name, code] of Object.entries(STATE_NAMES)) {
    if (new RegExp(`,\\s*${name}\\s*,?\\s+\\d{5}`).test(lower)) return code;
  }
  return undefined;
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

/** True only when both states are known and they differ. */
export function hasListingAddressConflict(sources: unknown, address: string | null | undefined): boolean {
  const listing = listingStateFromSources(sources);
  const inAddress = usStateFromAddress(address);
  return Boolean(listing && inAddress && listing !== inAddress);
}
