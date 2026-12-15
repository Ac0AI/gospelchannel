import type { ChurchUpdateItem, YouTubeVideo } from "@/types/gospel";

export function isLikelyRightsRestricted(channelTitle?: string) {
  return /vevo/i.test(channelTitle ?? "");
}

// Apply only after selecting relevant videos. Keep source titles out of client
// props as well as visible captions when the church opts out of showing them.
export function getPublicChurchMedia(
  { videos, latestUpdates, mergedProfile }: {
    videos: YouTubeVideo[];
    latestUpdates: ChurchUpdateItem[];
    mergedProfile: Record<string, unknown>;
  },
  displayName: string,
) {
  const nameOnly = mergedProfile.videoCaptionMode === "Church name only";
  return {
    videos: videos.map((video) => ({
      ...video,
      title: nameOnly ? displayName : video.title,
      channelTitle: nameOnly ? undefined : video.channelTitle,
      likelyBlockedByRights: isLikelyRightsRestricted(video.channelTitle),
      description: nameOnly ? displayName : `${video.title} from ${video.channelTitle || displayName} on GospelChannel.`,
    })),
    latestUpdates: nameOnly ? latestUpdates.map((item) => item.sourceKind === "youtube_channel"
      ? { ...item, title: displayName, summary: undefined, sourceLabel: "YouTube" }
      : item) : latestUpdates,
  };
}
