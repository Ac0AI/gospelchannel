// Detectors for listings that show another church's address. A directory
// import can give a listing the website of a same-named church elsewhere, and
// everything enriched from that site then describes the wrong church. Each
// detector only flags a listing for review; nothing here changes data.
import { hasListingAddressConflict } from "../../src/lib/listing-address-guard";

export type AuditRow = {
  slug: string;
  name: string;
  location: string | null;
  addr: string | null;
  lat: number | null;
  lng: number | null;
  pslug: string | null;
};

export type AuditFinding = { slug: string; name: string; location: string | null; addr: string | null; reasons: string[] };

export function normPlace(value: string | null | undefined): string {
  return String(value || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\bst\.?\b/g, "saint").replace(/\bmt\.?\b/g, "mount").replace(/\bft\.?\b/g, "fort")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

const STATE = String.raw`(?:[A-Za-z]{2}|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia)`;
const CITY_PATTERNS = [
  new RegExp(String.raw`,\s*([^,]+?),\s*${STATE}\.?,?\s+\d{5}(?:-\d{4})?\b`, "i"), // "…, Summerville, SC 29483"
  new RegExp(String.raw`(?:^|,)\s*([^,\d][^,]*?),\s*${STATE},\s*(?:null|\d{5})`, "i"), // "Grand Prairie, Texas, 75052"
  /,\s*([^,]+?),\s*[A-Z]{2}\s*(?:,|$)/,                                            // "…, Summerville, SC"
  /,\s*\d{5}\s+([^,\d][^,]*)$/,                                                    // "…, 01844 Methuen"
  /,\s*([^,\d][^,]*?),\s*\d{5}\s*$/,                                               // "…, Banning, 92220"
];
const STATE_NAME = new RegExp(String.raw`^${STATE}$`, "i");

/** City named in a street address, or undefined for a bare street line. */
export function addressCity(address: string | null | undefined): string | undefined {
  const a = String(address || "").trim();
  for (const pattern of CITY_PATTERNS) {
    const m = pattern.exec(a);
    // A state in the city slot ("…, Texas, 75052") is no city.
    if (m && !STATE_NAME.test(m[1].trim())) return m[1].trim();
  }
  return undefined;
}

/** The address names a city that is neither the listing's city nor part of it. */
export function hasCityMismatch(listingCity: string | null, address: string | null): string | undefined {
  const city = addressCity(address);
  const a = normPlace(city);
  const b = normPlace(listingCity);
  if (!a || !b || a === b || a.includes(b) || b.includes(a)) return undefined;
  return city;
}

export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p = Math.PI / 180;
  const h = 0.5 - Math.cos((lat2 - lat1) * p) / 2 + Math.cos(lat1 * p) * Math.cos(lat2 * p) * (1 - Math.cos((lng2 - lng1) * p)) / 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const median = (values: number[]) => {
  const s = [...values].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Run every detector over the listings and return one finding per flagged listing. */
export function auditListings(rows: AuditRow[]): AuditFinding[] {
  const findings = new Map<string, AuditFinding>();
  const flag = (r: AuditRow, reason: string) => {
    const f = findings.get(r.slug) ?? { slug: r.slug, name: r.name, location: r.location, addr: r.addr, reasons: [] };
    if (!f.reasons.includes(reason)) f.reasons.push(reason);
    findings.set(r.slug, f);
  };

  // 1. Address or map point in another state than the listing (already hidden on the site).
  for (const r of rows) {
    const sources = r.pslug ? { psalmlog: { slug: r.pslug } } : null;
    if (hasListingAddressConflict(r.slug, sources, r.addr, r.lat, r.lng)) flag(r, "annan delstat (dold på sajten)");
  }

  // 2. The address names another city.
  for (const r of rows) {
    const other = hasCityMismatch(r.location, r.addr);
    if (other) flag(r, `adressen ligger i ${other}`);
  }

  // 3. The map point lies far from other churches in the same city (tight clusters only,
  //    so same-named cities in different states never form one cluster).
  const peers = new Map<string, Array<[number, number]>>();
  for (const r of rows) {
    if (r.lat == null || r.lng == null) continue;
    const loc = normPlace(r.location);
    if (loc && normPlace(addressCity(r.addr)) === loc) {
      if (!peers.has(loc)) peers.set(loc, []);
      peers.get(loc)!.push([r.lat, r.lng]);
    }
  }
  for (const r of rows) {
    if (r.lat == null || r.lng == null) continue;
    const pts = peers.get(normPlace(r.location));
    if (!pts || pts.length < 3) continue;
    const mLat = median(pts.map((p) => p[0]));
    const mLng = median(pts.map((p) => p[1]));
    const spread = median(pts.map((p) => distanceKm(mLat, mLng, p[0], p[1])));
    const d = distanceKm(mLat, mLng, r.lat, r.lng);
    if (spread < 25 && d > 60 && d < 4000) flag(r, `kartpunkten ligger ${Math.round(d)} km från ${r.location}`);
  }

  // 4. The exact same street address on listings in different cities.
  const byAddress = new Map<string, AuditRow[]>();
  for (const r of rows) {
    const key = normPlace(r.addr);
    if (key.length <= 8) continue;
    if (!byAddress.has(key)) byAddress.set(key, []);
    byAddress.get(key)!.push(r);
  }
  for (const [key, group] of byAddress) {
    if (group.length < 2 || new Set(group.map((g) => normPlace(g.location))).size < 2) continue;
    for (const r of group) {
      const loc = normPlace(r.location);
      if (loc && !key.includes(loc)) flag(r, `samma adress som ${group.length - 1} kyrka/kyrkor i andra städer`);
    }
  }

  return [...findings.values()];
}
