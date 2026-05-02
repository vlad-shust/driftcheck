// src/app/audits/expired/page.tsx
//
// Static landing page users hit when they click an audit-email PDF link
// after the 7-day signed-URL window. PDFs themselves stay in storage for
// 90 days (§7.7); the URL just rotates. Goal: explain calmly + send them
// back to re-run for free, not punish them for clicking late.

import { BRAND_NAME, BRAND_URL } from "@/lib/brand";

const BRAND_COLOR = "#1E3A8A";

export const dynamic = "force-static";

export default function ExpiredLinkPage(): React.ReactNode {
  return (
    <div className="flex flex-1 flex-col bg-white text-slate-900">
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <a
            href={BRAND_URL}
            className="font-semibold tracking-tight"
            style={{ color: BRAND_COLOR }}
          >
            {BRAND_NAME}
          </a>
          <a
            href={BRAND_URL}
            className="text-sm text-slate-600 underline-offset-4 hover:underline"
          >
            Run another audit
          </a>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <div className="rounded-lg border border-slate-200 bg-white p-8 shadow-sm">
          <p
            className="mb-2 text-xs font-semibold uppercase tracking-widest"
            style={{ color: BRAND_COLOR }}
          >
            Link expired
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">
            This download link expired.
          </h1>
          <p className="mt-4 text-slate-700">
            Audit download links are good for 7 days. The PDF itself stays in
            our storage for 90 days, but the signed URL has rotated.
          </p>
          <p className="mt-3 text-slate-700">
            Re-run your audit anytime — it stays free.
          </p>
          <p className="mt-8">
            <a
              href={BRAND_URL}
              className="inline-block rounded-md px-4 py-2 text-sm font-medium text-white"
              style={{ backgroundColor: BRAND_COLOR }}
            >
              Run a new audit
            </a>
          </p>
        </div>
      </main>
    </div>
  );
}
