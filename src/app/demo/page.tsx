// src/app/demo/page.tsx — public sample audit (no signup).
//
// The category bar: let a cold visitor see a populated leak report before
// handing over a Stripe key. Reuses the exact completed-report UI from
// /audits/[runId] with seeded, anonymized data and a single "run it on your
// own Stripe" CTA. Indexable (unlike the real /audits pages).

import type { Metadata } from "next";
import Link from "next/link";
import { CompletedReport } from "@/app/audits/[runId]/audit-status";
import { demoSnapshot } from "./demo-data";
import { BRAND_NAME, BRAND_DOMAIN } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Sample audit — ${BRAND_NAME}`,
  description: `See exactly what a ${BRAND_NAME} Stripe leak audit surfaces — a sample report with anonymized, representative findings. No signup.`,
};

// The sample is static, but re-rendered every 10 minutes so the report's
// "X minutes ago" timestamp stays fresh.
export const revalidate = 600;

export default function DemoPage(): React.ReactNode {
  const snapshot = demoSnapshot();
  return (
    <div className="dc-page flex flex-1 flex-col">
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>
          {BRAND_NAME} · {BRAND_DOMAIN}
        </span>
        <span>Sample audit</span>
      </div>

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link dc-nav__link--section" href="/#pricing">
              Pricing
            </Link>
            <Link className="dc-nav__signin" href="/#pricing">
              Run your audit
            </Link>
          </nav>
        </div>
      </header>

      <main
        className="dc-container"
        style={{ paddingTop: 64, paddingBottom: 96 }}
      >
        <div role="status" className="dc-notice" style={{ marginBottom: 24 }}>
          <strong>This is a sample.</strong> Anonymized, representative findings
          — your own audit runs against your live Stripe with a read-only key
          (read-only is enforced by Stripe, not us).
        </div>
        <CompletedReport snapshot={snapshot} runId="demo-sample" demo />
      </main>
    </div>
  );
}
