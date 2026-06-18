// src/lib/seo/page-metadata.ts — per-page metadata helper. Leaf pages that only
// set title/description inherit the root layout's openGraph/twitter verbatim, so
// a share of any deep page renders with the homepage's og:title and (worse) the
// homepage's og:url. Next replaces (does not deep-merge) the openGraph/twitter
// objects per segment, and that also drops the root opengraph-image.png /
// twitter-image.png file-convention images — so this helper re-states the full
// card (type/siteName/locale/card + the image, served at its stable route).

import type { Metadata } from "next";
import {
  BRAND_DESCRIPTION,
  BRAND_NAME,
  BRAND_TAGLINE,
  CANONICAL_URL,
} from "@/lib/brand";

const OG_IMAGE_ALT = `${BRAND_NAME} - ${BRAND_TAGLINE}`;
const OG_IMAGE_URL = `${CANONICAL_URL}/opengraph-image.png`;
const TWITTER_IMAGE_URL = `${CANONICAL_URL}/twitter-image.png`;

export function pageMetadata(input: {
  title: string;
  description?: string;
  path: string;
}): Metadata {
  const description = input.description ?? BRAND_DESCRIPTION;
  const url = `${CANONICAL_URL}${input.path === "/" ? "" : input.path}`;
  return {
    title: input.title,
    description,
    alternates: { canonical: input.path },
    openGraph: {
      type: "website",
      siteName: BRAND_NAME,
      locale: "en_US",
      url,
      title: input.title,
      description,
      images: [
        { url: OG_IMAGE_URL, width: 1200, height: 630, alt: OG_IMAGE_ALT },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description,
      images: [TWITTER_IMAGE_URL],
    },
  };
}
