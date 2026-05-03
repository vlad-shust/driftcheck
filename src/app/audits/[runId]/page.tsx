// src/app/audits/[runId]/page.tsx — post-submit audit-status page.
// Server shell renders the chrome; AuditStatus is the client polling island.

import { AuditStatus } from "./audit-status";
import { BRAND_NAME, BRAND_DOMAIN } from "@/lib/brand";

export default async function AuditStatusPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}): Promise<React.ReactNode> {
  const { runId } = await params;

  return (
    <div className="dc-page flex flex-1 flex-col">
      <div className="dc-doc-meta" aria-label="Document meta">
        <span>{BRAND_NAME} · {BRAND_DOMAIN}</span>
        <span>Audit run</span>
      </div>

      <header className="dc-nav">
        <div className="dc-nav__inner">
          <a className="dc-wordmark" href="/" aria-label={`${BRAND_NAME} home`}>
            {BRAND_NAME}
          </a>
          <nav className="dc-nav__actions" aria-label="Primary">
            <a className="dc-nav__link" href="/">Run another audit</a>
          </nav>
        </div>
      </header>

      <main className="dc-container" style={{ paddingTop: 64, paddingBottom: 96 }}>
        <AuditStatus runId={runId} />
      </main>
    </div>
  );
}
