import type { ServiceTime } from "@/types/gospel";
import { isIndexableOfficialReview, type OfficialChurchReview } from "@/lib/official-church-review";

export type PromotionTier = "promotable" | "catalog_only";

type DisplayAssessmentInput = {
  description?: string;
  enrichmentSummary?: string;
  country?: string;
  location?: string;
  serviceTimeLabel?: string;
  websiteUrl?: string;
  contactEmail?: string;
  spotifyUrl?: string;
  playlistCount?: number;
  videoCount?: number;
  thumbnailUrl?: string;
  logoUrl?: string;
  headerImage?: string;
  /**
   * Active prayer wall on this church (>=1 prayer in DB). The 4th content
   * signal alongside hasMusic / hasLongText / hasVisualAsset — added 2026-05-20
   * (orphan-pages plan, deploy 1). Score weight +25 matches hasMusic, so a
   * church whose ONLY differentiator is an active prayer wall lands exactly
   * at the indexability threshold (45) when its metadata is otherwise valid
   * (displayReady = +20). Source: getChurchSlugsWithPrayers (prayer.ts).
   * Lack of prayers is NOT a quality flag — only presence boosts.
   */
  hasPrayers?: boolean;
};

const PLACEHOLDER_PATTERN = /^(?:null|undefined|n\/a|na|none|unknown|tbd)$/i;
const SUSPICIOUS_TEXT_PATTERN = /\b(?:null|undefined)\b/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+[\d\s().-]{7,}$/;
const PLAYABLE_SPOTIFY_PATH = /^\/(?:playlist|album|artist|track|show|episode)\//i;
const NON_OFFICIAL_WEBSITE_HOST_PATTERNS = [
  "facebook.com",
  "instagram.com",
  "youtube.com",
  "youtu.be",
  "spotify.com",
  "soundcloud.com",
  "linktr.ee",
  "tiktok.com",
  "x.com",
  "twitter.com",
  "eniro.se",
  "hitta.se",
  "findachurch.co.uk",
  "yelp.com",
  "tripadvisor.com",
];
const GENERATED_CHURCH_DESCRIPTION_PATTERNS = [
  /^discover worship music and playlists from .+/i,
  /^listen to (?:worship )?music and playlists from .+/i,
];

export function normalizeDisplayText(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  if (PLACEHOLDER_PATTERN.test(normalized)) return undefined;
  if (SUSPICIOUS_TEXT_PATTERN.test(normalized)) return undefined;
  return normalized;
}

export function isGeneratedChurchDescription(value: string | null | undefined): boolean {
  const normalized = normalizeDisplayText(value);
  if (!normalized) return false;
  return GENERATED_CHURCH_DESCRIPTION_PATTERNS.some((pattern) => pattern.test(normalized))
    || normalized.includes("Listen to their curated worship playlists on GospelChannel.");
}

export function joinDisplayParts(
  values: Array<string | null | undefined>,
  separator = " · ",
): string | undefined {
  const parts = values
    .map((value) => normalizeDisplayText(value))
    .filter((value): value is string => Boolean(value));
  if (parts.length === 0) return undefined;
  return parts.join(separator);
}

export function isValidPublicUrl(value: string | null | undefined): value is string {
  return Boolean(normalizePublicUrl(value));
}

export function normalizePublicUrl(value: string | null | undefined): string | undefined {
  const normalized = normalizeDisplayText(value);
  if (!normalized) return undefined;
  const decoded = normalized
    .replace(/&amp;/gi, "&")
    .replace(/&#0*38;/gi, "&")
    .replace(/&#x0*26;/gi, "&");
  try {
    const parsed = new URL(decoded);
    if ((parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname) {
      return decoded;
    }
  } catch {
    // Invalid URLs are omitted from public links and structured data.
  }
  return undefined;
}

function isBlockedOfficialWebsiteHost(hostname: string): boolean {
  const host = hostname.replace(/^www\./i, "").toLowerCase();
  return NON_OFFICIAL_WEBSITE_HOST_PATTERNS.some((pattern) => host === pattern || host.endsWith(`.${pattern}`));
}

export function isValidOfficialWebsiteUrl(value: string | null | undefined): value is string {
  const normalized = normalizePublicUrl(value);
  if (!normalized) return false;
  return !isBlockedOfficialWebsiteHost(new URL(normalized).hostname);
}

export function isPlayableSpotifyUrl(value: string | null | undefined): value is string {
  const normalized = normalizePublicUrl(value);
  if (!normalized) return false;
  const parsed = new URL(normalized);
  if (!/(\.|^)spotify\.com$/i.test(parsed.hostname)) return false;
  if (parsed.pathname.startsWith("/search")) return false;
  return PLAYABLE_SPOTIFY_PATH.test(parsed.pathname);
}

export function isCorruptEmail(value: string | null | undefined): boolean {
  const normalized = normalizeDisplayText(value);
  if (!normalized) return false;
  if (/^[a-f0-9]{8,}[.@-]/i.test(normalized)) return true;
  if (normalized.includes("noreply") || normalized.includes("no-reply")) return true;
  return false;
}

export function isValidPublicEmail(value: string | null | undefined): value is string {
  const normalized = normalizeDisplayText(value);
  if (!normalized) return false;
  if (isCorruptEmail(normalized)) return false;
  return EMAIL_PATTERN.test(normalized);
}

export function isValidPublicPhone(value: string | null | undefined): value is string {
  const normalized = normalizeDisplayText(value);
  if (!normalized) return false;
  if (!PHONE_PATTERN.test(normalized)) return false;
  const digits = normalized.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

export function getPublicHostLabel(value: string | null | undefined): string | undefined {
  const normalized = normalizePublicUrl(value);
  if (!normalized) return undefined;
  return new URL(normalized).hostname.replace(/^www\./i, "");
}

export function isValidMediaAsset(value: string | null | undefined): boolean {
  const normalized = normalizeDisplayText(value);
  if (!normalized) return false;
  if (normalized.startsWith("/")) return true;
  return isValidPublicUrl(normalized);
}

function normalizeDay(day: string | null | undefined): string | undefined {
  const normalized = normalizeDisplayText(day);
  if (!normalized) return undefined;

  const lower = normalized.toLowerCase();
  if (lower.endsWith("s") && lower.length > 3) {
    return normalized.slice(0, -1);
  }

  return normalized;
}

function normalizeTime(time: string | null | undefined): string | undefined {
  const normalized = normalizeDisplayText(time);
  if (!normalized) return undefined;
  if (!/\d/.test(normalized)) return undefined;
  return normalized;
}

export function sanitizeServiceTimes(times: ServiceTime[] | null | undefined): ServiceTime[] {
  if (!Array.isArray(times)) return [];

  return times.flatMap((slot) => {
    if (!slot) return [];
    const day = normalizeDay(slot.day);
    const time = normalizeTime(slot.time);
    if (!day || !time) return [];
    const label = normalizeDisplayText(slot.label);
    const address = normalizeDisplayText(slot.address);
    const mapsUrl = address ? normalizePublicUrl(slot.mapsUrl) : undefined;
    const duration = Number(slot.durationMinutes);
    const durationMinutes = Number.isInteger(duration) && duration >= 15 && duration <= 300 ? duration : undefined;
    return [{
      day,
      time,
      ...(label ? { label } : {}),
      ...(address ? { address } : {}),
      ...(mapsUrl ? { mapsUrl } : {}),
      ...(durationMinutes ? { durationMinutes } : {}),
    }];
  });
}

export function getFirstServiceTimeLabel(times: ServiceTime[] | null | undefined): string | undefined {
  const [first] = sanitizeServiceTimes(times);
  if (!first) return undefined;
  return `${first.day} ${first.time}`;
}

export function getValidServiceTimeLabel(value: string | null | undefined): string | undefined {
  const normalized = normalizeDisplayText(value);
  if (!normalized) return undefined;
  if (!/\d/.test(normalized)) return undefined;
  return normalized;
}

export function getCompactLocationLabel(
  location: string | null | undefined,
  country?: string | null | undefined,
): string | undefined {
  const normalizedLocation = normalizeDisplayText(location);
  if (!normalizedLocation) return undefined;

  const normalizedCountry = normalizeDisplayText(country)?.toLowerCase();
  const parts = normalizedLocation
    .split(",")
    .map((part) => normalizeDisplayText(part))
    .filter((part): part is string => Boolean(part));

  if (parts.length === 0) return undefined;

  const filtered = normalizedCountry
    ? parts.filter((part) => part.toLowerCase() !== normalizedCountry)
    : parts;
  const candidates = filtered.length > 0 ? filtered : parts;
  const first = candidates[0];

  if (!first) return undefined;
  if (!/\d/.test(first)) return first;

  const fallback = candidates.find((part) => !/\d/.test(part));
  return fallback || first;
}

export function buildChurchCardMetaLabel(input: {
  location?: string;
  serviceTimes?: string;
  playlistCount?: number;
  country?: string;
}): string {
  const serviceTimes = getValidServiceTimeLabel(input.serviceTimes);
  const location = getCompactLocationLabel(input.location, input.country);
  const country = normalizeDisplayText(input.country);

  const combined = joinDisplayParts([location, serviceTimes]);
  if (combined) return combined;
  if (serviceTimes) return serviceTimes;

  const playlistCount = typeof input.playlistCount === "number" && input.playlistCount > 0
    ? `${input.playlistCount} ${input.playlistCount === 1 ? "playlist" : "playlists"}`
    : undefined;

  return playlistCount || country || "Profile";
}

export function getNearbyChurchPlaceLabel(location?: string, country?: string): string | undefined {
  return joinDisplayParts([location, country], ", ");
}

export function hasPlayableMusicSource(input: {
  spotifyUrl?: string;
  playlistCount?: number;
  videoCount?: number;
}): boolean {
  return isPlayableSpotifyUrl(input.spotifyUrl)
    || (input.playlistCount ?? 0) > 0
    || (input.videoCount ?? 0) > 0;
}

export function isCriticalDisplayFlag(flag: string): boolean {
  return flag.startsWith("critical_");
}

// Legacy content-substance floor (20 displayReady + one substance signal).
// Still used by the related-churches internal-link guard (church.ts) so that
// block never links to an outright empty stub. The detail-page index decision
// uses the indexability paths below.
export const INDEXABLE_DISPLAY_SCORE_MIN = 45;

// On-brand concentration gate (2026-06-14). A near-zero-authority domain with
// ~70k templated pages was crawled-but-not-indexed almost everywhere (GSC:
// ~2.5k impressions/90d, flagship church pages "Crawled - currently not
// indexed"). The fix is to shrink the indexable set so crawl budget and link
// equity land on pages that can actually compete: on-brand (free-church /
// evangelical / charismatic) churches with real content, plus any church with
// a worship playlist. Substantial official visit reviews now provide another
// path independent of denomination; other profiles retain this legacy gate.
// Single source of truth: the detail-page robots
// meta (church/[slug]) and the sitemap seed (content.ts) both read this rule.
export const INDEXABLE_ONBRAND_SCORE_MIN = 65;

// Historic Christian traditions outside the core free-church brand. They stay
// out of the Google index set, the sitemap and assistant results, but a profile
// with visit facts is open to Bing (see getChurchRobotsPolicy).
const OFF_BRAND_CHRISTIAN_TRADITIONS: readonly string[] = [
  "Catholic", "Roman Catholic",
  "Methodist", "United Methodist", "Free Methodist",
  "AME", "CME", "African Methodist Episcopal", "Christian Methodist Episcopal",
  "Presbyterian", "Lutheran", "Episcopal", "Anglican",
  "Orthodox", "Greek Orthodox", "Russian Orthodox", "Eastern Orthodox",
  "Coptic Orthodox", "Antiochian Orthodox",
  "Seventh-day Adventist", "Seventh-Day Adventist", "Adventist", "Advent Christian",
  "Quaker", "United Church of Christ", "Church of Christ",
];

// Never indexed by any engine: non-Christian places and groups outside
// historic Christian belief.
export const NEVER_INDEX_DENOMINATIONS: readonly string[] = [
  "Christian Science", "Jehovah's Witnesses",
  "Mormon", "Latter-Day Saints", "Latter-day Saints", "LDS",
  "Unitarian", "Unitarian Universalist", "Christadelphian",
  "Buddhist", "Muslim", "Jewish", "Hindu",
  // Non-Christian variants seen in imported POI data (exact-match set, so every
  // spelling matters). Messianic Jewish/Judaism stays OFF this list on purpose —
  // those are Jesus-believing congregations and on-brand.
  "Buddhism", "Jodo Shinshu Buddhism", "Jodo Shinshu Buddhist", "Shin Buddhist",
  "Nichiren Buddhism", "Nichiren Buddhist", "Kadampa Buddhism", "Original Buddhism",
  "Islam", "Islamic",
  "Judaism", "Orthodox Judaism", "Orthodox Jewish", "Reform Judaism", "Reform Jewish",
  "Conservative Judaism", "Jewish - Chabad",
  "Sikh", "Sikhism", "Hinduism", "Swaminarayan Hindu", "Scientology",
];

// Denominations outside the GospelChannel brand. Flat list so the SQL sitemap
// seed (content.ts) can pass it as a text[] param and stay byte-identical to
// this TS predicate.
export const OFF_BRAND_DENOMINATIONS: readonly string[] = [
  ...OFF_BRAND_CHRISTIAN_TRADITIONS,
  ...NEVER_INDEX_DENOMINATIONS,
];

// Case-insensitive: the shown denomination can come from enrichment in lowercase.
const NEVER_INDEX_DENOMINATION_KEYS: ReadonlySet<string> = new Set(
  NEVER_INDEX_DENOMINATIONS.map((value) => value.toLowerCase()),
);

export type ChurchIndexabilityInput = {
  indexScore: number | null | undefined;
  denomination?: string | null;
  hasWorship?: boolean;
  officialReview?: OfficialChurchReview;
};

// Google concentration gate (2026-11-30). Six weeks after the Oct-17 holdout
// test, Google still held ~51.6k profiles in "Crawled - currently not indexed"
// and indexed 0/25 re-inspected non-music profiles, while verified worship
// playlists had 3x Google indexation. Keep Google's index + sitemap focused
// strictly on profiles with distinct information gain: verified worship
// playlists OR substantial official source-checked visit reviews.
//
// Bing is unaffected: getChurchRobotsPolicy routes all other Christian
// profiles with visit facts (address or service times) to "google-noindex"
// (robots: index,follow + googlebot: noindex,follow). MCP queries
// (src/lib/mcp/church-queries.ts) retain INDEXABLE_ONBRAND_SCORE_MIN and
// OFF_BRAND_DENOMINATIONS untouched so the published OpenAI plugin contract
// does not change.
export function isIndexableChurch(input: ChurchIndexabilityInput): boolean {
  return Boolean(input.hasWorship || isIndexableOfficialReview(input.officialReview));
}

export type ChurchRobotsPolicy = "index" | "google-noindex" | "noindex";

// Bing gate (2026-10-22). The gate above was set on Google evidence, but Bing
// is the engine that sends visitors: in a 160-profile sample, 55 profiles
// below the gate carried 131 of 362 Bing clicks over eight weeks, and every
// one of them had an address or service times. Such profiles stay out of
// Google (googlebot noindex) and open to Bing and other engines.
//
// Christian tier (2026-11-08). Historic Christian traditions outside the core
// brand get the same treatment. Bing kept showing 185 of these noindexed
// profiles and sent them 130 clicks from April to October 2026, and the most
// cited page in Bing's Copilot export (553 citations) was an Adventist
// profile. NEVER_INDEX
// denominations and profiles with no visit facts stay noindex everywhere. The
// shown denomination often comes from enrichment (displayDenomination) when
// the church row has none, so it counts for the never-index check too.
export function getChurchRobotsPolicy(
  input: ChurchIndexabilityInput & { hasVisitFacts: boolean; displayDenomination?: string | null },
): ChurchRobotsPolicy {
  if (isIndexableChurch(input)) return "index";
  const neverIndex = [input.denomination, input.displayDenomination]
    .some((value) => NEVER_INDEX_DENOMINATION_KEYS.has((value ?? "").trim().toLowerCase()));
  if (neverIndex) return "noindex";
  return input.hasVisitFacts ? "google-noindex" : "noindex";
}

export function deriveDisplayAssessment(input: DisplayAssessmentInput): {
  promotionTier: PromotionTier;
  displayScore: number;
  displayFlags: string[];
  displayReady: boolean;
} {
  const displayFlags: string[] = [];

  if (input.websiteUrl && !isValidOfficialWebsiteUrl(input.websiteUrl)) {
    displayFlags.push("warning_invalid_website_url");
  }

  if (input.contactEmail && !isValidPublicEmail(input.contactEmail)) {
    displayFlags.push("warning_invalid_contact_email");
  }

  if (input.serviceTimeLabel && !getValidServiceTimeLabel(input.serviceTimeLabel)) {
    displayFlags.push("warning_invalid_service_time");
  }

  if (input.description && !normalizeDisplayText(input.description)) {
    displayFlags.push("critical_invalid_description_text");
  }

  if (isGeneratedChurchDescription(input.description)) {
    displayFlags.push("warning_generated_description");
  }

  if (input.enrichmentSummary && !normalizeDisplayText(input.enrichmentSummary)) {
    displayFlags.push("critical_invalid_summary_text");
  }

  if (input.location && !normalizeDisplayText(input.location)) {
    displayFlags.push("critical_invalid_location_text");
  }

  if (input.spotifyUrl && !isPlayableSpotifyUrl(input.spotifyUrl) && (input.playlistCount ?? 0) === 0 && (input.videoCount ?? 0) === 0) {
    displayFlags.push("critical_invalid_music_source");
  }

  const hasLongText = ((normalizeDisplayText(input.enrichmentSummary)?.length ?? 0) >= 80)
    || (!isGeneratedChurchDescription(input.description) && (normalizeDisplayText(input.description)?.length ?? 0) >= 80);
  const hasVisualAsset = [input.thumbnailUrl, input.logoUrl, input.headerImage].some((value) => isValidMediaAsset(value));
  const hasMusic = hasPlayableMusicSource({
    spotifyUrl: input.spotifyUrl,
    playlistCount: input.playlistCount,
    videoCount: input.videoCount,
  });

  if (!hasLongText) displayFlags.push("warning_thin_public_text");
  if (!hasVisualAsset) displayFlags.push("warning_missing_visual_asset");
  if (!hasMusic) displayFlags.push("warning_missing_playable_music");

  const displayReady = !displayFlags.some((flag) => isCriticalDisplayFlag(flag));
  const promotionTier: PromotionTier = displayReady && hasLongText && hasVisualAsset && hasMusic
    ? "promotable"
    : "catalog_only";

  let displayScore = 0;
  if (displayReady) displayScore += 20;
  if (hasLongText) displayScore += 35;
  if (hasVisualAsset) displayScore += 20;
  if (hasMusic) displayScore += 25;
  // Prayer wall is the 4th content signal (deploy 1, 2026-05-20). Monotonic
  // boost only — no church loses indexability from this change. A prayer-only
  // church with valid metadata lands at displayReady+prayers = 45 = threshold.
  if (input.hasPrayers) displayScore += 25;

  return {
    promotionTier,
    displayScore,
    displayFlags: Array.from(new Set(displayFlags)),
    displayReady,
  };
}
