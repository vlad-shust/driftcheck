// src/app/privacy/page.tsx — single-page privacy policy per §7.9.

import { BRAND_NAME, BRAND_DOMAIN } from "@/lib/brand";

const BRAND_COLOR = "#1E3A8A";
const PRIVACY_EMAIL = `privacy@${BRAND_DOMAIN}`;

export const metadata = {
  title: `Privacy — ${BRAND_NAME}`,
};

export default function Privacy(): React.ReactNode {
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
            Run a free audit
          </a>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <h1 className="text-4xl font-semibold tracking-tight">Privacy</h1>
        <p className="mt-2 text-sm text-slate-500">
          Last updated 2026-05-02.
        </p>

        <section className="prose prose-slate mt-8 max-w-none text-slate-700">
          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            What we collect
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>
              <strong>Your email.</strong> Required to deliver your audit PDF
              and authenticate you to the dashboard.
            </li>
            <li>
              <strong>A Stripe restricted key (read-only).</strong> We probe
              its scopes on submit and reject anything with write access. The
              key is encrypted at rest with libsodium sealed_box and only the
              audit worker can decrypt it.
            </li>
            <li>
              <strong>Your application-DB CSV (optional).</strong> Encrypted
              before it touches storage. Hard-deleted after 30 days.
            </li>
            <li>
              <strong>Stripe metadata read during the audit</strong> — webhook
              endpoints, events, subscriptions, invoices, customers, prices —
              for the last 90 days. We never read or store card data.
            </li>
          </ul>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            What we don&rsquo;t do
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>We don&rsquo;t sell or share your data with third parties.</li>
            <li>
              We don&rsquo;t use your data to train models or build aggregate
              datasets.
            </li>
            <li>We don&rsquo;t store full card numbers, CVCs, or PINs.</li>
            <li>
              We don&rsquo;t make any write calls to Stripe with your key.
              Our key validation enforces this on submit.
            </li>
          </ul>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            Retention
          </h2>
          <ul className="mt-3 list-disc space-y-2 pl-6">
            <li>Stripe restricted keys: until you delete the workspace.</li>
            <li>CSV blobs: 30 days, then hard-deleted.</li>
            <li>
              Audit findings: 90 days on the free tier, 365 days on the paid
              monitor tier.
            </li>
            <li>PDFs: kept indefinitely so you can re-download them.</li>
            <li>
              Deleted workspaces are soft-deleted and hard-purged within 7
              days.
            </li>
          </ul>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            Revoking access
          </h2>
          <p className="mt-3">
            You can revoke our access at any time from the Stripe dashboard:
            roll the restricted key. Audits in flight will fail; future
            audits will require a fresh key. To delete your workspace and
            queue the 7-day hard purge, email{" "}
            <a
              href={`mailto:${PRIVACY_EMAIL}`}
              className="text-slate-900 underline"
            >
              {PRIVACY_EMAIL}
            </a>
            .
          </p>

          <h2 className="mt-8 text-xl font-semibold text-slate-900">
            Contact
          </h2>
          <p className="mt-3">
            Questions about this policy or about how we handle your data:{" "}
            <a
              href={`mailto:${PRIVACY_EMAIL}`}
              className="text-slate-900 underline"
            >
              {PRIVACY_EMAIL}
            </a>
            .
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-10 text-sm text-slate-500">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6">
          <a href="/" className="hover:underline">
            ← Back to {BRAND_NAME}
          </a>
          <div className="flex gap-6">
            <a href="/terms" className="hover:underline">
              Terms
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
