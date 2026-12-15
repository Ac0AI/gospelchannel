import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChurchLatestUpdatesSection } from "@/components/ChurchLatestUpdatesSection";
import { VideoGrid } from "@/components/VideoGrid";
import { getPublicChurchMedia } from "../video-captions";

const video = {
  videoId: "abcdefghijk",
  title: "Sunday service with Pastor Example",
  channelTitle: "Pastor Example's channel",
  thumbnailUrl: "/placeholder.jpg",
  publishedAt: "2026-01-01",
  viewCount: 8,
};
const update = {
  id: "1",
  churchSlug: "sample",
  sourceId: "feed",
  externalId: video.videoId,
  title: video.title,
  summary: "Pastor Example speaks",
  sourceKind: "youtube_channel" as const,
  sourceLabel: video.channelTitle,
  url: `https://www.youtube.com/watch?v=${video.videoId}`,
  createdAt: video.publishedAt,
  updatedAt: video.publishedAt,
};
const websiteUpdate = { ...update, id: "2", sourceKind: "website_rss" as const, sourceLabel: "News", title: "Picnic", summary: "On Saturday" };

function getMedia(videoCaptionMode?: string) {
  return getPublicChurchMedia({
    videos: [video, { ...video, videoId: "12345678901", channelTitle: "Pastor Example VEVO" }],
    latestUpdates: [update, websiteUpdate],
    mergedProfile: { videoCaptionMode },
  }, "Sample Church");
}

describe("church video captions", () => {
  it("uses only the church name in video cards, schema and YouTube updates", () => {
    const { videos, latestUpdates } = getMedia("Church name only");
    expect(videos.map(v => v.title)).toEqual(["Sample Church", "Sample Church"]);
    expect(videos[0]).toMatchObject({ videoId: video.videoId, publishedAt: video.publishedAt, description: "Sample Church" });
    expect(latestUpdates[0]).toMatchObject({ title: "Sample Church", url: update.url });
    expect(latestUpdates[1]).toBe(websiteUpdate);
    expect(JSON.stringify({ videos, latestUpdates })).not.toContain("Pastor Example");

    const markup = renderToStaticMarkup(createElement(VideoGrid, { videos }))
      + renderToStaticMarkup(createElement(ChurchLatestUpdatesSection, { items: latestUpdates }));
    expect(markup).toContain('aria-label="Play Sample Church"');
    expect(markup).toContain('alt="Sample Church"');
    expect(markup).toContain('aria-label="Sample Church unavailable"');
    expect(markup).toContain("Picnic");
    expect(markup).not.toContain("Pastor Example");
  });

  it.each([undefined, "YouTube titles"])("keeps the original titles and summaries for %s", (mode) => {
    const { videos, latestUpdates } = getMedia(mode);
    expect(videos[0]).toMatchObject(video);
    expect(videos[0].description).toBe(`${video.title} from ${video.channelTitle} on GospelChannel.`);
    expect(latestUpdates[0]).toBe(update);
  });
});
