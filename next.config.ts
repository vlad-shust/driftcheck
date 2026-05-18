import type { NextConfig } from "next";

// S5: defense-in-depth security headers. CSP allows `'unsafe-inline'`
// for scripts/styles until we audit Tailwind v4 + Next 16 inline output.
// connect-src whitelists Stripe (probe) and the project's Supabase URL
// (browser-direct encrypted-CSV PUT). Future tightening (nonces,
// frame-src for Stripe Checkout) deferred to V1.5.

// Build connect-src dynamically so we pin to the specific Supabase project
// host when SUPABASE_URL is set (prod / preview), and fall back to the
// wildcard only when it isn't (local dev without a configured stack).
function supabaseConnectSrc(): string {
  const raw = process.env["SUPABASE_URL"] ?? "";
  try {
    const u = new URL(raw);
    return `https://${u.host}`;
  } catch {
    return "https://*.supabase.co";
  }
}

const SECURITY_HEADERS = [
  {
    key: "Content-Security-Policy",
    value:
      "default-src 'self'; " +
      "script-src 'self' 'unsafe-inline'; " +
      "style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data:; " +
      `connect-src 'self' https://api.stripe.com ${supabaseConnectSrc()}; ` +
      "frame-ancestors 'none'",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  serverExternalPackages: [
    "libsodium-wrappers",
    "@sparticuz/chromium",
    "playwright-core",
  ],
  // Next's tracer doesn't follow playwright-core's runtime require() of its
  // `browsers.json` registry, so we have to tell it to pull the package's
  // files into the function bundle explicitly. Same story for @sparticuz/
  // chromium's bundled binary tarball. Scoped to /api/inngest because PDF
  // generation runs only inside the Inngest serve handler.
  outputFileTracingIncludes: {
    "/api/inngest": [
      "./node_modules/playwright-core/**",
      "./node_modules/@sparticuz/chromium/**",
    ],
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // Legacy redirect: the audit PDF CTA used to point at /monitor before
  // we renamed the page to /upgrade. PDFs already sitting in customer
  // inboxes still link to /monitor; this keeps them working forever.
  async redirects() {
    return [
      {
        source: "/monitor",
        destination: "/upgrade",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
