import { revalidateTag, unstable_cache } from "next/cache";
import { parseOfficialChurchReview } from "@/lib/official-church-review";
import { getChurchLatestUpdates } from "@/lib/church-updates";
import { uniqueSpotifyPlaylistIds } from "@/lib/spotify-playlist";
import type { ChurchProfileEdit, YouTubeVideo, ChurchEnrichment, ChurchProfileScore } from "@/types/gospel";
import type { ChurchConfig } from "@/types/gospel";
import { CHURCH_INDEX_TAG, churchPageTag, getChurchBySlugAsync, getLocalChurchSnapshot } from "@/lib/content";
import { getChurchFamily } from "@/lib/search/church-families";
import { hasListingAddressConflict, withoutWebsiteDerivedFields } from "@/lib/listing-address-guard";
import { foldText } from "@/lib/search/text";
import type { CountryCandidate, PlaceCandidate } from "@/lib/search/resolve-place";
import { getSql, hasDatabaseConfig } from "@/db";
import { CONTENT_UPDATED_AT, normalizeText, tokenSimilarity } from "@/lib/utils";
import { hasServiceConfig, createAdminClient } from "@/lib/data-client";
import { getCampusBySlug } from "@/lib/church-networks";
import { getApprovedProfileEditsForChurch, buildMergedProfile } from "@/lib/church-profile";
import { calculateProfileScore } from "@/lib/profile-score";
import { rewriteLegacyMediaUrl, rewriteSpotifyArtUrl } from "@/lib/media";
import { isOfflinePublicBuild } from "@/lib/runtime-mode";
import {
  filterCanonicalChurchSlugRecords,
  getChurchSlugRedirectAliases,
  getChurchSlugLookupCandidates,
  resolveCanonicalChurchSlug,
} from "@/lib/church-slugs";
import { filterExplicitNonChurchRows, getExplicitNonChurchSlugs } from "@/lib/non-church-slugs";
import { computeDataRichnessScore } from "@/lib/enrichment-richness";
import { cleanDenominationNetwork } from "@/lib/denomination-taxonomy";
import {
  deriveDisplayAssessment,
  getFirstServiceTimeLabel,
  getCompactLocationLabel,
  isGeneratedChurchDescription,
  normalizeDisplayText,
  INDEXABLE_DISPLAY_SCORE_MIN,
} from "@/lib/content-quality";
import {
  buildChurchMatchReasons,
  filterChurchDirectory,
  getDenominationFilterBySlug,
  getStyleFilterBySlug,
  paginateChurches,
  extractCity,
  STYLE_FILTERS,
  DENOMINATION_FILTERS,
  type ChurchDirectoryEntry,
  type ChurchDirectoryFilters,
  type FacetLink,
} from "@/lib/church-directory";
import { slugify } from "@/lib/slugify";
import { FACET_RELATED_LIMITS, readFacetData } from "@/lib/facet-links";
import {
  formatLanguageLabel,
  getKnownLanguageDefinitions,
  getLanguageMatchValues,
  splitLanguageValues,
} from "@/lib/languages";

type CachedVideo = {
  videoId: string;
  title: string;
  channelTitle?: string;
  channelId?: string;
  thumbnailUrl?: string;
  publishedAt?: string;
};

type ImageCandidate = {
  thumbnailUrl?: string | null;
} | null | undefined;

type VideoRelevance = "official" | "affiliated" | "uncertain" | "unrelated";

type ChurchVideoSignalsInput = {
  church: Pick<ChurchConfig, "name" | "aliases" | "youtubeChannelId">;
  enrichment?: Pick<ChurchEnrichment, "officialChurchName" | "youtubeUrl"> | null;
};

type ChurchPageProfileResult = {
  mergedProfile: Record<string, unknown>;
  profileScore: ChurchProfileScore;
};

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

type ChurchIndexSummary = {
  slug: string;
  name: string;
  logo?: string;
  country: string;
};

const CHURCH_INDEX_CACHE_SECONDS = 60 * 60;
export const CHURCH_CLAIM_STATUS_TAG = "church-claim-status";
const CHURCH_CLAIM_STATUS_SECONDS = 300;
let churchIndexDataCache: CacheEntry<Awaited<ReturnType<typeof _getChurchIndexData>>> | null = null;
let churchIndexDataPromise: Promise<Awaited<ReturnType<typeof _getChurchIndexData>>> | null = null;
let churchIndexSummaryCache: CacheEntry<Map<string, ChurchIndexSummary>> | null = null;
let churchIndexSummaryPromise: Promise<Map<string, ChurchIndexSummary>> | null = null;

const ALIAS_STOP_WORDS = new Set([
  "worship",
  "music",
  "church",
  "ministries",
  "ministry",
  "official",
]);

function getCachedVideos(church: ChurchConfig): CachedVideo[] {
  return ((church as Record<string, unknown>).youtubeVideos as CachedVideo[] | undefined) ?? [];
}

export function resolveChurchPrimaryImage({
  headerImage,
  videos,
  coverImageUrl,
}: {
  headerImage?: string | null;
  videos?: ImageCandidate[];
  coverImageUrl?: string | null;
}): string | undefined {
  return resolveChurchImageCandidates({ headerImage, videos, coverImageUrl })[0];
}

export function resolveChurchImageCandidates({
  headerImage,
  videos,
  coverImageUrl,
}: {
  headerImage?: string | null;
  videos?: ImageCandidate[];
  coverImageUrl?: string | null;
}): string[] {
  const seen = new Set<string>();
  return [
    headerImage,
    ...(videos ?? []).map((video) => video?.thumbnailUrl),
    coverImageUrl,
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim())
    .filter((value) => {
      if (seen.has(value)) return false;
      seen.add(value);
      return true;
    });
}

function isDevRuntime(): boolean {
  return process.env.NODE_ENV !== "production";
}

function shouldLogChurchProfileTiming(): boolean {
  return isDevRuntime() || process.env.CHURCH_PROFILE_TIMING === "1";
}

type ChurchTimingMap = Record<string, number>;

async function measureChurchStep<T>(
  timings: ChurchTimingMap,
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  const result = await fn();
  timings[label] = Math.round((performance.now() - start) * 10) / 10;
  return result;
}

function flushChurchTimingLog(slug: string, kind: "church" | "campus", timings: ChurchTimingMap): void {
  if (!shouldLogChurchProfileTiming()) return;
  console.info(`[church-profile] ${JSON.stringify({ slug, kind, timings })}`);
}

function lowerCaseLeadingCharacter(value: string): string {
  if (!value) return value;
  const [first, ...rest] = value;
  if (!first) return value;
  if (value === value.toUpperCase()) return value;
  return `${first.toLowerCase()}${rest.join("")}`;
}

function withIndefiniteArticle(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "a church";
  const article = /^[aeiou]/i.test(trimmed) ? "an" : "a";
  return `${article} ${trimmed}`;
}

function buildChurchTypeLabel(denomination: string | undefined): string {
  const normalized = normalizeDisplayText(denomination);
  if (!normalized) return "church";
  const sentenceLabel = lowerCaseLeadingCharacter(normalized);
  if (/\b(church|cathedral|parish|congregation|fellowship|ministry|chapel|assembly)\b/i.test(sentenceLabel)) {
    return sentenceLabel;
  }
  return `${sentenceLabel} church`;
}

export function resolveChurchPublicDescription(input: {
  church: Pick<ChurchConfig, "name" | "description" | "country" | "location" | "denomination" | "musicStyle" | "spotifyPlaylistIds" | "additionalPlaylists">;
  enrichmentSummary?: string;
  seoDescription?: string;
  enrichmentLocation?: string;
  languages?: string[];
}): string {
  const summary = normalizeDisplayText(input.enrichmentSummary);
  if (summary) return summary;

  const description = normalizeDisplayText(input.church.description);
  if (description && !isGeneratedChurchDescription(description)) return description;

  const seoDescription = normalizeDisplayText(input.seoDescription);
  if (seoDescription) return seoDescription;

  const location = getCompactLocationLabel(input.enrichmentLocation, input.church.country)
    || getCompactLocationLabel(input.church.location, input.church.country)
    || normalizeDisplayText(input.church.country);
  const languageList = (input.languages ?? [])
    .map((value) => normalizeDisplayText(value))
    .filter((value): value is string => Boolean(value));
  const typeLabel = buildChurchTypeLabel(input.church.denomination);
  const playlistCount = new Set([
    ...(input.church.spotifyPlaylistIds ?? []),
    ...(input.church.additionalPlaylists ?? []),
  ]).size;

  let firstSentence = `${input.church.name} is ${withIndefiniteArticle(typeLabel)}`;
  if (location) firstSentence += ` in ${location}`;
  if (languageList.length === 1) firstSentence += ` with services in ${languageList[0]}`;
  if (languageList.length > 1) firstSentence += ` with services in ${languageList.slice(0, 2).join(" and ")}`;
  firstSentence += ".";

  const primaryStyle = input.church.musicStyle
    ?.map((value) => normalizeDisplayText(value))
    .find((value): value is string => Boolean(value));

  if (primaryStyle) {
    return `${firstSentence} The music leans ${primaryStyle}.`;
  }

  if (playlistCount > 0) {
    return `${firstSentence} You can preview ${playlistCount === 1 ? "their worship playlist" : "their worship playlists"} before your first visit.`;
  }

  return `${firstSentence} Explore their worship and community details before your first visit.`;
}

function extractYouTubeChannelId(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    const match = parsed.pathname.match(/^\/channel\/([A-Za-z0-9_-]+)$/);
    return match?.[1];
  } catch {
    return undefined;
  }
}

function hasStrongAliasMatch(text: string, aliases: string[]): boolean {
  const normalized = normalizeText(text);
  return aliases.some((alias) => {
    if (alias.length < 4) return false;
    return normalized.includes(alias);
  });
}

function getAliasMatchScore(text: string, aliases: string[]): number {
  const normalized = normalizeText(text);
  let best = 0;
  for (const alias of aliases) {
    if (!alias) continue;
    if (normalized === alias) best = Math.max(best, 1);
    if (alias.length >= 4 && normalized.includes(alias)) best = Math.max(best, 0.92);
    best = Math.max(best, tokenSimilarity(normalized, alias));
  }
  return best;
}

function getChurchVideoAliases({ church, enrichment }: ChurchVideoSignalsInput): string[] {
  const aliases = new Set(
    buildChurchAliases(church as ChurchConfig)
      .map((alias) => normalizeText(alias))
      .filter(Boolean),
  );
  aliases.add(normalizeText(church.name));
  if (enrichment?.officialChurchName) aliases.add(normalizeText(enrichment.officialChurchName));
  return Array.from(aliases).filter(Boolean);
}

export function assessChurchVideoRelevance(
  video: YouTubeVideo,
  input: ChurchVideoSignalsInput,
): { relevance: VideoRelevance; relevanceScore: number } {
  const aliases = getChurchVideoAliases(input);
  const channelText = video.channelTitle ?? "";
  const titleText = video.title ?? "";
  const combinedText = `${channelText} ${titleText}`;
  const channelMatchScore = getAliasMatchScore(channelText, aliases);
  const titleMatchScore = getAliasMatchScore(titleText, aliases);
  const combinedMatchScore = getAliasMatchScore(combinedText, aliases);
  const officialChannelId = input.church.youtubeChannelId || extractYouTubeChannelId(input.enrichment?.youtubeUrl);
  const channelMatchesOfficialId = Boolean(video.channelId && officialChannelId && video.channelId === officialChannelId);
  const hasChurchKeyword = /\b(church|worship|ministr(?:y|ies)|campus|parish|cathedral|chapel)\b/i.test(channelText);
  const hasStrongChannelAlias = hasStrongAliasMatch(channelText, aliases);
  const hasStrongTitleAlias = hasStrongAliasMatch(titleText, aliases);

  if (channelMatchesOfficialId) {
    return { relevance: "official", relevanceScore: 1 };
  }

  if (channelMatchScore >= 0.82 || hasStrongChannelAlias) {
    return { relevance: "official", relevanceScore: Number((0.9 + combinedMatchScore * 0.1).toFixed(2)) };
  }

  if (channelMatchScore >= 0.52 || (channelMatchScore >= 0.35 && hasChurchKeyword)) {
    return { relevance: "affiliated", relevanceScore: Number((0.62 + combinedMatchScore * 0.18).toFixed(2)) };
  }

  if (channelMatchScore < 0.2 && titleMatchScore < 0.35) {
    return { relevance: "unrelated", relevanceScore: Number((combinedMatchScore * 0.25).toFixed(2)) };
  }

  if (hasStrongTitleAlias && channelMatchScore >= 0.2) {
    return { relevance: "uncertain", relevanceScore: Number((0.42 + combinedMatchScore * 0.12).toFixed(2)) };
  }

  if (titleMatchScore >= 0.5 || combinedMatchScore >= 0.45) {
    return { relevance: "uncertain", relevanceScore: Number((0.35 + combinedMatchScore * 0.15).toFixed(2)) };
  }

  return { relevance: "unrelated", relevanceScore: Number((combinedMatchScore * 0.2).toFixed(2)) };
}

function compareChurchVideos(a: YouTubeVideo, b: YouTubeVideo): number {
  const rank = (value: VideoRelevance | undefined): number => {
    if (value === "official") return 0;
    if (value === "affiliated") return 1;
    if (value === "uncertain") return 2;
    return 3;
  };

  const relevanceDiff = rank(a.relevance) - rank(b.relevance);
  if (relevanceDiff !== 0) return relevanceDiff;
  if ((b.relevanceScore ?? 0) !== (a.relevanceScore ?? 0)) return (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0);

  const aPublished = Date.parse(a.publishedAt ?? "");
  const bPublished = Date.parse(b.publishedAt ?? "");
  if (!Number.isNaN(aPublished) && !Number.isNaN(bPublished) && aPublished !== bPublished) {
    return bPublished - aPublished;
  }

  if ((b.viewCount ?? 0) !== (a.viewCount ?? 0)) return (b.viewCount ?? 0) - (a.viewCount ?? 0);
  return a.title.localeCompare(b.title);
}

export function selectChurchPageVideos(
  videos: YouTubeVideo[],
  input: ChurchVideoSignalsInput,
): YouTubeVideo[] {
  const assessed = videos
    .map((video) => {
      const result = assessChurchVideoRelevance(video, input);
      return { ...video, ...result };
    })
    .sort(compareChurchVideos);

  const strong = assessed.filter((video) => video.relevance === "official" || video.relevance === "affiliated");
  if (strong.length >= 3) return strong;

  const uncertain = assessed.filter((video) => video.relevance === "uncertain");
  return [...strong, ...uncertain.slice(0, Math.max(0, 3 - strong.length))];
}

export function buildChurchPageProfile(args: {
  church: ChurchConfig;
  enrichment: ChurchEnrichment | null;
  edits: Array<Pick<ChurchProfileEdit, "fieldName" | "fieldValue" | "reviewStatus" | "submittedAt">>;
  isClaimed: boolean;
}): ChurchPageProfileResult {
  const mergedProfile = buildMergedProfile(args.enrichment, args.edits, args.church);
  return {
    mergedProfile,
    profileScore: calculateProfileScore({
      isClaimed: args.isClaimed,
      mergedData: mergedProfile,
    }),
  };
}

function isBadgeEligibleFromMergedProfile(mergedProfile: Record<string, unknown>): boolean {
  return calculateProfileScore({
    isClaimed: false,
    mergedData: mergedProfile,
  }).missingForBadge.length === 0;
}

function toTimestamp(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function daysSince(value: string): number | null {
  const reference = toTimestamp(CONTENT_UPDATED_AT);
  const timestamp = toTimestamp(value);
  if (reference === null || timestamp === null) return null;
  return Math.max(0, Math.floor((reference - timestamp) / (1000 * 60 * 60 * 24)));
}

function getDerivedVerifiedAt(church: ChurchConfig): string {
  return church.verifiedAt ?? church.lastResearched ?? CONTENT_UPDATED_AT;
}

function normalizeAlias(value: string): string {
  return value
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((token) => token[0].toUpperCase() + token.slice(1))
    .join(" ");
}

export function buildChurchAliases(church: ChurchConfig): string[] {
  const aliases = new Set<string>();

  for (const alias of church.aliases ?? []) {
    const normalized = normalizeAlias(alias);
    if (normalized) aliases.add(normalized);
  }

  const normalizedName = normalizeAlias(church.name);
  if (normalizedName) aliases.add(normalizedName);

  const compacted = normalizedName
    .split(" ")
    .filter((token) => !ALIAS_STOP_WORDS.has(token.toLowerCase()));
  if (compacted.length > 0) {
    aliases.add(compacted.join(" "));
  }

  if (/^[A-Z0-9\s]+$/.test(church.name)) {
    const friendly = titleCase(normalizedName);
    if (friendly) {
      aliases.add(friendly);
    }
  }

  return Array.from(aliases);
}

export function deriveChurchQuality(church: ChurchConfig): {
  playlistCount: number;
  qualityScore: number;
  verifiedAt: string;
  dataFlags: string[];
} {
  const playlistCount = uniqueSpotifyPlaylistIds([
    ...church.spotifyPlaylistIds,
    ...(church.additionalPlaylists ?? []),
  ]).length;
  const verifiedAt = getDerivedVerifiedAt(church);
  const dataFlags: string[] = [];

  let score = 0;

  if (playlistCount > 0) {
    score += 25;
  } else {
    dataFlags.push("missing_playlist");
  }

  if (church.description.trim().length >= 80) {
    score += 20;
  } else {
    dataFlags.push("weak_description");
  }

  if (church.logo) {
    score += 15;
  } else {
    dataFlags.push("missing_logo");
  }

  if (church.country && church.location) {
    score += 15;
  } else {
    dataFlags.push("missing_location");
  }

  if ((church.musicStyle?.length ?? 0) > 0) {
    score += 10;
  } else {
    dataFlags.push("missing_music_style");
  }

  const ageDays = daysSince(verifiedAt);
  if (ageDays !== null && ageDays <= 90) {
    score += 15;
  } else if (ageDays !== null && ageDays <= 180) {
    score += 7;
    dataFlags.push("stale_verification");
  } else {
    dataFlags.push("stale_verification");
  }

  if (!church.email) {
    dataFlags.push("missing_email");
  }

  const qualityScore = Math.min(100, Math.max(0, Math.round(score)));

  return {
    playlistCount,
    qualityScore,
    verifiedAt,
    dataFlags: Array.from(new Set(dataFlags)),
  };
}

export async function getChurchEnrichment(slug: string): Promise<ChurchEnrichment | null> {
  if (!hasServiceConfig()) return null;
  const sb = createAdminClient();
  const canonicalSlug = resolveCanonicalChurchSlug(slug);
  type ChurchEnrichmentRow = {
    id: string;
    church_slug: string | null;
    candidate_id: string | null;
    official_church_name: string | null;
    street_address: string | null;
    google_maps_url: string | null;
    latitude: number | null;
    longitude: number | null;
    google_rating: number | null;
    google_reviews_count: number | null;
    service_times: ChurchEnrichment["serviceTimes"] | null;
    theological_orientation: string | null;
    denomination_network: string | null;
    languages: string[] | null;
    phone: string | null;
    contact_email: string | null;
    website_url: string | null;
    instagram_url: string | null;
    facebook_url: string | null;
    youtube_url: string | null;
    facebook_followers: number | null;
    instagram_followers: number | null;
    youtube_subscribers: number | null;
    social_stats_fetched_at: string | null;
    children_ministry: boolean | null;
    youth_ministry: boolean | null;
    ministries: string[] | null;
    church_size: ChurchEnrichment["churchSize"] | null;
    cover_image_url: string | null;
    logo_image_url: string | null;
    photo_urls: string[] | null;
    seo_description: string | null;
    summary: string | null;
    pastor_name: string | null;
    pastor_title: string | null;
    pastor_photo_url: string | null;
    livestream_url: string | null;
    giving_url: string | null;
    what_to_expect: string | null;
    service_duration_minutes: number | null;
    parking_info: string | null;
    good_fit_tags: string[] | null;
    visitor_faq: ChurchEnrichment["visitorFaq"] | null;
    sources: ChurchEnrichment["sources"] | null;
    enrichment_status: ChurchEnrichment["enrichmentStatus"];
    confidence: number;
    schema_version: number;
    last_enriched_at: string | null;
    created_at: string;
    updated_at: string;
  };
  const { data } = await sb
    .from<ChurchEnrichmentRow>("church_enrichments")
    .select("*")
    .in("church_slug", getChurchSlugLookupCandidates(canonicalSlug));
  const enrichmentRows = (data as ChurchEnrichmentRow[] | null) ?? [];
  const row = enrichmentRows.find((entry) => entry.church_slug === canonicalSlug) ?? enrichmentRows[0] ?? null;
  if (!row) return null;
  // The address points to another state than the listing was imported under:
  // the enrichment describes a different church, so withhold every fact.
  if (hasListingAddressConflict(row.church_slug ?? canonicalSlug, row.sources, row.street_address, row.latitude, row.longitude)) {
    return {
      id: row.id,
      churchSlug: row.church_slug ?? undefined,
      sources: row.sources ?? undefined,
      enrichmentStatus: row.enrichment_status,
      confidence: row.confidence,
      schemaVersion: row.schema_version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      addressConflict: true,
    };
  }
  // Surface FACTUAL fields (address, service times, phone, maps, socials, photos)
  // for every church, but expose AI-GENERATED prose/inference (summary, SEO copy,
  // what-to-expect, visitor FAQ, pastor, fit tags, theology) only once the
  // enrichment is verified ("complete"). Previously the whole row was gated on
  // "complete", which hid trustworthy facts for ~25.7k "pending" churches.
  const verified = row.enrichment_status === "complete";
  const officialReview = parseOfficialChurchReview(row.sources);
  const reviewedSummary = officialReview
    ? [officialReview.facts.services!.value, officialReview.facts.firstVisit?.value].filter(Boolean).join(" ")
    : undefined;
  return {
    id: row.id,
    churchSlug: row.church_slug ?? undefined,
    candidateId: row.candidate_id ?? undefined,
    officialChurchName: row.official_church_name ?? undefined,
    streetAddress: row.street_address ?? undefined,
    googleMapsUrl: row.google_maps_url ?? undefined,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    googleRating:
      row.google_rating != null && Number.isFinite(Number(row.google_rating))
        ? Number(row.google_rating)
        : undefined,
    googleReviewsCount:
      row.google_reviews_count != null && Number.isFinite(Number(row.google_reviews_count))
        ? Number(row.google_reviews_count)
        : undefined,
    serviceTimes: row.service_times ?? undefined,
    theologicalOrientation: verified ? (row.theological_orientation ?? undefined) : undefined,
    denominationNetwork: cleanDenominationNetwork(row.denomination_network),
    languages: row.languages ?? undefined,
    phone: row.phone ?? undefined,
    contactEmail: row.contact_email ?? undefined,
    websiteUrl: row.website_url ?? undefined,
    instagramUrl: row.instagram_url ?? undefined,
    facebookUrl: row.facebook_url ?? undefined,
    youtubeUrl: row.youtube_url ?? undefined,
    facebookFollowers: row.facebook_followers ?? undefined,
    instagramFollowers: row.instagram_followers ?? undefined,
    youtubeSubscribers: row.youtube_subscribers ?? undefined,
    socialStatsFetchedAt: row.social_stats_fetched_at ?? undefined,
    childrenMinistry: row.children_ministry ?? undefined,
    youthMinistry: row.youth_ministry ?? undefined,
    ministries: row.ministries ?? undefined,
    churchSize: row.church_size ?? undefined,
    coverImageUrl: row.cover_image_url ?? undefined,
    photoUrls: Array.isArray(row.photo_urls) && row.photo_urls.length > 0 ? row.photo_urls : undefined,
    logoImageUrl: row.logo_image_url ?? undefined,
    seoDescription: reviewedSummary?.slice(0, 160) ?? (verified ? (row.seo_description ?? undefined) : undefined),
    summary: reviewedSummary ?? (verified ? (row.summary ?? undefined) : undefined),
    pastorName: verified ? (row.pastor_name ?? undefined) : undefined,
    pastorTitle: verified ? (row.pastor_title ?? undefined) : undefined,
    pastorPhotoUrl: verified ? (row.pastor_photo_url ?? undefined) : undefined,
    livestreamUrl: row.livestream_url ?? undefined,
    givingUrl: row.giving_url ?? undefined,
    whatToExpect: officialReview?.facts.firstVisit?.value ?? (verified ? (row.what_to_expect ?? undefined) : undefined),
    serviceDurationMinutes: row.service_duration_minutes ?? undefined,
    parkingInfo: row.parking_info ?? undefined,
    goodFitTags: verified ? (row.good_fit_tags ?? undefined) : undefined,
    visitorFaq: verified ? (row.visitor_faq ?? undefined) : undefined,
    sources: row.sources ?? undefined,
    officialReview,
    enrichmentStatus: row.enrichment_status,
    confidence: row.confidence,
    schemaVersion: row.schema_version,
    lastEnrichedAt: row.last_enriched_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function _getChurchPageData(slug: string) {
  const totalStart = performance.now();
  const timings: ChurchTimingMap = {};
  const [
    baseChurch,
    enrichment,
    edits,
    isClaimed,
  ] = await Promise.all([
    measureChurchStep(timings, "church.base", () => getChurchBySlugAsync(slug)),
    measureChurchStep(timings, "church.enrichment", () => getChurchEnrichment(slug)),
    measureChurchStep(timings, "church.edits", () => getApprovedProfileEditsForChurch(slug)),
    measureChurchStep(timings, "church.claim_status", () => checkChurchClaimed(slug)),
  ]);
  const church = baseChurch && enrichment?.addressConflict ? withoutWebsiteDerivedFields(baseChurch) : baseChurch;

  if (church) {
    const metrics = await measureChurchStep(timings, "church.quality", async () => deriveChurchQuality(church));
    const cached = getCachedVideos(church);
    const resolvedDescription = resolveChurchPublicDescription({
      church,
      enrichmentSummary: enrichment?.summary,
      seoDescription: enrichment?.seoDescription,
      enrichmentLocation: enrichment?.streetAddress,
      languages: enrichment?.languages,
    });
    const videos = await measureChurchStep(timings, "church.videos", async () => selectChurchPageVideos(cached.map((v) => ({
      videoId: v.videoId,
      title: v.title,
      thumbnailUrl: v.thumbnailUrl ?? `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
      channelTitle: v.channelTitle ?? church.name,
      viewCount: 0,
      channelId: v.channelId,
      publishedAt: v.publishedAt,
    })), { church, enrichment }));
    const { mergedProfile, profileScore } = await measureChurchStep(timings, "church.profile_score", async () =>
      buildChurchPageProfile({ church, enrichment, edits, isClaimed }),
    );
    const display = await measureChurchStep(timings, "church.display", async () => deriveDisplayAssessment({
      description: resolvedDescription,
      enrichmentSummary: enrichment?.summary,
      country: church.country,
      location: enrichment?.streetAddress || church.location,
      serviceTimeLabel: getFirstServiceTimeLabel(enrichment?.serviceTimes),
      websiteUrl: enrichment?.websiteUrl || church.website,
      contactEmail: enrichment?.contactEmail || church.email,
      spotifyUrl: church.spotifyUrl,
      playlistCount: metrics.playlistCount,
      videoCount: videos.length,
      thumbnailUrl: resolveChurchPrimaryImage({
        headerImage: church.headerImage,
        videos,
        coverImageUrl: enrichment?.coverImageUrl,
      }),
      logoUrl: church.logo || enrichment?.logoImageUrl,
      headerImage: church.headerImage,
    }));
    timings["church.total"] = Math.round((performance.now() - totalStart) * 10) / 10;
    flushChurchTimingLog(slug, "church", timings);

    return {
      church: {
        ...church,
        description: resolvedDescription,
        aliases: buildChurchAliases(church),
        ...metrics,
        ...display,
      },
      videos,
      enrichment,
      mergedProfile,
      profileScore,
      updatedAt: metrics.verifiedAt,
      network: undefined,
      campusCount: 0,
      isCampus: false,
      parentChurchName: undefined,
    };
  }

  // 2. Try campus lookup
  const campus = await measureChurchStep(timings, "campus.lookup", () => getCampusBySlug(slug));
  if (!campus) return null;

  // Build a ChurchConfig-like object for the campus
  const parentChurch = campus.network.parentChurchSlug
    ? await getChurchBySlugAsync(campus.network.parentChurchSlug)
    : null;

  const campusAsChurch: ChurchConfig = {
    slug: campus.slug,
    name: campus.name,
    description: campus.enrichment?.summary
      || `${campus.name} is part of ${campus.network.name}.${parentChurch ? ` Listen to music from ${parentChurch.name}.` : ""}`,
    spotifyPlaylistIds: parentChurch?.spotifyPlaylistIds ?? [],
    spotifyPlaylists: parentChurch?.spotifyPlaylists,
    logo: parentChurch?.logo ?? "",
    website: campus.enrichment?.websiteUrl ?? campus.network.website ?? "",
    spotifyUrl: parentChurch?.spotifyUrl ?? "",
    country: campus.country ?? campus.network.headquartersCountry ?? "",
    denomination: campus.enrichment?.denominationNetwork ?? parentChurch?.denomination,
    location: campus.city,
    musicStyle: parentChurch?.musicStyle,
    notableArtists: parentChurch?.notableArtists,
    additionalPlaylists: parentChurch?.additionalPlaylists,
    email: campus.enrichment?.contactEmail,
    sourceKind: "discovered",
  };

  const metrics = await measureChurchStep(timings, "campus.quality", async () => deriveChurchQuality(campusAsChurch));

  // Get videos from parent church if available
  const cached = parentChurch ? getCachedVideos(parentChurch) : [];
  const videos = await measureChurchStep(timings, "campus.videos", async () => selectChurchPageVideos(cached.map((v) => ({
    videoId: v.videoId,
    title: v.title,
    thumbnailUrl: v.thumbnailUrl ?? `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
    channelTitle: v.channelTitle ?? (parentChurch?.name ?? campus.name),
    viewCount: 0,
    channelId: v.channelId,
  })), { church: campusAsChurch, enrichment: campus.enrichment ?? null }));
  const { mergedProfile, profileScore } = await measureChurchStep(timings, "campus.profile_score", async () =>
    buildChurchPageProfile({
      church: campusAsChurch,
      enrichment: campus.enrichment ?? null,
      edits,
      isClaimed,
    }),
  );
  const display = await measureChurchStep(timings, "campus.display", async () => deriveDisplayAssessment({
    description: campusAsChurch.description,
    enrichmentSummary: campus.enrichment?.summary,
    country: campusAsChurch.country,
    location: campus.enrichment?.streetAddress || campusAsChurch.location,
    serviceTimeLabel: getFirstServiceTimeLabel(campus.enrichment?.serviceTimes),
    websiteUrl: campus.enrichment?.websiteUrl || campusAsChurch.website,
    contactEmail: campus.enrichment?.contactEmail || campusAsChurch.email,
    spotifyUrl: campusAsChurch.spotifyUrl,
    playlistCount: metrics.playlistCount,
    videoCount: videos.length,
    thumbnailUrl: resolveChurchPrimaryImage({
      headerImage: parentChurch?.headerImage,
      videos,
      coverImageUrl: campus.enrichment?.coverImageUrl,
    }),
    logoUrl: campusAsChurch.logo || campus.enrichment?.logoImageUrl,
    headerImage: parentChurch?.headerImage,
  }));
  timings["campus.total"] = Math.round((performance.now() - totalStart) * 10) / 10;
  flushChurchTimingLog(slug, "campus", timings);

  return {
    church: {
      ...campusAsChurch,
      aliases: [campus.name],
      ...metrics,
      ...display,
    },
    videos,
    enrichment: campus.enrichment ?? null,
    mergedProfile,
    profileScore,
    updatedAt: campus.updatedAt,
    network: campus.network,
    campusCount: 0,
    isCampus: true,
    parentChurchName: parentChurch?.name,
  };
}

export async function getChurchPagePayloadUncached(slug: string) {
  return _getChurchPageData(slug);
}

export const getChurchPagePayload = unstable_cache(
  async (slug: string) => _getChurchPageData(slug),
  ["church-page"],
  { revalidate: 3600, tags: ["church-page"] }
);

export const getChurchPageData = getChurchPagePayload;

async function _getChurchPublicPageData(slug: string) {
  const totalStart = performance.now();
  const timings: ChurchTimingMap = {};
  const baseChurch = await measureChurchStep(timings, "public.base", () => getChurchBySlugAsync(slug, { strict: true }));

  const [enrichment, edits, topSongs] = await Promise.all([
    measureChurchStep(timings, "public.enrichment", () => getChurchEnrichment(slug)),
    measureChurchStep(timings, "public.edits", () => getApprovedProfileEditsForChurch(slug)),
    measureChurchStep(timings, "public.songs", () => getChurchTopSongs(slug)),
  ]);
  // Same-named church in another state: drop what came from its website too.
  const church = baseChurch && enrichment?.addressConflict ? withoutWebsiteDerivedFields(baseChurch) : baseChurch;

  if (church) {
    const metrics = await measureChurchStep(timings, "public.quality", async () => deriveChurchQuality(church));
    const cached = getCachedVideos(church);
    const resolvedDescription = resolveChurchPublicDescription({
      church,
      enrichmentSummary: enrichment?.summary,
      seoDescription: enrichment?.seoDescription,
      enrichmentLocation: enrichment?.streetAddress,
      languages: enrichment?.languages,
    });
    const videos = await measureChurchStep(timings, "public.videos", async () => selectChurchPageVideos(cached.map((v) => ({
      videoId: v.videoId,
      title: v.title,
      thumbnailUrl: v.thumbnailUrl ?? `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
      channelTitle: v.channelTitle ?? church.name,
      viewCount: 0,
      channelId: v.channelId,
    })), { church, enrichment }));
    const mergedProfile = await measureChurchStep(timings, "public.merged_profile", async () =>
      buildMergedProfile(enrichment, edits, church),
    );
    const latestUpdates = await measureChurchStep(timings, "public.updates", async () =>
      getChurchLatestUpdates(slug),
    );
    const display = await measureChurchStep(timings, "public.display", async () => deriveDisplayAssessment({
      description: resolvedDescription,
      enrichmentSummary: enrichment?.summary,
      country: church.country,
      location: enrichment?.streetAddress || church.location,
      serviceTimeLabel: getFirstServiceTimeLabel(enrichment?.serviceTimes),
      websiteUrl: enrichment?.websiteUrl || church.website,
      contactEmail: enrichment?.contactEmail || church.email,
      spotifyUrl: church.spotifyUrl,
      playlistCount: metrics.playlistCount,
      videoCount: videos.length,
      thumbnailUrl: resolveChurchPrimaryImage({
        headerImage: church.headerImage,
        videos,
        coverImageUrl: enrichment?.coverImageUrl,
      }),
      logoUrl: church.logo || enrichment?.logoImageUrl,
      headerImage: church.headerImage,
    }));
    timings["public.total"] = Math.round((performance.now() - totalStart) * 10) / 10;
    flushChurchTimingLog(slug, "church", timings);

    return {
      church: {
        ...church,
        description: resolvedDescription,
        aliases: buildChurchAliases(church),
        ...metrics,
        ...display,
      },
      videos,
      latestUpdates,
      enrichment,
      mergedProfile,
      badgeEligible: isBadgeEligibleFromMergedProfile(mergedProfile),
      updatedAt: metrics.verifiedAt,
      sourceVerifiedAt: church.verifiedAt,
      sourceResearchedAt: church.lastResearched,
      topSongs,
      network: undefined,
      campusCount: 0,
      isCampus: false,
      parentChurchName: undefined,
    };
  }

  const campus = await measureChurchStep(timings, "public.campus_lookup", () => getCampusBySlug(slug, { strict: true }));
  if (!campus) return null;

  const parentChurch = campus.network.parentChurchSlug
    ? await getChurchBySlugAsync(campus.network.parentChurchSlug)
    : null;
  // campuses inherit the parent's music, exactly like playlists/videos
  const campusTopSongs = await measureChurchStep(timings, "public.campus_songs", () =>
    getChurchTopSongs(campus.network.parentChurchSlug ?? slug),
  );

  const campusAsChurch: ChurchConfig = {
    slug: campus.slug,
    name: campus.name,
    description: campus.enrichment?.summary
      || `${campus.name} is part of ${campus.network.name}.${parentChurch ? ` Listen to music from ${parentChurch.name}.` : ""}`,
    spotifyPlaylistIds: parentChurch?.spotifyPlaylistIds ?? [],
    spotifyPlaylists: parentChurch?.spotifyPlaylists,
    logo: parentChurch?.logo ?? "",
    website: campus.enrichment?.websiteUrl ?? campus.network.website ?? "",
    spotifyUrl: parentChurch?.spotifyUrl ?? "",
    country: campus.country ?? campus.network.headquartersCountry ?? "",
    denomination: campus.enrichment?.denominationNetwork ?? parentChurch?.denomination,
    location: campus.city,
    musicStyle: parentChurch?.musicStyle,
    notableArtists: parentChurch?.notableArtists,
    additionalPlaylists: parentChurch?.additionalPlaylists,
    email: campus.enrichment?.contactEmail,
    sourceKind: "discovered",
  };

  const metrics = await measureChurchStep(timings, "public.campus_quality", async () => deriveChurchQuality(campusAsChurch));
  const cached = parentChurch ? getCachedVideos(parentChurch) : [];
  const videos = await measureChurchStep(timings, "public.campus_videos", async () => selectChurchPageVideos(cached.map((v) => ({
    videoId: v.videoId,
    title: v.title,
    thumbnailUrl: v.thumbnailUrl ?? `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
    channelTitle: v.channelTitle ?? (parentChurch?.name ?? campus.name),
    viewCount: 0,
    channelId: v.channelId,
  })), { church: campusAsChurch, enrichment: campus.enrichment ?? null }));
  const mergedProfile = await measureChurchStep(timings, "public.campus_merged_profile", async () =>
    buildMergedProfile(campus.enrichment ?? null, edits, campusAsChurch),
  );
  const latestUpdates = await measureChurchStep(timings, "public.campus_updates", async () =>
    getChurchLatestUpdates(slug),
  );
  const display = await measureChurchStep(timings, "public.campus_display", async () => deriveDisplayAssessment({
    description: campusAsChurch.description,
    enrichmentSummary: campus.enrichment?.summary,
    country: campusAsChurch.country,
    location: campus.enrichment?.streetAddress || campusAsChurch.location,
    serviceTimeLabel: getFirstServiceTimeLabel(campus.enrichment?.serviceTimes),
    websiteUrl: campus.enrichment?.websiteUrl || campusAsChurch.website,
    contactEmail: campus.enrichment?.contactEmail || campusAsChurch.email,
    spotifyUrl: campusAsChurch.spotifyUrl,
    playlistCount: metrics.playlistCount,
    videoCount: videos.length,
    thumbnailUrl: resolveChurchPrimaryImage({
      headerImage: parentChurch?.headerImage,
      videos,
      coverImageUrl: campus.enrichment?.coverImageUrl,
    }),
    logoUrl: campusAsChurch.logo || campus.enrichment?.logoImageUrl,
    headerImage: parentChurch?.headerImage,
  }));
  timings["public.total"] = Math.round((performance.now() - totalStart) * 10) / 10;
  flushChurchTimingLog(slug, "campus", timings);

  return {
    church: {
      ...campusAsChurch,
      aliases: [campus.name],
      ...metrics,
      ...display,
    },
    videos,
    latestUpdates,
    enrichment: campus.enrichment ?? null,
    mergedProfile,
    badgeEligible: isBadgeEligibleFromMergedProfile(mergedProfile),
    updatedAt: campus.updatedAt,
    sourceVerifiedAt: undefined,
    sourceResearchedAt: undefined,
    topSongs: campusTopSongs,
    network: campus.network,
    campusCount: 0,
    isCampus: true,
    parentChurchName: parentChurch?.name,
  };
}

// The per-church tag lets revalidateChurchChange(slug) refresh one church
// without expiring "church-page-public", which every church page carries.
export function getChurchPublicPageData(slug: string) {
  return unstable_cache(
    async () => _getChurchPublicPageData(slug),
    ["church-page-public", slug],
    { revalidate: 3600, tags: ["church-page-public", churchPageTag(slug)] },
  )();
}

/**
 * Read the precomputed reciprocal related-church assignment for a church and
 * hydrate the K slugs to name/country/location in ONE batched query.
 *
 * Orphan-pages plan, deploy 1 (2026-05-20). Replaces the lat/long-gated
 * getNearbyChurches — that function gated on coords, so most churches got
 * `null` and stayed orphaned. The new path reads `churches.related_church_slugs`
 * (filled by scripts/backfill-related-churches.ts) with two guarantees baked
 * into the backfill: every indexable church emits K and receives >=1.
 *
 * Read path: 1 SELECT for the column + 1 batched `WHERE slug IN (...)` for
 * names/locations (mirrors the proven churchMap hydration pattern). Never
 * pulls the full church index ([[unstable-cache-2mb-oom]]). NULL column
 * (church not yet backfilled) → returns [] gracefully, page renders nothing.
 *
 * Live noindex guard (T9, 2026-05-20): the hydration query filters both
 * `status='approved'` AND `display_score >= INDEXABLE_DISPLAY_SCORE_MIN`,
 * so the block never serves a link to a noindexed church regardless of
 * how stale the precomputed column is. The block may show <K when a
 * sibling was demoted since the nightly reconcile, never a broken
 * (equity-leaking) link. Closes the eng-review Issue 2 residual.
 *
 * Return shape matches what NearbyChurches.tsx renders. `distance` is
 * intentionally omitted — coords are a backfill-time tiebreak, not a render
 * concern; the presentational component now treats distance as optional.
 */

/**
 * Top worship songs for a church, from the playlist.church corpus (synced
 * into church_songs by the playlists repo — see drizzle/0019). Read-only,
 * PK-indexed single-key lookup; rides the church-page unstable_cache.
 */
export type ChurchTopSong = {
  rank: number;
  title: string;
  artistName: string;
  artUrl: string | null;
  adoptionCount: number;
  spotifyTrackId: string | null;
  playlistChurchUrl: string;
};

export async function getChurchTopSongs(slug: string): Promise<ChurchTopSong[]> {
  if (!hasDatabaseConfig()) return [];
  try {
    const rows = (await getSql()`
      SELECT rank, title, artist_name, art_url, adoption_count, spotify_track_id, playlist_church_url
        FROM church_songs
       WHERE church_slug = ${slug}
       ORDER BY rank ASC
       LIMIT 10
    `) as Array<{
      rank: number; title: string; artist_name: string; art_url: string | null;
      adoption_count: number; spotify_track_id: string | null; playlist_church_url: string;
    }>;
    return rows.map((r) => ({
      rank: r.rank,
      title: r.title,
      artistName: r.artist_name,
      artUrl: rewriteSpotifyArtUrl(r.art_url),
      adoptionCount: r.adoption_count,
      spotifyTrackId: r.spotify_track_id,
      playlistChurchUrl: r.playlist_church_url,
    }));
  } catch {
    // table may not exist yet in a fresh environment — the section just hides
    return [];
  }
}

export async function getRelatedChurches(
  slug: string,
): Promise<Array<{ slug: string; name: string; country: string; location?: string }>> {
  const sqlClient = getSql();
  const canonicalSlug = resolveCanonicalChurchSlug(slug);

  // 1. Read the precomputed slug list. NULL → not yet backfilled, render nothing.
  const rows = (await sqlClient`
    SELECT related_church_slugs
      FROM churches
     WHERE slug = ${canonicalSlug}
       AND status = 'approved'
     LIMIT 1
  `) as Array<{ related_church_slugs: string[] | null }>;
  const related = rows[0]?.related_church_slugs ?? null;
  if (!related || related.length === 0) return [];

  // 2. Hydrate to {name, country, location} in ONE batched query. Same shape
  // and ordering discipline as the old getNearbyChurches churchMap path —
  // keep slug ordering from the column (already worship-relevant per the
  // backfill's city → country → style/denomination ladder).
  //
  // Render-time noindex guard (T9, 2026-05-20): also filter on
  // display_score >= INDEXABLE_DISPLAY_SCORE_MIN so the block never serves
  // a link to a now-noindexed church. The nightly reconcile recomputes
  // related_church_slugs but until it runs a demoted church still appears
  // in others' lists — the equity-leak residual the eng-review accepted.
  // This SQL guard closes that half of the residual with one extra
  // predicate: no DDL, no parity gate, monotonic (always a subset of the
  // previous result set).
  //
  // The slug list drives the join (CROSS JOIN keeps it the outer loop), so
  // each related church is one primary-key lookup. With
  // `slug IN (SELECT value FROM json_each(...)) AND status = 'approved'`
  // SQLite chose the status index and read every approved church instead:
  // ~83k rows per church page render, 2.4 billion rows a day, and the main
  // cause of the D1 overloads ("Too many resources consumed within a 10
  // second window") after the deploys on 2026-11-04.
  const hydrated = (await sqlClient`
    SELECT c.slug, c.name, c.country, c.location
      FROM (SELECT DISTINCT value AS slug FROM json_each(${related})) AS wanted
      CROSS JOIN churches AS c ON c.slug = wanted.slug
     WHERE c.status = 'approved'
       AND (c.display_score IS NULL OR c.display_score >= ${INDEXABLE_DISPLAY_SCORE_MIN})
  `) as Array<{ slug: string; name: string; country: string | null; location: string | null }>;

  type RelatedChurchRow = { slug: string; name: string; country: string; location?: string };
  const bySlug = new Map<string, RelatedChurchRow>(
    hydrated.map((r): [string, RelatedChurchRow] => [
      r.slug,
      {
        slug: r.slug,
        name: r.name,
        country: r.country || "",
        ...(r.location ? { location: r.location } : {}),
      },
    ]),
  );

  // Preserve the backfill's ordering; drop any slug whose church is no
  // longer approved (rare race: nightly backfill vs admin reject).
  const out: RelatedChurchRow[] = [];
  for (const s of related) {
    const row = bySlug.get(s);
    if (row) out.push(row);
  }
  return out;
}

/**
 * Reads every row of a large query in pages ordered by two key columns, each
 * page starting right after the previous page's last key, so every page is an
 * index range. LIMIT/OFFSET re-read all earlier rows for each page (quadratic
 * in table size); the nightly reconcile pulling the full index that way
 * failed on 2026-11-04 ("Directory pagination failed", which also hid the
 * database error). Errors now surface as they are.
 */
export async function fetchAllRowsByKey<T extends Record<string, unknown>>(input: {
  table: string;
  columns: string;
  where: string;
  params?: unknown[];
  keys: [string, string];
  pageSize?: number;
}): Promise<T[]> {
  const sql = getSql();
  const pageSize = input.pageSize ?? 1000;
  const [first, second] = input.keys;
  const all: T[] = [];
  let after: [unknown, unknown] | null = null;
  while (true) {
    const params = [...(input.params ?? [])];
    let keyClause = "";
    if (after) {
      params.push(after[0], after[1]);
      keyClause = ` AND (${first}, ${second}) > ($${params.length - 1}, $${params.length})`;
    }
    params.push(pageSize);
    const rows = (await sql.query(
      `SELECT ${input.columns} FROM ${input.table}
        WHERE ${input.where}${keyClause}
        ORDER BY ${first}, ${second}
        LIMIT $${params.length}`,
      params,
      input.table,
    )) as T[];
    all.push(...rows);
    if (rows.length < pageSize) break;
    const last = rows[rows.length - 1];
    after = [last[first], last[second]];
  }
  return all;
}

export type EnrichmentHint = {
  summary?: string;
  summaryLength: number;
  serviceTimes?: string;
  location?: string;
  languages?: string[];
  hasSocial: boolean;
  dataRichnessScore: number;
};

export type ChurchIndexRow = {
  slug: string;
  name: string;
  description: string | null;
  spotify_playlist_ids: string[] | null;
  additional_playlists: string[] | null;
  logo: string | null;
  website: string | null;
  spotify_url: string | null;
  country: string | null;
  denomination: string | null;
  location: string | null;
  music_style: string[] | null;
  email: string | null;
  header_image: string | null;
  verified_at: string | null;
  last_researched: string | null;
  aliases: string[] | null;
  language: string | null;
  source_kind: ChurchConfig["sourceKind"] | null;
};

export type IndexEnrichmentHint = EnrichmentHint & {
  coverImageUrl?: string;
  logoImageUrl?: string;
  childrenMinistry?: boolean;
  youthMinistry?: boolean;
};

type ChurchIndexPageData = {
  currentPage: number;
  totalCount: number;
  totalPages: number;
  pageItems: ChurchDirectoryEntry[];
};

export type ChurchDirectoryFilterOption = {
  value: string;
  label: string;
  count: number;
};

export type ChurchDirectoryFilterOptions = {
  countries: ChurchDirectoryFilterOption[];
  languages: ChurchDirectoryFilterOption[];
};

type ChurchIndexQueryRow = ChurchIndexRow & {
  total_count?: number | string | bigint | null;
};

async function getEnrichmentMeta(): Promise<Map<string, IndexEnrichmentHint>> {
  if (isOfflinePublicBuild() || !hasServiceConfig()) return new Map();
  type EnrichmentMetaRow = {
    church_slug: string | null;
    enrichment_status: string | null;
    summary: string | null;
    service_times: Array<{ day: string; time: string }> | null;
    street_address: string | null;
    languages: string[] | null;
    instagram_url: string | null;
    facebook_url: string | null;
    youtube_url: string | null;
    children_ministry: boolean | null;
    youth_ministry: boolean | null;
    cover_image_url: string | null;
    logo_image_url: string | null;
  };
  // Total order (church_slug is near-unique, id breaks the few ties), so the
  // hints (and with them dataRichnessScore → directory ordering) are stable
  // run to run. Rows without a church_slug are skipped below anyway.
  const data = await fetchAllRowsByKey<EnrichmentMetaRow & { id: string }>({
    table: "church_enrichments",
    columns: "id, church_slug, enrichment_status, summary, service_times, street_address, languages, instagram_url, facebook_url, youtube_url, children_ministry, youth_ministry, cover_image_url, logo_image_url",
    where: "church_slug IS NOT NULL",
    keys: ["church_slug", "id"],
  });
  const map = new Map<string, IndexEnrichmentHint>();
  for (const row of data ?? []) {
    if (!row.church_slug) continue;
    const canonicalSlug = resolveCanonicalChurchSlug(row.church_slug);
    const summaryLength = (row.summary ?? "").length;
    const hasSocial = !!(row.instagram_url || row.facebook_url || row.youtube_url);
    const serviceTimes = getFirstServiceTimeLabel((row.service_times as Array<{ day: string; time: string }> | null) ?? []);
    const score = computeDataRichnessScore({
      summaryLength,
      hasServiceTimes: Boolean((row.service_times as unknown[])?.length),
      hasStreetAddress: Boolean(row.street_address),
      hasSocial,
    });
    const hint: IndexEnrichmentHint = {
      // AI-written summary only when verified; facts (service times, location,
      // socials, images) surface regardless of enrichment_status.
      summary: (row.enrichment_status === "complete" && summaryLength >= 40) ? normalizeDisplayText(row.summary as string) : undefined,
      summaryLength,
      serviceTimes,
      location: normalizeDisplayText(row.street_address as string | undefined),
      languages: row.languages ?? undefined,
      childrenMinistry: row.children_ministry ?? undefined,
      youthMinistry: row.youth_ministry ?? undefined,
      hasSocial,
      dataRichnessScore: score,
      coverImageUrl: rewriteLegacyMediaUrl(row.cover_image_url ?? undefined),
      logoImageUrl: rewriteLegacyMediaUrl(row.logo_image_url ?? undefined),
    };
    const existing = map.get(canonicalSlug);
    if (!existing || hint.dataRichnessScore > existing.dataRichnessScore || (
      hint.dataRichnessScore === existing.dataRichnessScore && row.church_slug === canonicalSlug
    )) {
      map.set(canonicalSlug, hint);
    }
  }
  return map;
}

export function mapEnrichmentMetaRow(row: {
  church_slug: string | null;
  enrichment_status?: string | null;
  summary: string | null;
  service_times: Array<{ day: string; time: string }> | null;
  street_address: string | null;
  languages: string[] | null;
  instagram_url: string | null;
  facebook_url: string | null;
  youtube_url: string | null;
  children_ministry?: boolean | null;
  youth_ministry?: boolean | null;
  cover_image_url: string | null;
  logo_image_url: string | null;
}): { slug: string; hint: IndexEnrichmentHint } | null {
  if (!row.church_slug) return null;
  const canonicalSlug = resolveCanonicalChurchSlug(row.church_slug);
  const summaryLength = (row.summary ?? "").length;
  const hasSocial = !!(row.instagram_url || row.facebook_url || row.youtube_url);
  const serviceTimes = getFirstServiceTimeLabel((row.service_times as Array<{ day: string; time: string }> | null) ?? []);
  const score = computeDataRichnessScore({
    summaryLength,
    hasServiceTimes: Boolean((row.service_times as unknown[])?.length),
    hasStreetAddress: Boolean(row.street_address),
    hasSocial,
  });

  return {
    slug: canonicalSlug,
    hint: {
      // AI-written summary only when verified; facts surface regardless.
      summary: (row.enrichment_status === "complete" && summaryLength >= 40) ? normalizeDisplayText(row.summary as string) : undefined,
      summaryLength,
      serviceTimes,
      location: normalizeDisplayText(row.street_address as string | undefined),
      languages: row.languages ?? undefined,
      childrenMinistry: row.children_ministry ?? undefined,
      youthMinistry: row.youth_ministry ?? undefined,
      hasSocial,
      dataRichnessScore: score,
      coverImageUrl: rewriteLegacyMediaUrl(row.cover_image_url ?? undefined),
      logoImageUrl: rewriteLegacyMediaUrl(row.logo_image_url ?? undefined),
    },
  };
}

async function getEnrichmentMetaForSlugs(slugs: string[]): Promise<Map<string, IndexEnrichmentHint>> {
  if (isOfflinePublicBuild() || !hasServiceConfig() || slugs.length === 0) return new Map();
  const sb = createAdminClient();
  type EnrichmentMetaRow = {
    church_slug: string | null;
    enrichment_status: string | null;
    summary: string | null;
    service_times: Array<{ day: string; time: string }> | null;
    street_address: string | null;
    languages: string[] | null;
    instagram_url: string | null;
    facebook_url: string | null;
    youtube_url: string | null;
    children_ministry: boolean | null;
    youth_ministry: boolean | null;
    cover_image_url: string | null;
    logo_image_url: string | null;
  };
  const lookupSlugs = Array.from(new Set(slugs.flatMap((slug) => getChurchSlugLookupCandidates(slug))));
  const { data } = await sb
    .from<EnrichmentMetaRow>("church_enrichments")
    .select("church_slug, enrichment_status, summary, service_times, street_address, languages, instagram_url, facebook_url, youtube_url, children_ministry, youth_ministry, cover_image_url, logo_image_url")
    .in("church_slug", lookupSlugs);

  const map = new Map<string, IndexEnrichmentHint>();
  for (const row of (data as EnrichmentMetaRow[] | null) ?? []) {
    const mapped = mapEnrichmentMetaRow(row);
    if (!mapped) continue;
    const existing = map.get(mapped.slug);
    if (!existing || mapped.hint.dataRichnessScore > existing.dataRichnessScore || (
      mapped.hint.dataRichnessScore === existing.dataRichnessScore && row.church_slug === mapped.slug
    )) {
      map.set(mapped.slug, mapped.hint);
    }
  }
  return map;
}

async function getChurchIndexRows(): Promise<ChurchIndexRow[]> {
  if (isOfflinePublicBuild() || !hasServiceConfig()) return [];
  // Name order through churches_status_name_slug_idx, as before.
  const rows = await fetchAllRowsByKey<ChurchIndexRow>({
    table: "churches",
    columns: "slug, name, description, spotify_playlist_ids, additional_playlists, logo, website, spotify_url, country, denomination, location, music_style, email, header_image, verified_at, last_researched, aliases, language, source_kind",
    where: "status = 'approved'",
    keys: ["name", "slug"],
  });
  return filterExplicitNonChurchRows(rows);
}

// Exported for scripts/backfill-facet-columns.ts: the backfill builds index
// records via this exact function so the materialized directory_score equals
// the runtime getDirectoryScore input (zero-drift).
export function mapChurchToIndexRecord(church: ChurchConfig, enrichmentHint?: IndexEnrichmentHint) {
  const normalizedChurch: ChurchConfig = {
    ...church,
    logo: rewriteLegacyMediaUrl(church.logo) || "",
    headerImage: rewriteLegacyMediaUrl(church.headerImage || enrichmentHint?.coverImageUrl),
  };
  const metrics = deriveChurchQuality(normalizedChurch);
  const resolvedDescription = resolveChurchPublicDescription({
    church: normalizedChurch,
    enrichmentSummary: enrichmentHint?.summary,
    enrichmentLocation: enrichmentHint?.location,
    languages: enrichmentHint?.languages,
  });
  const thumbnailUrl = resolveChurchPrimaryImage({
    headerImage: normalizedChurch.headerImage,
    coverImageUrl: enrichmentHint?.coverImageUrl,
  });
  const logoUrl = normalizedChurch.logo || enrichmentHint?.logoImageUrl;
  const display = deriveDisplayAssessment({
    description: resolvedDescription,
    enrichmentSummary: enrichmentHint?.summary,
    country: normalizedChurch.country,
    location: enrichmentHint?.location || normalizedChurch.location,
    serviceTimeLabel: enrichmentHint?.serviceTimes,
    websiteUrl: normalizedChurch.website,
    contactEmail: normalizedChurch.email,
    spotifyUrl: normalizedChurch.spotifyUrl,
    playlistCount: metrics.playlistCount,
    videoCount: 0,
    thumbnailUrl,
    logoUrl,
    headerImage: normalizedChurch.headerImage,
  });

  return {
    ...normalizedChurch,
    description: resolvedDescription,
    aliases: buildChurchAliases(normalizedChurch),
    ...metrics,
    ...display,
    songCount: 0,
    thumbnailUrl,
    logo: logoUrl,
    updatedAt: metrics.verifiedAt,
    enrichmentHint,
  };
}

export function mapChurchIndexRowToConfig(row: ChurchIndexRow, enrichmentHint?: IndexEnrichmentHint): ChurchConfig {
  return {
    slug: row.slug,
    name: row.name,
    description: row.description || "",
    spotifyPlaylistIds: row.spotify_playlist_ids || [],
    logo: rewriteLegacyMediaUrl(row.logo) || "",
    website: row.website || "",
    spotifyUrl: row.spotify_url || "",
    country: row.country || "",
    denomination: row.denomination || undefined,
    location: row.location || undefined,
    musicStyle: row.music_style || undefined,
    additionalPlaylists: row.additional_playlists || undefined,
    email: row.email || undefined,
    headerImage: rewriteLegacyMediaUrl(row.header_image || enrichmentHint?.coverImageUrl),
    verifiedAt: row.verified_at || undefined,
    lastResearched: row.last_researched || undefined,
    aliases: row.aliases || undefined,
    language: row.language || undefined,
    sourceKind: row.source_kind || undefined,
  };
}

function withDirectoryMatchReasons(church: ChurchDirectoryEntry, filters: ChurchDirectoryFilters): ChurchDirectoryEntry {
  const matchReasons = buildChurchMatchReasons(church, filters);
  return matchReasons.length > 0 ? { ...church, matchReasons } : church;
}

function getLocalChurchIndexPageData(filters: ChurchDirectoryFilters, requestedPage: number, pageSize: number): ChurchIndexPageData {
  const filtered = filterChurchDirectory(
    filterCanonicalChurchSlugRecords(getLocalChurchSnapshot()).map((church) => mapChurchToIndexRecord(church)),
    filters,
  );
  const page = paginateChurches(filtered, requestedPage, pageSize);
  return {
    ...page,
    pageItems: page.pageItems.map((church) => withDirectoryMatchReasons(church, filters)),
  };
}

function getChurchIndexExcludedSlugs(): string[] {
  return Array.from(new Set([
    ...getExplicitNonChurchSlugs(),
    ...getChurchSlugRedirectAliases(),
  ]));
}

function toCount(value: number | string | bigint | null | undefined): number {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number.parseInt(value, 10) || 0;
  return 0;
}

function normalizePage(page: number): number {
  return Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
}

function getSqlLikePatterns(values: string[]): string[] {
  return values.map((value) => `%${value}%`);
}

function buildChurchIndexWhereClause(filters: ChurchDirectoryFilters) {
  const params: unknown[] = [getChurchIndexExcludedSlugs()];
  const clauses = [
    "status = 'approved'",
    "NOT (slug IN (SELECT value FROM json_each($1)))",
  ];
  const trimmedQuery = filters.query?.trim() ?? "";

  if (trimmedQuery) {
    const pattern = `%${trimmedQuery}%`;
    params.push(pattern);
    const unicodeMatch = [...trimmedQuery].length >= 3;
    if (unicodeMatch) params.push(`"${trimmedQuery.replaceAll('"', '""')}"`);
    clauses.push(`(
          name LIKE $2
          OR description LIKE $2
          OR country LIKE $2
          OR location LIKE $2
          OR denomination LIKE $2
          OR (SELECT group_concat(value, ' ') FROM json_each(music_style)) LIKE $2
          OR (SELECT group_concat(value, ' ') FROM json_each(aliases)) LIKE $2
          ${unicodeMatch ? `OR rowid IN (SELECT rowid FROM churches_search WHERE churches_search MATCH $${params.length})` : ""}
        )`);
  }

  if (filters.styleSlug) {
    const filter = getStyleFilterBySlug(filters.styleSlug);
    if (filter) {
      params.push(getSqlLikePatterns(filter.match));
      clauses.push(`EXISTS (SELECT 1 FROM json_each($${params.length}) pattern WHERE (SELECT group_concat(value, ' ') FROM json_each(music_style)) LIKE pattern.value)`);
    }
  }

  if (filters.denominationSlug) {
    const filter = getDenominationFilterBySlug(filters.denominationSlug);
    if (filter) {
      params.push(getSqlLikePatterns(filter.match));
      clauses.push(`EXISTS (SELECT 1 FROM json_each($${params.length}) pattern WHERE denomination LIKE pattern.value)`);
    }
  }

  // Family from an interpreted search: any of its denominations OR its style signal.
  const family = getChurchFamily(filters.familySlug);
  if (family) {
    params.push(getSqlLikePatterns(family.denominationPatterns));
    const denominationIndex = params.length;
    params.push(getSqlLikePatterns(family.stylePatterns));
    const styleIndex = params.length;
    params.push(getSqlLikePatterns(family.excludePatterns));
    const excludeIndex = params.length;
    clauses.push(`(
      EXISTS (SELECT 1 FROM json_each($${denominationIndex}) pattern WHERE coalesce(denomination, '') LIKE pattern.value)
      OR EXISTS (SELECT 1 FROM json_each($${styleIndex}) pattern WHERE coalesce((SELECT group_concat(value, ' ') FROM json_each(music_style)), '') LIKE pattern.value)
    )`);
    clauses.push(`NOT EXISTS (SELECT 1 FROM json_each($${excludeIndex}) pattern WHERE coalesce(denomination, '') LIKE pattern.value OR coalesce(name, '') LIKE pattern.value)`);
  }

  // Name words from an interpreted search: every word must appear somewhere, in
  // the typed spelling or folded ("soderkyrkan" also as typed "söderkyrkan").
  for (const term of (filters.terms ?? []).slice(0, 5)) {
    const variants = Array.from(new Set([term, foldText(term)].filter((value) => value.length >= 2)));
    if (variants.length === 0) continue;
    params.push(getSqlLikePatterns(variants));
    const index = params.length;
    clauses.push(`EXISTS (SELECT 1 FROM json_each($${index}) pattern WHERE
      name LIKE pattern.value
      OR coalesce(location, '') LIKE pattern.value
      OR coalesce(country, '') LIKE pattern.value
      OR coalesce(denomination, '') LIKE pattern.value
      OR coalesce(description, '') LIKE pattern.value
      OR coalesce((SELECT group_concat(value, ' ') FROM json_each(aliases)), '') LIKE pattern.value
    )`);
  }

  if (filters.citySlug) {
    params.push(filters.citySlug);
    clauses.push(`city_slug = $${params.length}`);
  }

  if (filters.citySlugs?.length) {
    params.push(filters.citySlugs);
    clauses.push(`city_slug IN (SELECT value FROM json_each($${params.length}))`);
  }

  // Country facet: the facade resolves countrySlug → exact country string via
  // the SAME slugify over the small distinct-country set (zero-drift, no
  // country_slug column needed — only ~200 distinct countries).
  if (filters.country) {
    params.push(filters.country);
    clauses.push(`country = $${params.length}`);
  }

  // Browse parity: the old in-memory filterChurchDirectory hides
  // displayReady === false when there is no search query ("When browsing, hide
  // churches that aren't display-ready"). Search mode shows all, as before.
  if (!trimmedQuery && !filters.terms?.length) {
    clauses.push("directory_ready IS NOT FALSE");
  }

  if (filters.language) {
    params.push(getLanguageMatchValues(filters.language));
    const index = params.length;
    clauses.push(`(
      EXISTS (
        SELECT 1
        FROM json_each('[' || replace(replace(replace(json_quote(coalesce(language, '')), ',', '","'), ';', '","'), '/', '","') || ']') church_language
        WHERE lower(trim(church_language.value)) IN (SELECT value FROM json_each($${index}))
      )
      OR EXISTS (
        SELECT 1 FROM church_enrichments ce
        CROSS JOIN json_each(ce.languages) enrichment_language
        WHERE ce.church_slug = churches.slug
          AND lower(trim(enrichment_language.value)) IN (SELECT value FROM json_each($${index}))
      )
    )`);
  }

  if (filters.hasKids) {
    clauses.push(`EXISTS (
      SELECT 1 FROM church_enrichments ce
      WHERE ce.church_slug = churches.slug
        AND (ce.children_ministry = true OR ce.youth_ministry = true)
    )`);
  }

  if (filters.hasServiceTimes) {
    clauses.push(`EXISTS (
      SELECT 1 FROM church_enrichments ce
      WHERE ce.church_slug = churches.slug
        AND ce.service_times IS NOT NULL
        AND json_type(ce.service_times) = 'array'
        AND json_array_length(ce.service_times) > 0
    )`);
  }

  if (filters.hasMusic) {
    clauses.push(`(
      coalesce(json_array_length(spotify_playlist_ids), 0) + coalesce(json_array_length(additional_playlists), 0) > 0
      OR coalesce(spotify_url, '') <> ''
    )`);
  }

  return {
    sql: clauses.join("\n        AND "),
    params,
  };
}

/**
 * Page-rows query: drops `count(*) OVER()` to avoid full-table sort spill.
 * The total count is fetched separately (and cached) — see `getChurchIndexTotalCountCached`.
 * On cold isolate, this query now uses index-only scans + early LIMIT instead of
 * materializing all matching rows in memory before pagination.
 */
async function fetchChurchIndexPageRows(filters: ChurchDirectoryFilters, currentPage: number, pageSize: number): Promise<ChurchIndexQueryRow[]> {
  const sql = getSql();
  const offset = (currentPage - 1) * pageSize;
  const trimmedQuery = filters.query?.trim() ?? "";
  const where = buildChurchIndexWhereClause(filters);
  const exactPattern = trimmedQuery;
  const prefixPattern = `${trimmedQuery}%`;

  if (trimmedQuery) {
    return (await sql.query(`
      SELECT
        slug, name, description, spotify_playlist_ids, additional_playlists, logo, website, spotify_url,
        country, denomination, location, music_style, email, header_image, verified_at, last_researched,
        aliases, language, source_kind
      FROM churches
      WHERE ${where.sql}
      ORDER BY
        CASE
          WHEN name LIKE $${where.params.length + 1} THEN 110
          WHEN name LIKE $${where.params.length + 2} THEN 100
          WHEN location LIKE $${where.params.length + 1} THEN 95
          WHEN location LIKE $${where.params.length + 2} THEN 85
          WHEN name LIKE $2 THEN 70
          WHEN location LIKE $2 THEN 60
          WHEN country LIKE $${where.params.length + 1} THEN 45
          WHEN country LIKE $${where.params.length + 2} THEN 35
          WHEN country LIKE $2 THEN 30
          ELSE 10
        END DESC,
        CASE
          WHEN coalesce(json_array_length(spotify_playlist_ids), 0) + coalesce(json_array_length(additional_playlists), 0) > 0
            OR coalesce(spotify_url, '') <> ''
          THEN 1 ELSE 0
        END DESC,
        name ASC
      LIMIT $${where.params.length + 3}
      OFFSET $${where.params.length + 4}
    `, [...where.params, exactPattern, prefixPattern, pageSize, offset])) as ChurchIndexQueryRow[];
  }

  return (await sql.query(`
    SELECT
      slug, name, description, spotify_playlist_ids, additional_playlists, logo, website, spotify_url,
      country, denomination, location, music_style, email, header_image, verified_at, last_researched,
      aliases, language, source_kind
    FROM churches
    WHERE ${where.sql}
    -- Browse parity (locked): directory_rank is the global snapshot rank
    -- assigned by the EXACT JS browse comparator (compareDirectoryEntries) in
    -- scripts/backfill-facet-columns.ts. Ordering by it reproduces the old
    -- in-memory order byte-for-byte with zero SQL-collation / playlistCount
    -- drift. NULL rank (un-reconciled new row) sinks last. slug is only a
    -- deterministic tiebreak for rare stale/duplicate ranks.
    ORDER BY directory_rank ASC NULLS LAST, slug ASC
    LIMIT $${where.params.length + 1}
    OFFSET $${where.params.length + 2}
  `, [...where.params, pageSize, offset])) as ChurchIndexQueryRow[];
}

export async function fetchChurchIndexTotalCount(filters: ChurchDirectoryFilters): Promise<number> {
  const sql = getSql();
  const where = buildChurchIndexWhereClause(filters);

  const rows = (await sql.query(`
    SELECT count(*) AS count
    FROM churches
    WHERE ${where.sql}
  `, where.params)) as Array<{ count: number | string | bigint }>;
  return toCount(rows[0]?.count);
}

function sortDirectoryFilterOptions(options: ChurchDirectoryFilterOption[]): ChurchDirectoryFilterOption[] {
  return options.sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));
}

function getLocalChurchDirectoryFilterOptions(filters: ChurchDirectoryFilters): ChurchDirectoryFilterOptions {
  const churches = filterCanonicalChurchSlugRecords(getLocalChurchSnapshot())
    .map((church) => mapChurchToIndexRecord(church));
  const countryMatches = filterChurchDirectory(churches, {
    ...filters,
    country: undefined,
    countrySlug: undefined,
  });
  const languageMatches = filterChurchDirectory(churches, {
    ...filters,
    language: undefined,
  });

  const countryCounts = new Map<string, number>();
  for (const church of countryMatches) {
    if (!church.country) continue;
    countryCounts.set(church.country, (countryCounts.get(church.country) ?? 0) + 1);
  }

  const languageChurches = new Map<string, Set<string>>();
  for (const church of languageMatches) {
    const labels = new Set(
      [
        church.language,
        ...(church.enrichmentHint?.languages ?? []),
      ]
        .filter((value): value is string => Boolean(value))
        .flatMap(splitLanguageValues)
        .map(formatLanguageLabel)
        .filter(Boolean),
    );
    for (const label of labels) {
      const slugs = languageChurches.get(label) ?? new Set<string>();
      slugs.add(church.slug);
      languageChurches.set(label, slugs);
    }
  }

  return {
    countries: sortDirectoryFilterOptions([...countryCounts.entries()].map(([country, count]) => ({
      value: country,
      label: country,
      count,
    }))),
    languages: sortDirectoryFilterOptions([...languageChurches.entries()].map(([label, slugs]) => ({
      value: label,
      label,
      count: slugs.size,
    }))),
  };
}

function buildCanonicalLanguageSql(params: unknown[]): string {
  const clauses = getKnownLanguageDefinitions().map((definition) => {
    params.push(definition.values);
    const valuesIndex = params.length;
    params.push(definition.label);
    const labelIndex = params.length;
    return `WHEN lower(trim(raw_language)) IN (SELECT value FROM json_each($${valuesIndex})) THEN $${labelIndex}`;
  });

  return `CASE
      ${clauses.join("\n      ")}
      ELSE upper(substr(trim(raw_language), 1, 1)) || lower(substr(trim(raw_language), 2))
    END`;
}

async function fetchChurchDirectoryFilterOptions(filters: ChurchDirectoryFilters): Promise<ChurchDirectoryFilterOptions> {
  const sql = getSql();
  const countryWhere = buildChurchIndexWhereClause({
    ...filters,
    country: undefined,
    countrySlug: undefined,
  });
  const languageWhere = buildChurchIndexWhereClause({
    ...filters,
    language: undefined,
  });
  const languageParams = [...languageWhere.params];
  const canonicalLanguageSql = buildCanonicalLanguageSql(languageParams);

  const [rawCountryRows, rawLanguageRows] = await Promise.all([
    sql.query(`
      SELECT country AS label, count(*) AS count
      FROM churches
      WHERE ${countryWhere.sql}
        AND country <> ''
      GROUP BY country
      ORDER BY count DESC, country ASC
    `, countryWhere.params),
    sql.query(`
      WITH eligible AS (
        SELECT slug, language
        FROM churches
        WHERE ${languageWhere.sql}
      ),
      language_values AS (
        SELECT eligible.slug, primary_language.value AS raw_language
        FROM eligible
        CROSS JOIN json_each('[' || replace(replace(replace(json_quote(coalesce(eligible.language, '')), ',', '","'), ';', '","'), '/', '","') || ']') primary_language

        UNION ALL

        SELECT eligible.slug, enrichment_language.value AS raw_language
        FROM eligible
        JOIN church_enrichments ce ON ce.church_slug = eligible.slug
        CROSS JOIN json_each(ce.languages) enrichment_language
      ),
      canonical_languages AS (
        SELECT slug, ${canonicalLanguageSql} AS label
        FROM language_values
        WHERE trim(raw_language) <> ''
      )
      SELECT label, count(DISTINCT slug) AS count
      FROM canonical_languages
      GROUP BY label
      ORDER BY count DESC, label ASC
    `, languageParams),
  ]);
  const countryRows = rawCountryRows as unknown as Array<{ label: string; count: number | string | bigint }>;
  const languageRows = rawLanguageRows as unknown as Array<{ label: string; count: number | string | bigint }>;

  return {
    countries: countryRows.map((row) => ({
      value: row.label,
      label: row.label,
      count: toCount(row.count),
    })),
    languages: languageRows.map((row) => ({
      value: row.label,
      label: row.label,
      count: toCount(row.count),
    })),
  };
}

/**
 * Related-link facets over a facet subset, computed in SQL instead of by
 * pulling the full index and running getCountryLinks/getStyleLinks/
 * getDenominationLinks in JS. Parity is byte-for-byte:
 *
 *  - style/denom: ONE aggregate scan of the subset, one count(*) FILTER per
 *    STYLE_FILTERS / DENOMINATION_FILTERS entry. The FILTER predicate is the
 *    exact matchesStyle / matchesDenomination logic (`value.toLowerCase()
 *    .includes(candidate)` → `position(candidate in lower(value)) > 0`,
 *    candidates already lowercase). The .filter(count>0).sort(count DESC ||
 *    label.localeCompare).slice(limit) tail mirrors the JS builders exactly.
 *  - country: GROUP BY country over the subset, then slugify in JS (same
 *    slugify) and merge — distinct country strings collapsing to one slug is
 *    effectively impossible in clean data; on collision the higher-count /
 *    alphabetically-first country wins (deterministic; parity test guards).
 *
 * `filters` is the facet predicate in BROWSE mode (no query) so the
 * directory_ready exclusion applies, matching the page's own list.
 */
export type FacetRelatedLinks = {
  country: FacetLink[];
  city: FacetLink[];
  style: FacetLink[];
  denomination: FacetLink[];
};

function sortFacetLinks(links: FacetLink[]): FacetLink[] {
  return [...links].sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));
}

export async function fetchFacetRelatedLinks(
  filters: ChurchDirectoryFilters,
  limits?: { country?: number; city?: number; style?: number; denomination?: number },
): Promise<FacetRelatedLinks> {
  const sql = getSql();
  const where = buildChurchIndexWhereClause(filters);
  const params: unknown[] = [...where.params];

  const styleExprs = STYLE_FILTERS.map((f) => {
    const ors = f.match.map((cand) => {
      params.push(cand.toLowerCase());
      return `instr(lower(ms.value), $${params.length}) > 0`;
    });
    return `count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM json_each(music_style) ms
      WHERE ${ors.join(" OR ")}
    ))`;
  });
  const denomExprs = DENOMINATION_FILTERS.map((f) => {
    const ors = f.match.map((cand) => {
      params.push(cand.toLowerCase());
      return `instr(lower(denomination), $${params.length}) > 0`;
    });
    return `count(*) FILTER (WHERE denomination IS NOT NULL AND (${ors.join(" OR ")}))`;
  });

  const aggSelect = [
    ...styleExprs.map((e, i) => `${e} AS s${i}`),
    ...denomExprs.map((e, i) => `${e} AS d${i}`),
  ].join(",\n    ");

  const [aggRow] = (await sql.query(
    `SELECT ${aggSelect} FROM churches WHERE ${where.sql}`,
    params,
  )) as Array<Record<string, number>>;

  const style = sortFacetLinks(
    STYLE_FILTERS.map((f, i) => ({
      slug: f.slug,
      label: f.seoLabel,
      href: `/church/style/${f.slug}`,
      count: aggRow?.[`s${i}`] ?? 0,
    })).filter((l) => l.count > 0),
  );
  const denomination = sortFacetLinks(
    DENOMINATION_FILTERS.map((f, i) => ({
      slug: f.slug,
      label: f.label,
      href: `/church/denomination/${f.slug}`,
      count: aggRow?.[`d${i}`] ?? 0,
    })).filter((l) => l.count > 0),
  );

  const countryRows = (await sql.query(
    `SELECT country, count(*) AS count
     FROM churches
     WHERE ${where.sql} AND coalesce(country, '') <> ''
     GROUP BY country`,
    where.params,
  )) as Array<{ country: string; count: number }>;
  const bySlug = new Map<string, { label: string; count: number; topCountry: string; topCount: number }>();
  for (const r of countryRows) {
    const slug = slugify(r.country);
    if (!slug) continue;
    const entry = bySlug.get(slug);
    if (!entry) {
      bySlug.set(slug, { label: r.country, count: r.count, topCountry: r.country, topCount: r.count });
    } else {
      entry.count += r.count;
      // Collision-only determinism: highest-count country wins the label,
      // alphabetical on tie. No-collision case → label === r.country (= JS).
      if (r.count > entry.topCount || (r.count === entry.topCount && r.country < entry.topCountry)) {
        entry.topCount = r.count;
        entry.topCountry = r.country;
        entry.label = r.country;
      }
    }
  }
  const country = sortFacetLinks(
    [...bySlug.entries()].map(([slug, v]) => ({
      slug,
      label: v.label,
      href: `/church/country/${slug}`,
      count: v.count,
    })),
  );

  // City links: city_slug is materialized; the label is extractCity(location)
  // of a representative row. getCityLinks labels with the FIRST-SEEN extracted
  // city while iterating the browse-ordered array, i.e. the top-ranked
  // church's spelling — so sample in the same order (directory_rank, slug),
  // not alphabetically, or label spellings diverge ("Saint Denis" vs
  // "Saint-Denis") whenever churches write the city differently.
  const cityRows = (await sql.query(
    `WITH ranked AS (
       SELECT city_slug, location,
         count(*) OVER (PARTITION BY city_slug) AS count,
         row_number() OVER (PARTITION BY city_slug ORDER BY directory_rank ASC NULLS LAST, slug ASC) AS position
       FROM churches
       WHERE ${where.sql} AND city_slug IS NOT NULL AND city_slug <> ''
     ) SELECT city_slug, count, location AS sample_location FROM ranked WHERE position = 1`,
    where.params,
  )) as Array<{ city_slug: string; count: number; sample_location: string | null }>;
  const city = sortFacetLinks(
    cityRows
      .map((r) => ({
        slug: r.city_slug,
        label: extractCity(r.sample_location ?? undefined) ?? "",
        href: `/church/city/${r.city_slug}`,
        count: r.count,
      }))
      .filter((l) => l.label),
  );

  const cap = (links: FacetLink[], n?: number) =>
    typeof n === "number" ? links.slice(0, n) : links;
  return {
    country: cap(country, limits?.country),
    city: cap(city, limits?.city),
    style: cap(style, limits?.style),
    denomination: cap(denomination, limits?.denomination),
  };
}

// Full facet sets (every country/city/style/denomination with >0 approved
// churches, count-sorted) for the facet-index hub pages at /church/{kind} and
// the sitemap. Read from the nightly precomputed set; computed live (the
// whole-directory aggregate) only when that is missing. A failed read throws
// rather than caching empty facets for an hour. 1h TTL, CHURCH_INDEX_TAG.
export const getAllChurchFacetLinks = unstable_cache(
  async (): Promise<FacetRelatedLinks> => {
    if (isOfflinePublicBuild() || !hasServiceConfig()) {
      return { country: [], city: [], style: [], denomination: [] };
    }
    return (await readFacetData("all", ""))?.links ?? (await fetchFacetRelatedLinks({}));
  },
  ["all-church-facet-links-v1"],
  { revalidate: 3600, tags: [CHURCH_INDEX_TAG] },
);

/**
 * Cached count query — keyed on filter shape via the function args.
 * 1h TTL; invalidates with CHURCH_INDEX_TAG when an admin action fires
 * `revalidateChurchChange()` or `revalidatePublicChurchContent()` in src/lib/content.ts.
 */
// Places for search interpretation (resolve-place.ts). One list per initial
// letter, most churches first, cached for a day: typos are matched in code
// against the folded city name, since slugs keep no diacritics ("g-teborg").
function localSearchCitiesByInitial(initial: string): PlaceCandidate[] {
  const counts = new Map<string, PlaceCandidate>();
  for (const church of getLocalChurchSnapshot()) {
    const city = extractCity(church.location);
    const citySlug = city ? slugify(city) : "";
    if (!city || !citySlug.startsWith(initial)) continue;
    const key = `${citySlug}|${church.country ?? ""}`;
    const current = counts.get(key) ?? { citySlug, label: city, country: church.country ?? null, churchCount: 0 };
    current.churchCount += 1;
    counts.set(key, current);
  }
  return [...counts.values()].sort((a, b) => b.churchCount - a.churchCount);
}

async function fetchSearchCitiesByInitial(initial: string): Promise<PlaceCandidate[]> {
  if (isOfflinePublicBuild() || !hasServiceConfig()) return localSearchCitiesByInitial(initial);
  try {
    return await querySearchCitiesByInitial(initial);
  } catch (error) {
    console.error("[church-search] city lookup failed, using local snapshot", error instanceof Error ? error.message : error);
    return localSearchCitiesByInitial(initial);
  }
}

async function querySearchCitiesByInitial(initial: string): Promise<PlaceCandidate[]> {
  const sql = getSql();
  const rows = (await sql.query(
    `SELECT city_slug, max(location) AS location, country, count(*) AS church_count
       FROM churches
      WHERE status = 'approved' AND city_slug LIKE $1
      GROUP BY city_slug, country
      ORDER BY church_count DESC
      LIMIT 3000`,
    [`${initial}%`],
  )) as Array<{ city_slug: string; location: string | null; country: string | null; church_count: number | string }>;
  return rows.map((row) => ({
    citySlug: row.city_slug,
    label: extractCity(row.location ?? undefined) ?? row.location ?? row.city_slug,
    country: row.country,
    churchCount: toCount(row.church_count),
  }));
}

function localSearchCountries(): CountryCandidate[] {
  const counts = new Map<string, number>();
  for (const church of getLocalChurchSnapshot()) {
    if (church.country) counts.set(church.country, (counts.get(church.country) ?? 0) + 1);
  }
  return [...counts.entries()].map(([country, churchCount]) => ({ country, churchCount }));
}

async function fetchSearchCountries(): Promise<CountryCandidate[]> {
  if (isOfflinePublicBuild() || !hasServiceConfig()) return localSearchCountries();
  try {
    return await querySearchCountries();
  } catch (error) {
    console.error("[church-search] country lookup failed, using local snapshot", error instanceof Error ? error.message : error);
    return localSearchCountries();
  }
}

async function querySearchCountries(): Promise<CountryCandidate[]> {
  const sql = getSql();
  const rows = (await sql.query(
    `SELECT country, count(*) AS church_count FROM churches
      WHERE status = 'approved' AND country IS NOT NULL AND country <> ''
      GROUP BY country`,
    [],
  )) as Array<{ country: string; church_count: number | string }>;
  return rows.map((row) => ({ country: row.country, churchCount: toCount(row.church_count) }));
}

export const getSearchCitiesByInitial = unstable_cache(fetchSearchCitiesByInitial, ["search-cities-by-initial-v1"], {
  revalidate: 86_400,
  tags: [CHURCH_INDEX_TAG],
});

export const getSearchCountries = unstable_cache(fetchSearchCountries, ["search-countries-v1"], {
  revalidate: 86_400,
  tags: [CHURCH_INDEX_TAG],
});

/** How many directory churches match these filters (cached like the /church page count). */
export async function getChurchSearchCount(filters: ChurchDirectoryFilters): Promise<number> {
  if (isOfflinePublicBuild() || !hasServiceConfig()) {
    return getLocalChurchIndexPageData(filters, 1, 1).totalCount;
  }
  return getChurchIndexTotalCountCached(filters);
}

const getChurchIndexTotalCountCached = unstable_cache(
  async (filters: ChurchDirectoryFilters): Promise<number> => fetchChurchIndexTotalCount(filters),
  ["church-index-total-count-v1"],
  { revalidate: 3600, tags: [CHURCH_INDEX_TAG] }
);

const getChurchDirectoryFilterOptionsCached = unstable_cache(
  async (filters: ChurchDirectoryFilters): Promise<ChurchDirectoryFilterOptions> => (
    fetchChurchDirectoryFilterOptions(filters)
  ),
  ["church-directory-filter-options-v1"],
  { revalidate: 3600, tags: [CHURCH_INDEX_TAG] },
);

export async function getChurchDirectoryFilterOptions(
  filters: ChurchDirectoryFilters,
): Promise<ChurchDirectoryFilterOptions> {
  if (isOfflinePublicBuild() || !hasServiceConfig()) {
    return getLocalChurchDirectoryFilterOptions(filters);
  }

  try {
    return await getChurchDirectoryFilterOptionsCached(filters);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[church-directory-filter-options] Falling back to local snapshot: ${detail}`);
    return getLocalChurchDirectoryFilterOptions(filters);
  }
}

export async function getChurchIndexPageData(input: {
  query?: string;
  filters?: Omit<ChurchDirectoryFilters, "query">;
  page: number;
  pageSize: number;
  /** A precomputed total for exactly these filters (facet pages); skips the count query. */
  knownTotalCount?: number;
}): Promise<ChurchIndexPageData> {
  const filters: ChurchDirectoryFilters = {
    ...(input.filters ?? {}),
    query: input.query?.trim().slice(0, 80) ?? "",
  };
  const requestedPage = normalizePage(input.page);

  if (isOfflinePublicBuild() || !hasServiceConfig()) {
    return getLocalChurchIndexPageData(filters, requestedPage, input.pageSize);
  }

  try {
    // Page rows + total count run in parallel. Count is cached via
    // `getChurchIndexTotalCountCached` so most hits skip the DB entirely.
    const [firstRows, totalCount] = await Promise.all([
      fetchChurchIndexPageRows(filters, requestedPage, input.pageSize),
      input.knownTotalCount ?? getChurchIndexTotalCountCached(filters),
    ]);
    const totalPages = Math.max(1, Math.ceil(totalCount / input.pageSize));
    const currentPage = Math.min(requestedPage, totalPages);
    const rows = currentPage === requestedPage ? firstRows : await fetchChurchIndexPageRows(filters, currentPage, input.pageSize);
    const filteredRows = filterExplicitNonChurchRows(filterCanonicalChurchSlugRecords(rows));
    const enrichmentMeta = await getEnrichmentMetaForSlugs(filteredRows.map((row) => row.slug));
    const pageItems = filteredRows.map((row) => {
      const enrichmentHint = enrichmentMeta.get(row.slug);
      return withDirectoryMatchReasons(
        mapChurchToIndexRecord(mapChurchIndexRowToConfig(row, enrichmentHint), enrichmentHint),
        filters,
      );
    });

    return {
      currentPage,
      totalCount,
      totalPages,
      pageItems,
    };
  } catch (error) {
    // No snapshot fallback here: the bundled snapshot is a few thousand
    // churches from build time, and a listing rendered from it answers 200, so
    // the worker's edge cache kept it for a day (seen on 2026-11-04 when D1
    // was overloaded). An error is not cached; the next request reads live.
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[church-index-page] Database read failed: ${detail}`);
    throw error;
  }
}

// Distinct approved countries (~200 rows, well under 2 MB) cached cross-isolate
// so countrySlug → exact country resolves without scanning the full index.
// SAME slugify as the old getCountryLabelFromSlug, so zero-drift.
const _getDistinctCountries = unstable_cache(
  async (): Promise<string[]> => {
    const sql = getSql();
    const rows = (await sql.query(
      `SELECT DISTINCT country FROM churches
       WHERE status = 'approved' AND coalesce(country, '') <> ''`,
    )) as Array<{ country: string }>;
    return rows.map((r) => r.country);
  },
  ["distinct-countries-v1"],
  { revalidate: CHURCH_INDEX_CACHE_SECONDS, tags: [CHURCH_INDEX_TAG] },
);

async function resolveCountryFromSlug(countrySlug: string): Promise<string | undefined> {
  const countries = await _getDistinctCountries();
  return countries.find((c) => slugify(c) === countrySlug);
}

async function resolveCityLabelFromSlug(citySlug: string): Promise<string | undefined> {
  const sql = getSql();
  const rows = (await sql.query(
    `SELECT location FROM churches
     WHERE status = 'approved' AND city_slug = $1 AND directory_ready IS NOT FALSE
     LIMIT 1`,
    [citySlug],
  )) as Array<{ location: string | null }>;
  if (rows.length === 0) return undefined;
  return extractCity(rows[0]?.location ?? undefined);
}

export type FacetKind = "city" | "country" | "style" | "denomination";

export type ChurchFacetPageData = {
  pageItems: ChurchDirectoryEntry[];
  currentPage: number;
  totalCount: number;
  totalPages: number;
  label: string;
  relatedLinks: FacetRelatedLinks;
  breadcrumbCountry: FacetLink | null;
};

// Single public entry point for the four facet pages. Encapsulates the
// filter/label resolution, the (reused, parity-proven) paginated index path,
// and the SQL related-links — so pages never touch SQL internals or pull the
// full index. Returns null when the slug doesn't resolve → page calls
// notFound() FAST (no slow full-scan path → no 503).
export async function getChurchFacetPageData(input: {
  kind: FacetKind;
  slug: string;
  page: number;
  pageSize: number;
}): Promise<ChurchFacetPageData | null> {
  const { kind, slug } = input;
  let filters: ChurchDirectoryFilters;
  let label: string;

  if (kind === "city") {
    const cityLabel = await resolveCityLabelFromSlug(slug);
    if (!cityLabel) return null;
    filters = { citySlug: slug };
    label = cityLabel;
  } else if (kind === "country") {
    const country = await resolveCountryFromSlug(slug);
    if (!country) return null;
    filters = { country };
    label = country;
  } else if (kind === "style") {
    const filter = getStyleFilterBySlug(slug);
    if (!filter) return null;
    filters = { styleSlug: slug };
    label = filter.seoLabel;
  } else {
    const filter = getDenominationFilterBySlug(slug);
    if (!filter) return null;
    filters = { denominationSlug: slug };
    label = filter.label;
  }

  // Country, style and denomination links and totals are aggregates over
  // thousands of churches: read the nightly precomputed set
  // (src/lib/facet-links.ts) and compute live only when it is missing. City
  // pages are bounded by the city (idx_churches_status_city_slug) and stay live.
  const precomputed = kind === "city" ? null : await readFacetData(kind, slug);

  const [pageData, relatedLinks] = await Promise.all([
    getChurchIndexPageData({
      filters,
      page: input.page,
      pageSize: input.pageSize,
      knownTotalCount: precomputed?.total,
    }),
    precomputed?.links ?? fetchFacetRelatedLinks(filters, FACET_RELATED_LIMITS[kind]),
  ]);

  if (pageData.totalCount === 0) return null;

  const breadcrumbCountry =
    kind === "city" && relatedLinks.country.length === 1 ? relatedLinks.country[0] : null;

  return { ...pageData, label, relatedLinks, breadcrumbCountry };
}

// Exported for scripts/backfill-facet-columns.ts: the backfill ranks the
// EXACT array this returns (same enrichment-meta dedup, same mappers) so
// directory_rank/score/city_slug cannot drift from the runtime old path.
export async function _getChurchIndexData({ strict = false } = {}) {
  if (isOfflinePublicBuild() || !hasServiceConfig()) {
    if (strict) throw new Error("Database unavailable for directory reconciliation");
    return filterCanonicalChurchSlugRecords(getLocalChurchSnapshot()).map((church) => mapChurchToIndexRecord(church));
  }

  try {
    const [rows, enrichmentMeta] = await Promise.all([
      getChurchIndexRows(),
      getEnrichmentMeta(),
    ]);

    if (rows.length === 0) {
      if (strict) throw new Error("Database returned no churches for reconciliation");
      console.error("[church-index] Falling back to local snapshot: public query returned 0 churches");
      return filterCanonicalChurchSlugRecords(getLocalChurchSnapshot()).map((church) => mapChurchToIndexRecord(church));
    }

    const churches = filterCanonicalChurchSlugRecords(rows).map((row) => {
      const enrichmentHint = enrichmentMeta.get(row.slug);
      return mapChurchToIndexRecord(mapChurchIndexRowToConfig(row, enrichmentHint), enrichmentHint);
    });

    if (churches.length === 0) {
      if (strict) throw new Error("Canonical directory is empty");
      console.error("[church-index] Falling back to local snapshot: mapped church index was empty");
      return filterCanonicalChurchSlugRecords(getLocalChurchSnapshot()).map((church) => mapChurchToIndexRecord(church));
    }

    return churches;
  } catch (error) {
    if (strict) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[church-index] Falling back to local snapshot: ${detail}`);
    return filterCanonicalChurchSlugRecords(getLocalChurchSnapshot()).map((church) => mapChurchToIndexRecord(church));
  }
}

function buildChurchIndexSummaryLookup(
  churches: Array<{ slug: string; name: string; logo?: string; country: string }>,
): Map<string, ChurchIndexSummary> {
  return new Map(
    churches.map((church) => [
      church.slug,
      {
        slug: church.slug,
        name: church.name,
        logo: church.logo,
        country: church.country,
      },
    ]),
  );
}

// R2-backed cross-isolate cache. Without this, every fresh Cloudflare Worker
// isolate re-pulls all 79k churches + enrichments (~70 MB) since the
// module-level cache below only lives in a single isolate's memory. Egress
// blew up to 1.5 TB/month before this was added. Invalidated by
// revalidateTag(CHURCH_INDEX_TAG) (cron sync + admin actions).
//
// NOTE: facet/sitemap hot paths no longer call this — they use the
// materialized city_slug/directory_score columns + paginated queries. This
// remains for the search path; the prior module-cache revert was discarded.
const _getChurchIndexDataFromBackend = unstable_cache(
  async () => _getChurchIndexData(),
  ["church-index-data-v1"],
  { revalidate: CHURCH_INDEX_CACHE_SECONDS, tags: [CHURCH_INDEX_TAG] },
);

export async function getChurchIndexData() {
  if (churchIndexDataCache && churchIndexDataCache.expiresAt > Date.now()) {
    return churchIndexDataCache.value;
  }

  if (!churchIndexDataPromise) {
    churchIndexDataPromise = _getChurchIndexDataFromBackend()
      .then((value) => {
        const expiresAt = Date.now() + CHURCH_INDEX_CACHE_SECONDS * 1000;
        churchIndexDataCache = { value, expiresAt };
        churchIndexSummaryCache = {
          value: buildChurchIndexSummaryLookup(value),
          expiresAt,
        };
        return value;
      })
      .finally(() => {
        churchIndexDataPromise = null;
      });
  }

  return churchIndexDataPromise;
}

/**
 * Name, logo and country for a handful of churches (the vote top list), mapped
 * exactly like directory rows. One primary-key lookup per slug: the route used
 * to pull the whole church index (~70 MB through OFFSET pages) into a cold
 * isolate to show at most 20 churches.
 */
export async function getChurchIndexSummariesBySlugs(slugs: string[]): Promise<Map<string, ChurchIndexSummary>> {
  if (slugs.length === 0) return new Map();
  if (isOfflinePublicBuild() || !hasServiceConfig()) return getChurchIndexSummaryLookup();
  const rows = (await getSql().query(`
    SELECT c.slug, c.name, c.description, c.spotify_playlist_ids, c.additional_playlists, c.logo, c.website,
           c.spotify_url, c.country, c.denomination, c.location, c.music_style, c.email, c.header_image,
           c.verified_at, c.last_researched, c.aliases, c.language, c.source_kind
      FROM (SELECT DISTINCT value AS slug FROM json_each($1)) AS wanted
      CROSS JOIN churches c ON c.slug = wanted.slug
     WHERE c.status = 'approved'
       AND NOT (c.slug IN (SELECT value FROM json_each($2)))
  `, [slugs, getChurchIndexExcludedSlugs()])) as ChurchIndexQueryRow[];
  const filtered = filterExplicitNonChurchRows(filterCanonicalChurchSlugRecords(rows));
  const meta = await getEnrichmentMetaForSlugs(filtered.map((row) => row.slug));
  return buildChurchIndexSummaryLookup(filtered.map((row) => {
    const hint = meta.get(row.slug);
    return mapChurchToIndexRecord(mapChurchIndexRowToConfig(row, hint), hint);
  }));
}

export async function getChurchIndexSummaryLookup(): Promise<Map<string, ChurchIndexSummary>> {
  if (churchIndexSummaryCache && churchIndexSummaryCache.expiresAt > Date.now()) {
    return churchIndexSummaryCache.value;
  }

  if (churchIndexDataCache && churchIndexDataCache.expiresAt > Date.now()) {
    const value = buildChurchIndexSummaryLookup(churchIndexDataCache.value);
    churchIndexSummaryCache = {
      value,
      expiresAt: churchIndexDataCache.expiresAt,
    };
    return value;
  }

  if (!churchIndexSummaryPromise) {
    churchIndexSummaryPromise = getChurchIndexData()
      .then((churches) => {
        const expiresAt = Date.now() + CHURCH_INDEX_CACHE_SECONDS * 1000;
        const value = buildChurchIndexSummaryLookup(churches);
        churchIndexSummaryCache = { value, expiresAt };
        return value;
      })
      .finally(() => {
        churchIndexSummaryPromise = null;
      });
  }

  return churchIndexSummaryPromise;
}

// An invited editor can maintain a page without claiming ownership on behalf of the church.
const getClaimedChurchSlugList = unstable_cache(
  async (): Promise<string[]> => {
    if (!hasServiceConfig()) return [];
    try {
      const client = createAdminClient();
      const { data } = await client
        .from<{ church_slug: string }>('church_memberships')
        .select('church_slug')
        .eq('role', 'owner')
        .eq('status', 'active');
      return ((data as Array<{ church_slug: string }> | null) ?? []).map((row) => row.church_slug);
    } catch {
      return [];
    }
  },
  ["claimed-church-slugs-v2"],
  { revalidate: CHURCH_CLAIM_STATUS_SECONDS, tags: [CHURCH_CLAIM_STATUS_TAG] },
);

export function revalidateChurchClaimStatus(): void {
  revalidateTag(CHURCH_CLAIM_STATUS_TAG, "max");
}

export async function checkChurchClaimed(slug: string): Promise<boolean> {
  if (!hasServiceConfig()) return false;
  const claimedSlugs = await getClaimedChurchSlugList();
  return claimedSlugs.includes(slug);
}

export async function getClaimedChurchSlugs(): Promise<Set<string>> {
  return new Set(await getClaimedChurchSlugList());
}

export async function getChurchProfileScore(slug: string) {
  const [church, enrichment, edits, isClaimed] = await Promise.all([
    getChurchBySlugAsync(slug),
    getChurchEnrichment(slug),
    getApprovedProfileEditsForChurch(slug),
    checkChurchClaimed(slug),
  ]);
  if (!church) {
    const mergedProfile = buildMergedProfile(enrichment, edits);
    return { profileScore: calculateProfileScore({ isClaimed, mergedData: mergedProfile }), mergedProfile };
  }
  return buildChurchPageProfile({ church, enrichment, edits, isClaimed });
}
