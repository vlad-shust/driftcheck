// src/lib/seo/faq.types.ts — shared shape for FAQ items that are both rendered
// on a marketing page and emitted as schema.org FAQPage structured data.

export interface FaqItem {
  q: string;
  a: string;
}
