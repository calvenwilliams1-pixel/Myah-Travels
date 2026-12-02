/** @type {import('next').NextConfig} */
const nextConfig = {
  // Baseline security headers on every response. Deliberately conservative:
  // the CSP only restricts framing, objects and base-tag hijacking, so it
  // cannot break the app's own scripts, styles or images.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
  experimental: {
    // UI polish pass (2026-11-30): pin lucide-react tree-shaking so
    // named icon imports stay cheap on the /m routes.
    optimizePackageImports: ["lucide-react"],
    // /api/m mutations don't invalidate the client Router Cache, so
    // dynamic pages (previews above all) must never be served stale
    // from it. Reproduced 2026-11-30: edit → preview → back → edit →
    // preview within 30s showed the first version.
    staleTimes: {
      dynamic: 0,
    },
    serverActions: {
      // Desktop Media upload (uploadMediaAction) is the app's only
      // file-receiving server action. Next 14.2 defaults the action
      // body limit to 1 MB, which rejected normal phone photos
      // (2–8 MB) before app code ran (bug hunt pass 4 B2,
      // 2026-12-02). 25mb sits above the app's own caps
      // (processItineraryPhoto 20 MB, saveFile docs 20 MB, images
      // 10 MB) so those stay the real limit, with multipart
      // overhead covered.
      bodySizeLimit: "25mb",
      allowedOrigins: [
        "localhost:3000",
        "localhost:3001",
        "friendly-waddle-qv76rx7rj564397p5-3000.app.github.dev",
        "friendly-waddle-qv76rx7rj564397p5-3001.app.github.dev",
        "bookish-space-goldfish-qv76rx7rj5rw296jj.github.dev",
      ],
    },
  },
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // jsdom and its Node-only deps (undici → node:assert, fs, path, canvas)
      // are pulled in via CleanTipTapRenderer's lazy require("jsdom") inside
      // a runtime guard that webpack can't eliminate. Externals keeps them
      // out of the client bundle entirely.
      config.externals = [...(config.externals || []), "jsdom", "canvas"];
    }
    return config;
  },
};

export default nextConfig;
