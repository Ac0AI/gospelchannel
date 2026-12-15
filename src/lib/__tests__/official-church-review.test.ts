import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OfficialVisitDetails } from "@/components/OfficialVisitDetails";
import { isIndexableOfficialReview, parseOfficialChurchReview } from "@/lib/official-church-review";
import { buildChurchProfileSource } from "@/lib/church-profile-source";
import { isIndexableChurch } from "@/lib/content-quality";

const facts = {
  services: { value: "Sunday 10:00 AM", sourceUrl: "https://example.org/visit" },
  address: { value: "100 Church Street", sourceUrl: "https://example.org/visit" },
};

describe("official church reviews", () => {
  it("shows the church's Worship text without attributing it to an older source", () => {
    const review = {
      checkedAt: "2026-09-05",
      facts: { ...facts, worship: { value: "Old worship text", sourceUrl: "https://example.org/music" } },
    };
    const original = renderToStaticMarkup(createElement(OfficialVisitDetails, { review }));
    expect(original).toContain("Old worship text");
    expect(original).toContain("https://example.org/music");
    const edited = renderToStaticMarkup(createElement(OfficialVisitDetails, { review, worshipDescription: "River Church" }));
    expect(edited).toContain("River Church");
    expect(edited).toContain("From the church");
    expect(edited).not.toContain("Old worship text");
    expect(edited).not.toContain("https://example.org/music");
    expect(edited).toContain("Sunday 10:00 AM");
    expect(edited).toContain("https://example.org/visit");
  });

  it("can publish Worship text for churches with no editorial review", () => {
    expect(renderToStaticMarkup(createElement(OfficialVisitDetails, {}))).toBe("");
    const html = renderToStaticMarkup(createElement(OfficialVisitDetails, { worshipDescription: "River Church" }));
    expect(html).toContain("River Church");
    expect(html).not.toContain("Official source");
  });

  it("leaves unsupported needs unknown and preserves an independent profile status", () => {
    const review = parseOfficialChurchReview({ official_review: { checkedAt: "2026-09-05", facts } });
    expect(review?.facts.children).toBeUndefined();
    expect(review?.facts.accessibility).toBeUndefined();
    expect(buildChurchProfileSource({
      isClaimed: false, sourceKind: "discovered", lastResearched: review?.checkedAt, hasOfficialWebsite: true,
    }).status).toBe("Independent church guide profile");
  });

  it.each([undefined, [], { psalmlog: {} }, { official_review: { checkedAt: "2026-02-30", facts } }])(
    "does not manufacture a review from missing, legacy or invalid data", (sources) => {
      expect(parseOfficialChurchReview(sources)).toBeUndefined();
    },
  );

  it("excludes unsafe source links while retaining valid facts", () => {
    const review = parseOfficialChurchReview({ official_review: { checkedAt: "2026-09-05", facts: {
      ...facts,
      children: { value: "Nursery", sourceUrl: "javascript:alert(1)" },
      accessibility: { value: "Ramp", sourceUrl: "https://secret@example.org" },
    } } });
    expect(review?.facts).toEqual(facts);
  });

  it("requires sources for both the visit address and the service schedule", () => {
    expect(parseOfficialChurchReview({ official_review: { checkedAt: "2026-09-05", facts: {
      services: facts.services,
    } } })).toBeUndefined();
  });

  it.each([null, "Episcopal", "Orthodox"])(
    "indexes a substantial sourced visit review without music or an inferred denomination (%s)", (denomination) => {
      const review = parseOfficialChurchReview({ official_review: { checkedAt: "2026-09-05", facts: {
        ...facts,
        firstVisit: { value: "Visitors can meet the welcome team in the lobby.", sourceUrl: "https://example.org/visit" },
        children: { value: "Children's groups meet during the service.", sourceUrl: "https://example.org/children" },
      } } });
      expect(isIndexableChurch({ indexScore: null, denomination, officialReview: review })).toBe(true);
    },
  );

  it("keeps a review with only a service time and address below the indexing floor", () => {
    const review = parseOfficialChurchReview({ official_review: { checkedAt: "2026-09-05", facts } });
    expect(review).toBeDefined();
    expect(isIndexableOfficialReview(review)).toBe(false);
    expect(isIndexableChurch({ indexScore: 100, denomination: null, officialReview: review })).toBe(false);
  });

  it("does not count an invalid source toward the review's indexing floor", () => {
    const review = parseOfficialChurchReview({ official_review: { checkedAt: "2026-09-05", facts: {
      ...facts,
      firstVisit: { value: "Visitors can meet the welcome team in the lobby.", sourceUrl: "https://example.org/visit" },
      children: { value: "Children's groups", sourceUrl: "javascript:alert(1)" },
    } } });
    expect(isIndexableOfficialReview(review)).toBe(false);
  });

  it("requires guidance for a first visit even when four other facts are published", () => {
    const review = parseOfficialChurchReview({ official_review: { checkedAt: "2026-09-05", facts: {
      ...facts,
      languages: { value: "English", sourceUrl: "https://example.org/visit" },
      children: { value: "Children's groups", sourceUrl: "https://example.org/children" },
    } } });
    expect(isIndexableOfficialReview(review)).toBe(false);
  });
});
