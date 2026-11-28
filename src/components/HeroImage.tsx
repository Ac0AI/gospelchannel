"use client";

import { useCallback, useMemo, useState } from "react";
import { cfImage, devMediaImage, isOwnMediaUrl } from "@/lib/media";
import { proxyYouTubeThumbnailUrl } from "@/lib/video-thumbnail";

const DEFAULT_WIDTHS = [640, 960, 1280, 1920];

type Source = { src: string; srcSet?: string };

// Our own R2 images go through Cloudflare resizing (AVIF/WebP at the width the
// screen needs). The untouched original follows as a fallback in case the
// resized variant ever fails.
function buildSources(src: string, fallbackSrcs: string[], widths: number[]): Source[] {
  const seen = new Set<string>();
  const sources: Source[] = [];
  const add = (source: Source) => {
    if (!source.src || seen.has(source.src)) return;
    seen.add(source.src);
    sources.push(source);
  };
  for (const raw of [src, ...fallbackSrcs]) {
    const value = proxyYouTubeThumbnailUrl(raw.trim());
    if (!value) continue;
    const largest = Math.max(...widths);
    const resized = isOwnMediaUrl(value) ? cfImage(value, { width: largest }) : value;
    if (resized !== value && resized !== devMediaImage(value)) {
      add({
        src: resized,
        srcSet: widths.map((width) => `${cfImage(value, { width })} ${width}w`).join(", "),
      });
    }
    add({ src: devMediaImage(value) });
  }
  return sources;
}

export function HeroImage({
  src,
  fallbackSrcs = [],
  className,
  sizes = "100vw",
  widths = DEFAULT_WIDTHS,
  loading = "lazy",
  fetchPriority = "auto",
}: {
  src: string;
  fallbackSrcs?: string[];
  className?: string;
  /** How wide the image is drawn, so the browser picks the right file. */
  sizes?: string;
  widths?: number[];
  /** Only the image that is the page's main visual should be eager + high. */
  loading?: "eager" | "lazy";
  fetchPriority?: "high" | "auto" | "low";
}) {
  const widthKey = widths.join(",");
  const sources = useMemo(
    () => buildSources(src, fallbackSrcs, widthKey.split(",").map(Number)),
    [src, fallbackSrcs, widthKey],
  );
  const sourceKey = sources.map((source) => source.src).join("\0");
  const [failedSourcesByKey, setFailedSourcesByKey] = useState<Record<string, string[]>>({});
  const failedSources = useMemo(
    () => new Set(failedSourcesByKey[sourceKey] ?? []),
    [failedSourcesByKey, sourceKey],
  );
  const current = sources.find((source) => !failedSources.has(source.src));

  const markFailed = useCallback((failedSrc: string) => {
    setFailedSourcesByKey((existingByKey) => {
      const existing = existingByKey[sourceKey] ?? [];
      if (existing.includes(failedSrc)) return existingByKey;
      return {
        ...existingByKey,
        [sourceKey]: [...existing, failedSrc],
      };
    });
  }, [sourceKey]);

  if (!current) return null;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={current.src}
      src={current.src}
      srcSet={current.srcSet}
      sizes={current.srcSet ? sizes : undefined}
      alt=""
      aria-hidden="true"
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      className={className}
      ref={(image) => {
        if (image?.complete && image.naturalWidth === 0) {
          markFailed(current.src);
        }
      }}
      onError={() => markFailed(current.src)}
    />
  );
}
