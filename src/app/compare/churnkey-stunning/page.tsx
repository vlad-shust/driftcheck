// src/app/compare/churnkey-stunning/page.tsx
import { ComparisonPage } from "../_lib/comparison-page";
import { COMPARISONS } from "../_lib/data";
import { pageMetadata } from "@/lib/seo/page-metadata";

const DATA = COMPARISONS["churnkey-stunning"];

export const metadata = pageMetadata({
  title: DATA.title,
  description: DATA.metaDescription,
  path: `/compare/${DATA.slug}`,
});

export default function Page(): React.ReactNode {
  return <ComparisonPage data={DATA} />;
}
