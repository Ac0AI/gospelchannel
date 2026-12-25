import type { NextConfig } from "next";
import { PRAYER_FEATURE_ENABLED } from "./src/lib/features";

const nextConfig: NextConfig = {
  experimental: {
    cpus: 2,
  },
  turbopack: {
    root: process.cwd(),
  },
  async redirects() {
    return [
      // Canonical: redirect www → apex (root path)
      {
        source: "/",
        has: [{ type: "host", value: "www.gospelchannel.com" }],
        destination: "https://gospelchannel.com/",
        permanent: true,
      },
      // Canonical: redirect www → apex (all other paths)
      {
        source: "/:path+",
        has: [{ type: "host", value: "www.gospelchannel.com" }],
        destination: "https://gospelchannel.com/:path+",
        permanent: true,
      },
      {
        source: "/websites",
        destination: "/for-churches",
        permanent: false,
      },
      {
        source: "/discover",
        destination: "/church",
        permanent: true,
      },
      {
        source: "/trending",
        destination: "/church",
        permanent: true,
      },
      ...(PRAYER_FEATURE_ENABLED
        ? [{
            source: "/pray",
            destination: "/prayerwall",
            permanent: true,
          }]
        : [
            {
              source: "/pray",
              destination: "/church",
              permanent: false,
            },
            {
              source: "/prayerwall",
              destination: "/church",
              permanent: false,
            },
            {
              source: "/prayerwall/:path*",
              destination: "/church",
              permanent: false,
            },
            {
              source: "/guides/prayer-guide",
              destination: "/guides",
              permanent: false,
            },
          ]),
      {
        source: "/tools",
        destination: "/guides",
        permanent: true,
      },
      {
        source: "/tools/:path*",
        destination: "/guides/:path*",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: "https://eu-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/:path*", destination: "https://eu.i.posthog.com/:path*" },
      { source: "/ingest/decide", destination: "https://eu.i.posthog.com/decide" },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://static.cloudflareinsights.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: blob: https://media.gospelchannel.com https://i.ytimg.com https://i.scdn.co https://mosaic.scdn.co https://*.googleusercontent.com",
              "frame-src 'self' https://open.spotify.com https://www.youtube.com https://www.youtube-nocookie.com https://embed.music.apple.com",
              "frame-ancestors 'self'",
              "connect-src 'self' https://eu.i.posthog.com https://eu-assets.i.posthog.com https://api.posthog.com https://cloudflareinsights.com",
              "media-src 'self' https://media.gospelchannel.com",
            ].join("; "),
          },
          {
            key: "Link",
            value: [
              "</sitemap.xml>; rel=\"sitemap\"; type=\"application/xml\"",
              "</llms.txt>; rel=\"describedby\"; type=\"text/plain\"",
              "</index.md>; rel=\"alternate\"; type=\"text/markdown\"",
            ].join(", "),
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
    ];
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "i.ytimg.com",
      },
      {
        protocol: "https",
        hostname: "i.scdn.co",
      },
      {
        protocol: "https",
        hostname: "media.gospelchannel.com",
      },
    ],
  },
};

export default nextConfig;
