// src/app/sitemap.ts — served at /sitemap.xml. Lists only public, indexable
// routes on the canonical www host (the apex 307-redirects to www, and Google
// won't follow that for sitemap entries). Auth-gated/private routes (/account,
// /audits/*, /signin) are intentionally excluded.

import type { MetadataRoute } from "next";
import { CANONICAL_URL } from "@/lib/brand";

type ChangeFrequency = NonNullable<
  MetadataRoute.Sitemap[number]["changeFrequency"]
>;

const ROUTES = [
  { path: "/", changeFrequency: "weekly", priority: 1 },
  { path: "/detectors", changeFrequency: "monthly", priority: 0.8 },
  { path: "/demo", changeFrequency: "weekly", priority: 0.7 },
  { path: "/tools/stripe-revenue-leak-calculator", changeFrequency: "monthly", priority: 0.7 },
  { path: "/compare", changeFrequency: "monthly", priority: 0.6 },
  { path: "/compare/baremetrics", changeFrequency: "monthly", priority: 0.6 },
  { path: "/compare/churnkey-stunning", changeFrequency: "monthly", priority: 0.6 },
  { path: "/compare/stripe-billing-alerts", changeFrequency: "monthly", priority: 0.6 },
  { path: "/upgrade", changeFrequency: "monthly", priority: 0.6 },
  { path: "/privacy", changeFrequency: "yearly", priority: 0.2 },
  { path: "/terms", changeFrequency: "yearly", priority: 0.2 },
] satisfies ReadonlyArray<{
  path: string;
  changeFrequency: ChangeFrequency;
  priority: number;
}>;

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return ROUTES.map(({ path, changeFrequency, priority }) => ({
    url: `${CANONICAL_URL}${path === "/" ? "" : path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
