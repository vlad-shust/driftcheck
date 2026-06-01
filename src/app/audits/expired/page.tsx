// src/app/audits/expired/page.tsx
//
// Static landing page users hit when they click an audit-email PDF link
// after the 7-day signed-URL window. PDFs themselves stay in storage for
// 90 days (§7.7); the URL just rotates. Goal: explain calmly + send them
// back to re-run for free, not punish them for clicking late.

import Link from "next/link";
import { BRAND_NAME, BRAND_DOMAIN, BRAND_URL } from "@/lib/brand";

export const dynamic = "force-static";

export default function ExpiredLinkPage(): React.ReactNode {
  return (
    <div className="dc-page flex flex-1 flex-col">
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>{BRAND_NAME} · {BRAND_DOMAIN}</span>
        <span>Link expired</span>
      </div>

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <Link className="dc-wordmark" href={BRAND_URL} aria-label={`${BRAND_NAME} home`}>
            <img className="dc-wordmark__mark" src="/brandmark-book.png" alt="" />
            {BRAND_NAME}
          </Link>
          <nav className="dc-nav__actions" aria-label="Primary">
            <Link className="dc-nav__link" href={BRAND_URL}>Run another audit</Link>
          </nav>
        </div>
      </header>

      <main className="dc-container" style={{ paddingTop: 64, paddingBottom: 96 }}>
        <section className="dc-statement">
          <p className="dc-statement__eyebrow dc-statement__eyebrow--neutral">
            <span>Link expired</span>
            <span>signed-URL window: 7&nbsp;days</span>
          </p>
          <h1 className="dc-statement__h1">This download link expired.</h1>
          <p className="dc-statement__lede">
            Audit download links are good for{" "}
            <strong>7 days</strong>. The PDF itself stays in our storage for{" "}
            <strong>90 days</strong>, but the signed URL has rotated.
          </p>
          <p className="dc-statement__lede">
            Re-run your audit anytime &mdash; it stays free.
          </p>
          <div className="dc-statement__cta-row">
            <Link href={BRAND_URL} className="dc-btn">
              Run a new audit
              <span className="dc-btn__arrow" aria-hidden>
                →
              </span>
            </Link>
            <span className="dc-statement__cta-meta">Free. ~5 minutes.</span>
          </div>
        </section>
      </main>
    </div>
  );
}
