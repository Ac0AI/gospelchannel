// Embed code that churches paste into their own websites. The link text and
// alt text name the church and "GospelChannel Church Guide", so the backlink
// ties our brand to the church guide rather than to TV or radio channels.

export const EMBED_BRAND = "GospelChannel Church Guide";
export const TEXT_LINK_LABEL = `Plan your first visit on ${EMBED_BRAND}`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function badgeAltText(churchName: string): string {
  return `${churchName} – Verified Church on ${EMBED_BRAND}`;
}

export function linkTitle(churchName: string): string {
  return `${churchName} on ${EMBED_BRAND}`;
}

export function buildTextLinkEmbedCode(params: { churchName: string; churchUrl: string }): string {
  const href = escapeHtml(params.churchUrl);
  const title = escapeHtml(linkTitle(params.churchName));
  return `<a href="${href}" target="_blank" rel="noopener" title="${title}">${escapeHtml(TEXT_LINK_LABEL)}</a>`;
}

export function buildBadgeEmbedCode(params: {
  churchName: string;
  churchUrl: string;
  badgeSrc: string;
  width: number;
  height: number;
}): string {
  const href = escapeHtml(params.churchUrl);
  const title = escapeHtml(linkTitle(params.churchName));
  const alt = escapeHtml(badgeAltText(params.churchName));
  const src = escapeHtml(params.badgeSrc);
  return `<a href="${href}" target="_blank" rel="noopener" title="${title}"><img src="${src}" alt="${alt}" width="${params.width}" height="${params.height}" style="border:0" /></a>`;
}
