import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  // Student photos are served by a redirect to R2.
  "img-src 'self' data: blob: https://*.r2.cloudflarestorage.com",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  // Uploads for the student app go straight from the browser to R2 (presigned links).
  "connect-src 'self' https://*.r2.cloudflarestorage.com",
  "media-src 'self' blob: https://*.r2.cloudflarestorage.com",
  "worker-src 'self'",
].join("; ");

/**
 * The student app under /app/ is static. It shows pictures from links the admin
 * pastes, plays Lottie files with a WebAssembly player, and is framed by the App
 * designer page. On Cloudflare these headers come from public/_headers; keep both the same.
 */
const STUDENT_APP_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self' blob: https:",
  "media-src 'self' blob: https:",
  "worker-src 'self'",
].join("; ");

const BASE_SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
];

/** Pages with a live class: the camera, the microphone and sharing the screen, for this site only. */
const LIVE_PERMISSIONS = { key: "Permissions-Policy", value: "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()" };

const nextConfig: NextConfig = {
  ...(process.env.FORGE_NEXT_DIST_DIR ? { distDir: process.env.FORGE_NEXT_DIST_DIR } : {}),
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    // Cloudflare serves /app/ from static files; this does the same for `next start` and `next dev`.
    return [{ source: "/app", destination: "/app/index.html" }];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: BASE_SECURITY_HEADERS,
      },
      {
        source: "/app/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: STUDENT_APP_CSP },
          LIVE_PERMISSIONS,
        ],
      },
      { source: "/live/:path*", headers: [LIVE_PERMISSIONS] },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/((?!_next/static|_next/image|icons|manifest\\.webmanifest|sw\\.js|offline|app/).*)",
        headers: [
          { key: "Cache-Control", value: "no-store, no-cache, must-revalidate, private" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
    ];
  },
};

export default nextConfig;
