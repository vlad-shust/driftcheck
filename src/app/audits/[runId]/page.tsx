// src/app/audits/[runId]/page.tsx — post-submit audit-status page.
// Server shell renders the chrome; AuditStatus is the client polling island.

import { AuditStatus } from "./audit-status";
import { BRAND_NAME } from "@/lib/brand";

const BRAND_COLOR = "#1E3A8A";

export default async function AuditStatusPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}): Promise<React.ReactNode> {
  const { runId } = await params;

  return (
    <div className="flex flex-1 flex-col bg-white text-slate-900">
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <a
            href="/"
            className="font-semibold tracking-tight"
            style={{ color: BRAND_COLOR }}
          >
            {BRAND_NAME}
          </a>
          <a
            href="/"
            className="text-sm text-slate-600 underline-offset-4 hover:underline"
          >
            Run another audit
          </a>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <AuditStatus runId={runId} />
      </main>
    </div>
  );
}
