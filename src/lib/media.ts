const LEGACY_STORAGE_PREFIX = "/storage/v1/object/public/church-assets/";

const MEDIA_BASE_URL = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL || "https://media.gospelchannel.com").replace(/\/$/, "");
const IS_DEVELOPMENT = process.env.NODE_ENV === "development";
const RENDERABLE_IMAGE_HOSTS = new Set([
  "i.ytimg.com",
  "i.scdn.co",
  "mosaic.scdn.co",
  // Google Places hero photos: lh3.googleusercontent.com is covered by the
  // .googleusercontent.com suffix rule; Street View building thumbnails come
  // from this host and need an explicit entry so they render as heroes.
  "streetviewpixels-pa.googleapis.com",
]);

function getMediaBaseUrl() {
  return MEDIA_BASE_URL;
}

function getOwnMediaPath(src: string): string | undefined {
  if (!src.startsWith(MEDIA_BASE_URL)) return undefined;
  return src.slice(MEDIA_BASE_URL.length) || "/";
}

/** True for images in our own R2 bucket, which Cloudflare can resize. */
export function isOwnMediaUrl(src: string): boolean {
  return src.startsWith(`${MEDIA_BASE_URL}/`);
}

export function devMediaImage(src: string): string {
  if (!IS_DEVELOPMENT) return src;

  const mediaPath = getOwnMediaPath(src);
  if (!mediaPath) return src;

  return `/api/dev-media${mediaPath}`;
}

const SPOTIFY_EDGE_ART_URL = /^https:\/\/image-cdn-[a-z0-9]+\.spotifycdn\.com\/image\/([A-Za-z0-9]+)$/;

/**
 * Spotify album art is content-addressed: the same image ID is served both
 * from the canonical i.scdn.co (in our CSP img-src allowlist) and from
 * regional image-cdn-*.spotifycdn.com edges (not allowlisted, so browsers
 * block them). Rewrite edge hosts to the canonical one.
 */
export function rewriteSpotifyArtUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const match = SPOTIFY_EDGE_ART_URL.exec(trimmed);
  return match ? `https://i.scdn.co/image/${match[1]}` : trimmed;
}

export function rewriteLegacyMediaUrl(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" && parsed.hostname.toLowerCase() === "static1.squarespace.com") {
      parsed.protocol = "https:";
      return parsed.toString();
    }
    const index = parsed.pathname.indexOf(LEGACY_STORAGE_PREFIX);
    if (index < 0) {
      return trimmed;
    }

    const key = parsed.pathname.slice(index + LEGACY_STORAGE_PREFIX.length).replace(/^\/+/, "");
    if (!key) {
      return trimmed;
    }

    return `${getMediaBaseUrl()}/${key}`;
  } catch {
    return trimmed;
  }
}

export function isRenderableImageUrl(value: string | null | undefined): value is string {
  const src = value?.trim();
  if (!src) return false;
  if (src.startsWith("/")) return true;

  try {
    const parsed = new URL(src);
    const mediaBase = new URL(MEDIA_BASE_URL);
    const hostname = parsed.hostname.toLowerCase();

    return hostname === mediaBase.hostname.toLowerCase()
      || RENDERABLE_IMAGE_HOSTS.has(hostname)
      || hostname.endsWith(".googleusercontent.com");
  } catch {
    return false;
  }
}

/**
 * Build a Cloudflare Image Resizing URL for images on our domain.
 * Falls back to the original URL for external images (YouTube thumbnails etc.).
 *
 * @see https://developers.cloudflare.com/images/transform-images/transform-via-url/
 */
export function cfImage(
  src: string,
  opts: { width?: number; height?: number; fit?: "cover" | "contain" | "crop" | "scale-down"; quality?: number; format?: "auto" | "webp" | "avif" } = {},
): string {
  if (!src) return src;

  if (IS_DEVELOPMENT) {
    const devSrc = devMediaImage(src);
    if (devSrc !== src) return devSrc;
  }

  // Only transform images served from our own domain (R2 via media.gospelchannel.com
  // or same-origin paths). External images (ytimg, scdn) can't go through our CDN.
  const isOwnDomain = src.startsWith(MEDIA_BASE_URL) || src.startsWith("/");
  if (!isOwnDomain) return src;

  const { width, height, fit = "cover", quality = 80, format = "auto" } = opts;

  const parts = [`format=${format}`, `quality=${quality}`, `fit=${fit}`];
  if (width) parts.push(`width=${width}`);
  if (height) parts.push(`height=${height}`);

  // For absolute URLs, extract the path
  let imagePath = src;
  if (src.startsWith(MEDIA_BASE_URL)) {
    imagePath = src.slice(MEDIA_BASE_URL.length);
  }

  return `${MEDIA_BASE_URL}/cdn-cgi/image/${parts.join(",")}${imagePath}`;
}
