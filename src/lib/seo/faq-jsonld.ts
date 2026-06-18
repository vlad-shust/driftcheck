// src/lib/seo/faq-jsonld.ts — build schema.org FAQPage JSON-LD from the same
// Q&A a page renders, so the structured data always matches the visible text.

import type { FaqItem } from "./faq.types";

export function faqPageJsonLd(faqs: ReadonlyArray<FaqItem>): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  });
}
