'use client';

import { useState, type ReactNode } from 'react';
import {
  TEXT_LINK_LABEL,
  badgeAltText,
  buildBadgeEmbedCode,
  buildTextLinkEmbedCode,
  linkTitle,
} from '@/lib/embed-badge';

interface Props {
  churchName: string;
  churchUrl: string;
  verified: boolean;
  /** Shown under the text link when the Verified badge is still locked. */
  lockedNotice?: ReactNode;
}

type Variant = 'light' | 'dark';
type Size = 'default' | 'compact';

function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  async function copyToClipboard() {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  }

  return (
    <div>
      <pre className="whitespace-pre-wrap break-all rounded-xl bg-gray-900 p-4 text-xs leading-relaxed text-gray-300">
        <code>{code}</code>
      </pre>
      <div className="mt-3 flex justify-end">
        <button
          onClick={copyToClipboard}
          className={`min-h-11 rounded-lg px-5 text-sm font-semibold transition-all ${
            copied
              ? 'bg-green-500 text-white'
              : 'bg-espresso text-white hover:opacity-90'
          }`}
        >
          {copied ? 'Copied!' : 'Copy code'}
        </button>
      </div>
    </div>
  );
}

export function EmbedBadgeClient({ churchName, churchUrl, verified, lockedNotice }: Props) {
  const [variant, setVariant] = useState<Variant>('light');
  const [size, setSize] = useState<Size>('default');

  // Same origin as the church URL the server built, so server and browser
  // render identical embed code (no hydration mismatch).
  const siteUrl = new URL(churchUrl).origin;

  const badgeSrc = size === 'compact'
    ? `${siteUrl}/badges/concept-4-compact-${variant}.svg`
    : `${siteUrl}/badges/concept-3-medallion-${variant}.svg`;

  const badgeWidth = size === 'compact' ? 160 : 280;
  const badgeHeight = size === 'compact' ? 44 : 76;
  const altText = badgeAltText(churchName);

  const textLinkCode = buildTextLinkEmbedCode({ churchName, churchUrl });
  const badgeCode = buildBadgeEmbedCode({ churchName, churchUrl, badgeSrc, width: badgeWidth, height: badgeHeight });

  return (
    <div className="mt-8 space-y-8">
      {/* Text link: works on any website builder, available as soon as the page is claimed */}
      <div className="rounded-2xl border border-rose-200/60 bg-white p-6 sm:p-8">
        <h2 className="mb-2 font-serif text-lg font-semibold text-espresso">Text link</h2>
        <p className="mb-4 text-sm text-warm-brown">
          The simplest option. Paste it into your footer, your &ldquo;Plan a visit&rdquo; page or a
          text block in Squarespace, Wix or WordPress.
        </p>
        <div className="mb-4 rounded-xl border border-gray-100 bg-gray-50 p-4 text-sm">
          <a
            href={churchUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={linkTitle(churchName)}
            className="text-rose-gold-deep underline underline-offset-2"
          >
            {TEXT_LINK_LABEL}
          </a>
        </div>
        <CopyCode code={textLinkCode} />
      </div>

      {!verified && lockedNotice}

      {verified && (
        <>
          {/* Preview */}
          <div className="rounded-2xl border border-rose-200/60 bg-white p-6 sm:p-8">
            <h2 className="mb-4 font-serif text-lg font-semibold text-espresso">Verified badge</h2>

            {/* Variant + size toggles */}
            <div className="mb-6 flex flex-wrap gap-4">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-warm">Background</span>
                <div className="flex overflow-hidden rounded-lg border border-gray-200">
                  {(['light', 'dark'] as const).map((option) => (
                    <button
                      key={option}
                      onClick={() => setVariant(option)}
                      className={`min-h-11 px-3 text-xs font-medium capitalize transition-colors ${
                        variant === option
                          ? 'bg-espresso text-white'
                          : 'bg-white text-warm-brown hover:bg-linen-deep'
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-warm">Size</span>
                <div className="flex overflow-hidden rounded-lg border border-gray-200">
                  {([['default', 'Standard'], ['compact', 'Compact']] as const).map(([option, label]) => (
                    <button
                      key={option}
                      onClick={() => setSize(option)}
                      className={`min-h-11 px-3 text-xs font-medium transition-colors ${
                        size === option
                          ? 'bg-espresso text-white'
                          : 'bg-white text-warm-brown hover:bg-linen-deep'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Badge preview with background */}
            <div
              className={`mb-6 flex items-center justify-center rounded-xl p-6 sm:p-8 ${
                variant === 'dark' ? 'bg-gray-900' : 'border border-gray-100 bg-gray-50'
              }`}
            >
              <a href={churchUrl} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={badgeSrc}
                  alt={altText}
                  width={badgeWidth}
                  height={badgeHeight}
                  className="h-auto max-w-full"
                  style={{ border: 0 }}
                />
              </a>
            </div>

            <CopyCode code={badgeCode} />
          </div>

          {/* Mockup */}
          <div className="rounded-2xl border border-rose-200/60 bg-white p-6 sm:p-8">
            <h2 className="mb-4 font-serif text-lg font-semibold text-espresso">How it can look</h2>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-6">
              <div className="mb-1 font-serif text-lg font-bold text-gray-800">{churchName}</div>
              <p className="mb-4 text-sm leading-relaxed text-gray-500">
                Welcome to our church community. Join us for worship every Sunday.
              </p>
              <div className="border-t border-gray-200 pt-4">
                <a href={churchUrl} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${siteUrl}/badges/concept-3-medallion-light.svg`}
                    alt={altText}
                    width={220}
                    height={60}
                    className="h-auto max-w-full"
                    style={{ border: 0 }}
                  />
                </a>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Tips */}
      <div className="rounded-2xl border border-blue-100 bg-blue-50/50 p-6">
        <h3 className="mb-2 font-serif text-base font-semibold text-espresso">Tips</h3>
        <ul className="space-y-1.5 text-sm text-warm-brown">
          <li>Place the link in your footer or on your contact or &ldquo;Plan a visit&rdquo; page.</li>
          {verified && <li>Use the dark badge on a light page, and the light badge on a dark page.</li>}
          <li>Both the link and the badge go straight to your GospelChannel page.</li>
        </ul>
      </div>
    </div>
  );
}
