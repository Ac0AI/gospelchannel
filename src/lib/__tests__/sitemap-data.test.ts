import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getChurchDirectorySeedAsyncMock,
  getChurchDirectorySeedCountAsyncMock,
  getChurchDirectorySeedSliceAsyncMock,
  getCountryLinksMock,
  getCityLinksMock,
  getStyleLinksMock,
  getDenominationLinksMock,
  getNetworkCountMock,
  getNetworksSliceMock,
  getPublishedCampusCountMock,
  getPublishedCampusesSliceMock,
  buildPrayerFilterIndexMock,
  buildKnownCountrySlugsMock,
  getChurchDirectorySeedsBySlugsMock,
  getApprovedChurchCountriesMock,
  getAllPublishedCampusesMock,
  getCompareGuideSlugsMock,
  getChurchSlugsWithPrayersMock,
  allFacetLinksMock,
} = vi.hoisted(() => ({
  getChurchDirectorySeedAsyncMock: vi.fn(),
  getChurchDirectorySeedCountAsyncMock: vi.fn(),
  getChurchDirectorySeedSliceAsyncMock: vi.fn(),
  getCountryLinksMock: vi.fn(),
  getCityLinksMock: vi.fn(),
  getStyleLinksMock: vi.fn(),
  getDenominationLinksMock: vi.fn(),
  getNetworkCountMock: vi.fn(),
  getNetworksSliceMock: vi.fn(),
  getPublishedCampusCountMock: vi.fn(),
  getPublishedCampusesSliceMock: vi.fn(),
  buildPrayerFilterIndexMock: vi.fn(),
  buildKnownCountrySlugsMock: vi.fn(),
  getChurchDirectorySeedsBySlugsMock: vi.fn(),
  getApprovedChurchCountriesMock: vi.fn(),
  getAllPublishedCampusesMock: vi.fn(),
  getCompareGuideSlugsMock: vi.fn(),
  getChurchSlugsWithPrayersMock: vi.fn(),
  allFacetLinksMock: vi.fn(),
}));

vi.mock("next/cache", () => ({
  unstable_cache: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
}));

vi.mock("@/lib/content", () => ({
  CHURCH_INDEX_TAG: "church-index",
  // Returns null so getSitemapLastModified falls back to the CONTENT_UPDATED_AT
  // floor — the behavior these section-ordering assertions were written against.
  getFreshestChurchUpdatedAtAsync: () => Promise.resolve(null),
  getChurchDirectorySeedAsync: getChurchDirectorySeedAsyncMock,
  getChurchDirectorySeedCountAsync: getChurchDirectorySeedCountAsyncMock,
  getChurchDirectorySeedSliceAsync: getChurchDirectorySeedSliceAsyncMock,
  getSitemapChurchSeedCountAsync: getChurchDirectorySeedCountAsyncMock,
  getSitemapChurchSeedSliceAsync: getChurchDirectorySeedSliceAsyncMock,
  getChurchDirectorySeedsBySlugs: getChurchDirectorySeedsBySlugsMock,
  getApprovedChurchCountries: getApprovedChurchCountriesMock,
}));

vi.mock("@/lib/church-directory", () => ({
  getCountryLinks: getCountryLinksMock,
  getCityLinks: getCityLinksMock,
  getStyleLinks: getStyleLinksMock,
  getDenominationLinks: getDenominationLinksMock,
  MIN_INDEXABLE_CITY_CHURCHES: 3,
  MIN_GOOGLE_INDEXABLE_CITY_CHURCHES: 10,
}));

vi.mock("@/lib/church", () => ({
  getAllChurchFacetLinks: allFacetLinksMock,
}));

vi.mock("@/lib/church-networks", () => ({
  getNetworkCount: getNetworkCountMock,
  getNetworksSlice: getNetworksSliceMock,
  getPublishedCampusCount: getPublishedCampusCountMock,
  getPublishedCampusesSlice: getPublishedCampusesSliceMock,
  getAllPublishedCampuses: getAllPublishedCampusesMock,
}));

vi.mock("@/lib/prayer-filters", () => ({
  buildPrayerFilterIndex: buildPrayerFilterIndexMock,
  buildKnownCountrySlugs: buildKnownCountrySlugsMock,
}));

vi.mock("@/lib/prayer", () => ({
  getChurchSlugsWithPrayers: getChurchSlugsWithPrayersMock,
}));

vi.mock("@/lib/tooling", () => ({
  getCompareGuideSlugs: getCompareGuideSlugsMock,
}));

import { buildSitemapEntriesForChunk, getSitemapEntryCount } from "@/lib/sitemap-data";
import { CONTENT_UPDATED_AT } from "@/lib/utils";

function makeChurch(slug: string) {
  return {
    slug,
    name: slug,
    country: "Sweden",
    location: "Stockholm, Sweden",
    musicStyle: undefined,
    denomination: undefined,
  };
}

describe("sitemap-data", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Sitemap facet links come from getAllChurchFacetLinks() (1 each →
    // section counts country=1, city=1, style=1, denom=1, unchanged).
    allFacetLinksMock.mockResolvedValue({
      country: [{ slug: "sweden", label: "Sweden", href: "/church/country/sweden", count: 12 }],
      city: [{ slug: "stockholm", label: "Stockholm", href: "/church/city/stockholm", count: 12 }],
      style: [{ slug: "gospel", label: "Gospel", href: "/church/style/gospel", count: 4 }],
      denomination: [{ slug: "pentecostal", label: "Pentecostal", href: "/church/denomination/pentecostal", count: 3 }],
    });

    getChurchDirectorySeedAsyncMock.mockResolvedValue([makeChurch("church-0")]);
    getNetworkCountMock.mockResolvedValue(1);
    getNetworksSliceMock.mockResolvedValue([
      { slug: "network-1", updatedAt: "2026-04-20T00:00:00.000Z" },
    ]);
    getPublishedCampusCountMock.mockResolvedValue(1);
    getPublishedCampusesSliceMock.mockResolvedValue([
      { slug: "campus-1", updatedAt: "2026-04-20T00:00:00.000Z" },
    ]);
    buildKnownCountrySlugsMock.mockReturnValue(new Set<string>());
    getChurchDirectorySeedsBySlugsMock.mockResolvedValue([]);
    getApprovedChurchCountriesMock.mockResolvedValue([]);
    getAllPublishedCampusesMock.mockResolvedValue([]);
    // buildPrayerFilterIndex is sync; same index shape → same downstream
    // countryOptions/cityOptions/prayerChurchCount as before the windowing.
    buildPrayerFilterIndexMock.mockReturnValue({
      countryOptions: [{ slug: "sweden", label: "Sweden" }],
      allCityOptions: [{ slug: "stockholm", label: "Stockholm" }],
      allChurchOptions: [
        { slug: "prayer-1", label: "Prayer 1" },
        { slug: "prayer-2", label: "Prayer 2" },
      ],
      countrySlugByChurchSlug: {
        "prayer-1": "sweden",
        "prayer-2": "sweden",
      },
      churchOptionsByCountryAndCity: {
        "sweden::stockholm": [
          { slug: "prayer-1", label: "Prayer 1" },
          { slug: "prayer-2", label: "Prayer 2" },
        ],
        "::stockholm": [
          { slug: "prayer-1", label: "Prayer 1" },
          { slug: "prayer-2", label: "Prayer 2" },
        ],
      },
    });
    getCompareGuideSlugsMock.mockReturnValue(["compare-a"]);
    getChurchSlugsWithPrayersMock.mockResolvedValue(new Set(["prayer-1", "prayer-2"]));
  });

  it("computes the total sitemap entry count from section counts", async () => {
    getChurchDirectorySeedCountAsyncMock.mockResolvedValue(3);

    await expect(getSitemapEntryCount()).resolves.toBe(54);
  });

  it("drops thin city hubs (<MIN_GOOGLE_INDEXABLE_CITY_CHURCHES) from the sitemap", async () => {
    getChurchDirectorySeedCountAsyncMock.mockResolvedValue(0);
    allFacetLinksMock.mockResolvedValue({
      country: [{ slug: "sweden", label: "Sweden", href: "/church/country/sweden", count: 12 }],
      city: [
        { slug: "stockholm", label: "Stockholm", href: "/church/city/stockholm", count: 12 },
        { slug: "smalltown", label: "Smalltown", href: "/church/city/smalltown", count: 8 },
        { slug: "gobbler", label: "Gobbler", href: "/church/city/gobbler", count: 2 },
        { slug: "lone", label: "Lone", href: "/church/city/lone", count: 1 },
      ],
      style: [{ slug: "gospel", label: "Gospel", href: "/church/style/gospel", count: 4 }],
      denomination: [{ slug: "pentecostal", label: "Pentecostal", href: "/church/denomination/pentecostal", count: 3 }],
    });

    const entries = await buildSitemapEntriesForChunk(0);
    const urls = entries.map((e) => e.url);

    expect(urls).toContain("https://gospelchannel.com/church/city/stockholm");
    expect(urls).not.toContain("https://gospelchannel.com/church/city/smalltown");
    expect(urls).not.toContain("https://gospelchannel.com/church/city/gobbler");
    expect(urls).not.toContain("https://gospelchannel.com/church/city/lone");
  });

  it("builds chunk 0 from the exact church slice without touching later DB slices", async () => {
    getChurchDirectorySeedCountAsyncMock.mockResolvedValue(5_002);
    getChurchDirectorySeedSliceAsyncMock.mockImplementation(async (offset: number, limit: number) => (
      Array.from({ length: limit }, (_, index) => makeChurch(`church-${offset + index}`))
    ));

    const entries = await buildSitemapEntriesForChunk(0);

    expect(entries).toHaveLength(2_500);
    expect(entries[0]?.url).toBe("https://gospelchannel.com");
    expect(entries[2]?.url).toBe("https://gospelchannel.com/church/city");
    expect(entries[3]?.url).toBe("https://gospelchannel.com/church/country");
    expect(entries[4]?.url).toBe("https://gospelchannel.com/church/denomination");
    expect(entries[5]?.url).toBe("https://gospelchannel.com/church/style");
    expect(entries[10]?.url).toBe("https://gospelchannel.com/guides/church-choice-answers");
    expect(entries[15]?.url).toBe("https://gospelchannel.com/compare");
    expect(entries[16]?.url).toBe("https://gospelchannel.com/european-church-tech-2026");
    expect(entries[17]?.url).toBe("https://gospelchannel.com/alternatives/churchfinder");
    expect(entries[18]?.url).toBe("https://gospelchannel.com/alternatives/gospel-coalition");
    expect(entries[19]?.url).toBe("https://gospelchannel.com/alternatives/mychurchfinder");
    expect(entries[20]?.url).toBe("https://gospelchannel.com/for");
    expect(entries[21]?.url).toBe("https://gospelchannel.com/for/expats");
    expect(entries[22]?.url).toBe("https://gospelchannel.com/for/students");
    expect(entries[23]?.url).toBe("https://gospelchannel.com/for/young-adults");
    expect(entries[24]?.url).toBe("https://gospelchannel.com/for/families");
    expect(entries[25]?.url).toBe("https://gospelchannel.com/for/new-believers");
    expect(entries[26]?.url).toBe("https://gospelchannel.com/for/deconstructing");
    expect(entries[27]?.url).toBe("https://gospelchannel.com/guides/worship-styles-explained");
    expect(entries[28]?.url).toBe("https://gospelchannel.com/guides/denominations-comparison");
    expect(entries[29]?.url).toBe("https://gospelchannel.com/guides/how-to-find-the-right-church");
    expect(entries[30]?.url).toBe("https://gospelchannel.com/contact");
    expect(entries[31]?.url).toBe("https://gospelchannel.com/privacy");
    expect(entries[32]?.url).toBe("https://gospelchannel.com/church/churches-with-service-times");
    expect(entries[33]?.url).toBe("https://gospelchannel.com/church/churches-with-worship-music");
    expect(entries[34]?.url).toBe("https://gospelchannel.com/church/english-speaking-churches");
    expect(entries[35]?.url).toBe("https://gospelchannel.com/church/family-friendly-churches");
    expect(entries[36]?.url).toBe("https://gospelchannel.com/church/charismatic-churches-in-london");
    expect(entries[37]?.url).toBe("https://gospelchannel.com/church/best-worship-churches");
    expect(entries[38]?.url).toBe("https://gospelchannel.com/network");
    expect(entries[39]?.url).toBe("https://gospelchannel.com/church/english-speaking-churches-in-zurich");
    expect(entries[40]?.url).toBe("https://gospelchannel.com/church-near-me");
    expect(entries[41]?.url).toBe("https://gospelchannel.com/worship-songs-2026");
    expect(entries[42]?.url).toBe("https://gospelchannel.com/worship-by-denomination");
    expect(entries[43]?.url).toBe("https://gospelchannel.com/websites");
    expect(entries[44]?.url).toBe("https://gospelchannel.com/church/church-0");
    expect(entries.at(-1)?.url).toBe("https://gospelchannel.com/church/church-2455");
    expect(getChurchDirectorySeedSliceAsyncMock).toHaveBeenCalledWith(0, 2_456);
    expect(getNetworksSliceMock).not.toHaveBeenCalled();
    expect(getPublishedCampusesSliceMock).not.toHaveBeenCalled();
  });

  it("dates editorial pages by their content, not by the freshest church update", async () => {
    getChurchDirectorySeedCountAsyncMock.mockResolvedValue(0);

    const entries = await buildSitemapEntriesForChunk(0);
    const byUrl = new Map(entries.map((entry) => [entry.url, entry]));

    expect(byUrl.get("https://gospelchannel.com/worship-songs-2026")?.lastModified?.toISOString())
      .toBe("2026-10-17T00:00:00.000Z");
    expect(byUrl.get("https://gospelchannel.com/worship-by-denomination")?.lastModified?.toISOString())
      .toBe("2026-10-17T00:00:00.000Z");
    expect(byUrl.get("https://gospelchannel.com/church")?.lastModified?.toISOString())
      .toBe(new Date(CONTENT_UPDATED_AT).toISOString());
  });

  it("dates compare guides by their content when one is recorded", async () => {
    getChurchDirectorySeedCountAsyncMock.mockResolvedValue(0);
    getCompareGuideSlugsMock.mockReturnValue(["baptist-vs-pentecostal", "compare-a"]);

    const entries = await buildSitemapEntriesForChunk(0);
    const byUrl = new Map(entries.map((entry) => [entry.url, entry]));

    expect(byUrl.get("https://gospelchannel.com/compare/baptist-vs-pentecostal")?.lastModified?.toISOString())
      .toBe("2026-10-17T00:00:00.000Z");
    expect(byUrl.get("https://gospelchannel.com/compare/compare-a")?.lastModified?.toISOString())
      .toBe(new Date(CONTENT_UPDATED_AT).toISOString());
  });

  it("builds later chunks in section order after the church slice ends", async () => {
    getChurchDirectorySeedCountAsyncMock.mockResolvedValue(5_002);
    getChurchDirectorySeedSliceAsyncMock.mockImplementation(async (offset: number, limit: number) => (
      Array.from({ length: limit }, (_, index) => makeChurch(`church-${offset + index}`))
    ));

    const entries = await buildSitemapEntriesForChunk(2);

    expect(entries.map((entry) => entry.url)).toEqual([
      "https://gospelchannel.com/church/church-4956",
      "https://gospelchannel.com/church/church-4957",
      "https://gospelchannel.com/church/church-4958",
      "https://gospelchannel.com/church/church-4959",
      "https://gospelchannel.com/church/church-4960",
      "https://gospelchannel.com/church/church-4961",
      "https://gospelchannel.com/church/church-4962",
      "https://gospelchannel.com/church/church-4963",
      "https://gospelchannel.com/church/church-4964",
      "https://gospelchannel.com/church/church-4965",
      "https://gospelchannel.com/church/church-4966",
      "https://gospelchannel.com/church/church-4967",
      "https://gospelchannel.com/church/church-4968",
      "https://gospelchannel.com/church/church-4969",
      "https://gospelchannel.com/church/church-4970",
      "https://gospelchannel.com/church/church-4971",
      "https://gospelchannel.com/church/church-4972",
      "https://gospelchannel.com/church/church-4973",
      "https://gospelchannel.com/church/church-4974",
      "https://gospelchannel.com/church/church-4975",
      "https://gospelchannel.com/church/church-4976",
      "https://gospelchannel.com/church/church-4977",
      "https://gospelchannel.com/church/church-4978",
      "https://gospelchannel.com/church/church-4979",
      "https://gospelchannel.com/church/church-4980",
      "https://gospelchannel.com/church/church-4981",
      "https://gospelchannel.com/church/church-4982",
      "https://gospelchannel.com/church/church-4983",
      "https://gospelchannel.com/church/church-4984",
      "https://gospelchannel.com/church/church-4985",
      "https://gospelchannel.com/church/church-4986",
      "https://gospelchannel.com/church/church-4987",
      "https://gospelchannel.com/church/church-4988",
      "https://gospelchannel.com/church/church-4989",
      "https://gospelchannel.com/church/church-4990",
      "https://gospelchannel.com/church/church-4991",
      "https://gospelchannel.com/church/church-4992",
      "https://gospelchannel.com/church/church-4993",
      "https://gospelchannel.com/church/church-4994",
      "https://gospelchannel.com/church/church-4995",
      "https://gospelchannel.com/church/church-4996",
      "https://gospelchannel.com/church/church-4997",
      "https://gospelchannel.com/church/church-4998",
      "https://gospelchannel.com/church/church-4999",
      "https://gospelchannel.com/church/church-5000",
      "https://gospelchannel.com/church/church-5001",
      "https://gospelchannel.com/church/country/sweden",
      "https://gospelchannel.com/church/city/stockholm",
      "https://gospelchannel.com/church/style/gospel",
      "https://gospelchannel.com/church/denomination/pentecostal",
      "https://gospelchannel.com/compare/compare-a",
      "https://gospelchannel.com/network/network-1",
      "https://gospelchannel.com/church/campus-1",
    ]);
    expect(getChurchDirectorySeedSliceAsyncMock).toHaveBeenCalledWith(4_956, 46);
    expect(getNetworksSliceMock).toHaveBeenCalledWith(0, 1);
    expect(getPublishedCampusesSliceMock).toHaveBeenCalledWith(0, 1);
  });
});
