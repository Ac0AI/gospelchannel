import { describe, expect, it } from "vitest";
import { badgeAltText, buildBadgeEmbedCode, buildTextLinkEmbedCode } from "@/lib/embed-badge";

const churchUrl = "https://gospelchannel.com/church/community-church-sheppey";

describe("embed badge code", () => {
  it("names the church and the church guide in the badge alt text", () => {
    expect(badgeAltText("Community Church Sheppey")).toBe(
      "Community Church Sheppey – Verified Church on GospelChannel Church Guide",
    );
  });

  it("builds a badge link with church-specific alt and title", () => {
    const code = buildBadgeEmbedCode({
      churchName: "Community Church Sheppey",
      churchUrl,
      badgeSrc: "https://gospelchannel.com/badges/concept-3-medallion-light.svg",
      width: 280,
      height: 76,
    });
    expect(code).toContain(`href="${churchUrl}"`);
    expect(code).toContain('alt="Community Church Sheppey – Verified Church on GospelChannel Church Guide"');
    expect(code).toContain('title="Community Church Sheppey on GospelChannel Church Guide"');
    expect(code).toContain('width="280" height="76"');
  });

  it("builds a plain text link with branded anchor text", () => {
    expect(buildTextLinkEmbedCode({ churchName: "Community Church Sheppey", churchUrl })).toBe(
      `<a href="${churchUrl}" target="_blank" rel="noopener" title="Community Church Sheppey on GospelChannel Church Guide">Plan your first visit on GospelChannel Church Guide</a>`,
    );
  });

  it("escapes church names so the pasted HTML stays valid", () => {
    const code = buildTextLinkEmbedCode({ churchName: 'St. John\'s "Rock" & <Co>', churchUrl });
    expect(code).toContain('title="St. John\'s &quot;Rock&quot; &amp; &lt;Co&gt; on GospelChannel Church Guide"');
    expect(code).not.toContain("<Co>");
  });

  it("never uses an em dash", () => {
    const code = buildBadgeEmbedCode({ churchName: "Grace", churchUrl, badgeSrc: "x.svg", width: 1, height: 1 });
    expect(code).not.toContain("—");
  });
});
