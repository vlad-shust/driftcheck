// src/app/compare/baremetrics/page.tsx
import type { Metadata } from "next";
import { ComparisonPage } from "../_lib/comparison-page";
import { COMPARISONS } from "../_lib/data";

const DATA = COMPARISONS["baremetrics"];

export const metadata: Metadata = {
  title: DATA.title,
  description: DATA.metaDescription,
  alternates: { canonical: `/compare/${DATA.slug}` },
};

export default function Page(): React.ReactNode {
  return <ComparisonPage data={DATA} />;
}
