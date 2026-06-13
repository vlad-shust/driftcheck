// src/app/twitter-image.tsx — Twitter/X card image. Identical to the OpenGraph
// card; re-exported so Next emits an explicit `twitter:image` rather than
// relying on X falling back to `og:image`.

export { default, alt, size, contentType } from "./opengraph-image";
