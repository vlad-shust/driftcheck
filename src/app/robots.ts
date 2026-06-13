// src/app/robots.ts — served at /robots.txt. Allows the public site, blocks the
// API + auth-gated/private routes, and points crawlers at the sitemap. NOTE:
// /signin is deliberately NOT disallowed here — it's a public, internally-linked
// page that we keep out of the index with a `noindex` meta tag instead, so
// Googlebot must be allowed to crawl it to see that directive.

import type { MetadataRoute } from "next";
import { CANONICAL_URL } from "@/lib/brand";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/account", "/audits/"],
    },
    sitemap: `${CANONICAL_URL}/sitemap.xml`,
  };
}
